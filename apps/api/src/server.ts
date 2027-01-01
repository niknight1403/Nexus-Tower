import {registerMemory} from "./projectMemory.ts";
import {toolCheck} from "./toolCheck.ts";
import {control} from "./control.ts";
import {allowDevice} from "./device.ts";
import {studioAnswer} from "./studioAnswer.ts";
import {Router,discoverLocal} from "../../../packages/llm-router/src/router.ts";
import { executeSwarm, runSmithy, IntegrationError } from "./swarm.ts";
import { repairLimit } from "../../../packages/floor-engine/src/loop.ts";
import Fastify from "fastify";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { closeStore, current, q, save } from "./store.ts";
import { worker } from "./worker.ts";
import { recordRevenue, revenueSummary } from "./revenue.ts";
import { registerSprintRoutes } from "./sprintRoutes.ts";
import { registerSprintFloors } from "./sprintFloors.ts";
import { impressumPage, privacyPage } from "./legalPages.ts";
import {
  importGitHubProject,
  listGitHubRepositories,
  ProjectImportError,
  parseGitHubRepo,
} from "./projectImport.ts";
import {
  buildCloudComputerStatus,
  controlGitHubCodespace,
  createGitHubCodespace,
  runReadOnlyCloudAnalysis,
} from "./cloudComputer.ts";
import type {
  CloudAnalysisReport,
  ImportedProjectSnapshot,
} from "../../../packages/shared-types/src/mission.ts";
import {
  authConfig,
  authorizationUrl,
  clearCookieHeader,
  completeLogin,
  pkce,
  randomToken,
  sessionCookieHeader,
  SessionStore,
} from "./auth.ts";
import {
  authenticate,
  LoginThrottle,
  seedAdminFromEnv,
} from "./localAuth.ts";
import {
  TenantRuntime,
  minimumRole,
  requireDatabaseUrl,
  requireTenantId,
  tenantPool,
} from "./tenantRuntime.ts";
import { TowerRedisBus } from "../../../packages/floor-engine/src/redisBus.ts";
import {
  start,
  step,
  vote,
  log,
  registerFloorHandler,
  type Run,
} from "../../../packages/floor-engine/src/engine.ts";
const app = Fastify({ bodyLimit: 16384 }),
  stream = new EventEmitter();
const port = Number(process.env.PORT || 4330),
  root = "/api/tower/";
const host = (() => {
  const raw = (process.env.NEXUS_HOST ?? "127.0.0.1").trim();
  if (!["127.0.0.1", "::1", "0.0.0.0"].includes(raw))
    throw Error("NEXUS_HOST_INVALID");
  return raw;
})();
const publicOrigin = (() => {
  const raw = (process.env.NEXUS_PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL || "").trim();
  if (!raw) return undefined;
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:" || parsed.origin !== raw)
    throw Error("NEXUS_PUBLIC_ORIGIN_INVALID");
  return parsed;
})();
const appVersion = JSON.parse(readFileSync("package.json", "utf8")).version as string;
const bus = process.env.REDIS_URL
  ? new TowerRedisBus(process.env.REDIS_URL)
  : null;
let active = await current(),
  busy = false;
async function commit(r: Run) {
  await save(r);
  active = r;
  stream.emit("state");
}
// Tenant mode: OIDC login, one configured tenant, RLS on every statement.
// Without the flag the server keeps its single-user local behaviour.
const auth = process.env.NEXUS_TENANT_MODE === "1"
  ? (() => {
      const config = authConfig();
      return {
        config,
        sessions: new SessionStore(config.sessionSecret),
        tenantId: requireTenantId(),
        pool: tenantPool(requireDatabaseUrl()),
        pending: new Map<string, { state: string; verifier: string; nonce: string; at: number }>(),
        secure: config.redirectUri.startsWith("https:") || !!publicOrigin,
      };
    })()
  : undefined;
const secureCookies = auth?.secure ?? !!publicOrigin;
// Legacy single-user mode keeps its own session store; without a configured
// secret the sessions simply end with the process.
const sessions = auth?.sessions ?? new SessionStore(
  process.env.NEXUS_SESSION_SECRET || randomToken(48),
);
const throttle = new LoginThrottle();
// admin_accounts is global and holds only hashes, so it is read without a
// tenant scope; in tenant mode the legacy store is closed and cannot be used.
const accountQuery: (sql: string, ...args: unknown[]) => Promise<any[]> = auth
  ? async (sql, ...args) => {
      const client = await auth.pool.connect();
      try {
        return (await client.query(sql, args)).rows;
      } finally {
        client.release();
      }
    }
  : q;
const requireLogin = auth !== undefined || process.env.NEXUS_REQUIRE_LOGIN === "1";
if ((host === "0.0.0.0" || publicOrigin) && !requireLogin) throw Error("PUBLIC_LOGIN_REQUIRED");
function runtimeFor(req: { headers: Record<string, unknown>; method: string }) {
  if (!auth) return undefined;
  const session = sessions.read(req.headers.cookie as string | undefined);
  if (!session) throw Error("ANMELDUNG_ERFORDERLICH");
  return new TenantRuntime(
    auth.pool,
    { issuer: session.issuer, subject: session.subject },
    auth.tenantId,
    minimumRole(req.method),
  );
}
const queryFor = (req: any) => runtimeFor(req)?.query ?? q;
const runFor = async (req: any) => {
  const runtime = runtimeFor(req);
  if (!runtime) return active;
  const rows = await runtime.query(
    "select state from checkpoints order by created_at desc limit 1",
  );
  return (rows[0]?.state ?? undefined) as Run | undefined;
};
// Sprint 2-10: real floor handlers replace the thin presence audit.
const sprintFloorsRegistered = registerSprintFloors(registerFloorHandler);
registerSprintRoutes(app, { q: queryFor, run: runFor });
app.addHook("onRequest", async (req, rep) => {
  const reqHost = req.headers.host;
  const route = req.routeOptions.url ?? "";
  if (auth && (route.startsWith(root+"cloud/codespaces") ||
    (process.env.GITHUB_TOKEN?.trim() && [root+"cloud",root+"cloud/analyze",root+"project/repos",root+"project/import"].includes(route))))
    return rep.code(403).send({error:"TENANT_GITHUB_CREDENTIALS_REQUIRED"});
  if (route.startsWith(root+"projects")) rep.header("cache-control","no-store");
  const pathOnly = req.url.split("?")[0];
  const isHealth = (req.method === "GET" || req.method === "HEAD") && pathOnly === "/healthz";
  if (isHealth) return;
  const isPublicLegal =
    (req.method === "GET" || req.method === "HEAD") &&
    (pathOnly === "/privacy" || pathOnly === "/datenschutz" || pathOnly === "/impressum");
  if (isPublicLegal) return;
  if(!allowDevice(req.headers.cookie))return rep.code(401).send({error:"USB-Sitzung abgelaufen"});
  const allowedHosts = ["127.0.0.1:" + port, "localhost:" + port];
  const allowedOrigins = ["http://" + reqHost];
  if (publicOrigin) {
    allowedHosts.push(publicOrigin.host);
    allowedOrigins.push(publicOrigin.origin);
  }
  if (
    !allowedHosts.includes(reqHost ?? "") ||
    (req.headers.origin && !allowedOrigins.includes(req.headers.origin)) ||
    (["POST","PATCH"].includes(req.method) &&
      !req.headers["content-type"]?.startsWith("application/json"))
  )
    return rep.code(403).send({ error: "Nur lokaler Zugriff" });
  if (requireLogin && !req.url.startsWith("/auth/") && !sessions.read(req.headers.cookie)) {
    if (req.method === "GET" && pathOnly === "/" && (req.headers.accept ?? "").includes("text/html"))
      return rep.code(401).type("text/html").send(loginPage(!!auth));
    return rep.code(401).send({ error: "ANMELDUNG_ERFORDERLICH" });
  }
});
if (!auth) registerMemory(app,root,q);
app.get("/healthz", async () => ({
  ok: true,
  mode: auth ? "tenant" : "single-user",
  version: appVersion,
}));
app.get("/privacy", async (_, rep) =>
  rep
    .header("cache-control", "no-store")
    .type("text/html; charset=utf-8")
    .send(privacyPage(process.env, appVersion)),
);
app.get("/datenschutz", async (_, rep) =>
  rep
    .header("cache-control", "no-store")
    .type("text/html; charset=utf-8")
    .send(privacyPage(process.env, appVersion)),
);
app.get("/impressum", async (_, rep) =>
  rep
    .header("cache-control", "no-store")
    .type("text/html; charset=utf-8")
    .send(impressumPage(process.env, appVersion)),
);
if (auth) {
  app.get("/auth/login", async (_, rep) => {
    const { verifier, challenge } = pkce();
    const state = randomToken(32);
    const nonce = randomToken(32);
    const now = Date.now();
    for (const [key, value] of auth.pending)
      if (now - value.at > 600000) auth.pending.delete(key);
    while (auth.pending.size >= 50) {
      const oldest = [...auth.pending.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!oldest) break;
      auth.pending.delete(oldest[0]);
    }
    auth.pending.set(state, { state, verifier, nonce, at: now });
    return rep.redirect(
      authorizationUrl(auth.config, { state, nonce, challenge }),
    );
  });
  app.get<{ Querystring: { code?: string; state?: string } }>(
    "/auth/callback",
    async (req, rep) => {
      const state = typeof req.query?.state === "string" ? req.query.state : "";
      const pending = auth.pending.get(state);
      // A login attempt is single-use, whether or not it succeeds.
      auth.pending.delete(state);
      if (!pending || Date.now() - pending.at > 600000)
        return rep.code(400).send({ error: "AUTH_STATE_INVALID" });
      try {
        const { identity } = await completeLogin(auth.config, {
          code: typeof req.query?.code === "string" ? req.query.code : "",
          state,
          expectedState: pending.state,
          nonce: pending.nonce,
          verifier: pending.verifier,
        });
        // The first scoped query proves membership; a non-member gets nothing.
        await new TenantRuntime(auth.pool, identity, auth.tenantId, "viewer").query(
          "select 1 as ok",
        );
        const session = auth.sessions.create(identity, auth.tenantId);
        return rep
          .header(
            "set-cookie",
            sessionCookieHeader(auth.sessions.cookie(session.id), auth.secure),
          )
          .redirect("/");
      } catch (e) {
        return rep
          .code(401)
          .send({ error: e instanceof Error ? e.message : "AUTH_FAILED" });
      }
    },
  );
}
/**
 * Local password login for the administrator account. The password is verified
 * against a scrypt hash; in tenant mode the account must also hold a membership
 * in the configured tenant, which the first scoped query proves.
 */
app.post<{ Body: { email?: unknown; password?: unknown } }>(
  "/auth/local/login",
  async (req, rep) => {
    const remote = req.ip ?? "lokal";
    try {
      const account = await authenticate(accountQuery, req.body, remote, throttle);
      let tenantId: string | null = null;
      if (auth) {
        const identity = { issuer: "local", subject: account.email };
        await new TenantRuntime(auth.pool, identity, auth.tenantId, "viewer").query(
          "select 1 as ok",
        );
        tenantId = auth.tenantId;
      }
      const session = sessions.create(
        { issuer: "local", subject: account.email },
        tenantId,
        account.role,
      );
      return rep
        .header(
          "set-cookie",
          sessionCookieHeader(sessions.cookie(session.id), secureCookies),
        )
        .send({
          email: account.email,
          role: account.role,
          mode: auth ? "tenant" : "single-user",
          tenantId,
        });
    } catch (e) {
      const reason = e instanceof Error ? e.message : "ANMELDUNG_FEHLGESCHLAGEN";
      if (reason === "ZU_VIELE_VERSUCHE")
        return rep.code(429).send({ error: reason });
      return rep.code(401).send({ error: "ANMELDUNG_FEHLGESCHLAGEN" });
    }
  },
);
app.post("/auth/logout", async (req, rep) => {
  const session = sessions.read(req.headers.cookie);
  if (session) sessions.destroy(session.id);
  return rep
    .header("set-cookie", clearCookieHeader(secureCookies))
    .send({ ok: true });
});
app.get("/auth/me", async (req, rep) => {
  const session = sessions.read(req.headers.cookie);
  if (!session) return rep.code(401).send({ error: "ANMELDUNG_ERFORDERLICH" });
  return {
    mode: auth ? "tenant" : "single-user",
    tenantId: session.tenantId,
    issuer: session.issuer,
    subject: session.subject,
    role: session.role,
  };
});
app.get("/", async (_, rep) =>
  rep.type("text/html").send(readFileSync("dist/index.html")),
);
const studioRouter=new Router();
void discoverLocal();
app.post<{Body:{prompt?:unknown}}>(root+"studio/answer",async(req,rep)=>{
 const prompt=req.body?.prompt;
 if(typeof prompt!=="string"||!prompt.trim()||prompt.length>3500)return rep.code(400).send({error:"Ungültiger Prompt"});
 try{return await studioAnswer(prompt, studioRouter, await runFor(req))}
 catch{return rep.code(503).send({error:"Lokales Modell nicht erreichbar"})}
});
app.get(root+"capabilities",async()=>({server:true,projectNotes:!auth,localModel:await discoverLocal(),smithy:process.env.NEXUS_SMITHY_ENABLED==="1" && !!process.env.NEXUS_SMITHY_PROJECT,mesh:process.env.NEXUS_SWARM_ENABLED==="1" && !!process.env.FREE_ROUTE_HUNTER_API_KEY,sprints:{floors:sprintFloorsRegistered}}));

// Active imported project & read-only Cloud Computer state (tenant-isolated in memory when auth mode is active).
const tenantProjects = new Map<string, ImportedProjectSnapshot>();
const tenantCloudReports = new Map<string, CloudAnalysisReport>();
let activeProject: ImportedProjectSnapshot | null = null;
let lastCloudReport: CloudAnalysisReport | null = null;
if (!auth) {
  try {
    const savedProject = await q("select snapshot from imported_projects where id=$1", "active");
    if (savedProject[0]?.snapshot) {
      activeProject = savedProject[0].snapshot as ImportedProjectSnapshot;
    }
  } catch {
    activeProject = null;
  }
}
function currentProjectFor(req: { headers: Record<string, unknown> }): ImportedProjectSnapshot | null {
  if (!auth) return activeProject;
  const session = sessions.read(req.headers.cookie as string | undefined);
  return session?.tenantId ? (tenantProjects.get(session.tenantId) ?? null) : null;
}
function currentCloudReportFor(req: { headers: Record<string, unknown> }): CloudAnalysisReport | null {
  if (!auth) return lastCloudReport;
  const session = sessions.read(req.headers.cookie as string | undefined);
  return session?.tenantId ? (tenantCloudReports.get(session.tenantId) ?? null) : null;
}
async function storeProjectFor(
  req: { headers: Record<string, unknown> },
  snapshot: ImportedProjectSnapshot,
) {
  if (auth) {
    const session = sessions.read(req.headers.cookie as string | undefined);
    if (!session?.tenantId) throw new ProjectImportError("ANMELDUNG_ERFORDERLICH", 401);
    tenantProjects.set(session.tenantId, snapshot);
    return;
  }
  await q("insert into projects(id,github_url) values($1,$2) on conflict(github_url) do nothing",crypto.randomUUID(),"https://github.com/"+snapshot.repo);
  await q(
    "insert into imported_projects(id,repo,branch,commit_sha,snapshot,updated_at) values($1,$2,$3,$4,$5,clock_timestamp()) on conflict(id) do update set repo=excluded.repo,branch=excluded.branch,commit_sha=excluded.commit_sha,snapshot=excluded.snapshot,updated_at=clock_timestamp()",
    "active",
    snapshot.repo,
    snapshot.branch,
    snapshot.commitSha,
    JSON.stringify(snapshot),
  );
  activeProject = snapshot;
}

app.get(root + "project", async (req) => ({
  project: currentProjectFor(req),
}));

app.get<{ Querystring: { owner?: string; refresh?: string } }>(
  root + "project/repos",
  async (req, rep) => {
    try {
      const refresh = req.query?.refresh === "1" || req.query?.refresh === "true";
      const result = await listGitHubRepositories(req.query?.owner, { refresh });
      return rep.code(200).send(result);
    } catch (e) {
      if (e instanceof ProjectImportError) {
        return rep.code(e.statusCode).send({ error: e.message });
      }
      return rep.code(502).send({ error: "Repositories konnten nicht geladen werden." });
    }
  },
);

app.post<{ Body: { repo?: unknown; branch?: unknown; focusNote?: unknown } }>(
  root + "project/import",
  async (req, rep) => {
    try {
      const snapshot = await importGitHubProject(req.body?.repo, {
        branch: req.body?.branch,
        focusNote: req.body?.focusNote,
      });
      await storeProjectFor(req, snapshot);
      return rep.code(200).send({ project: snapshot });
    } catch (e) {
      if (e instanceof ProjectImportError) {
        return rep.code(e.statusCode).send({ error: e.message });
      }
      return rep.code(502).send({ error: "Repository konnte nicht geladen werden." });
    }
  },
);

app.get<{ Querystring: { repo?: string } }>(root + "cloud", async (req, rep) => {
  try {
    let repoOverride: string | null = null;
    if (typeof req.query?.repo === "string" && req.query.repo.trim()) {
      repoOverride = parseGitHubRepo(req.query.repo).repo;
    }
    const status = await buildCloudComputerStatus({
      snapshot: currentProjectFor(req),
      lastReport: currentCloudReportFor(req),
      repoOverride,
    });
    return status;
  } catch (e) {
    if (e instanceof ProjectImportError) {
      return rep.code(e.statusCode).send({ error: e.message });
    }
    return rep.code(502).send({ error: "Cloud-Status nicht erreichbar." });
  }
});

app.post<{ Body: { repo?: unknown } }>(root + "cloud/analyze", async (req, rep) => {
  try {
    let repoOverride: string | null = null;
    if (typeof req.body?.repo === "string" && req.body.repo.trim()) {
      repoOverride = parseGitHubRepo(req.body.repo).repo;
    }
    const report = await runReadOnlyCloudAnalysis(currentProjectFor(req), repoOverride);
    if (auth) {
      const session = sessions.read(req.headers.cookie as string | undefined);
      if (session?.tenantId) tenantCloudReports.set(session.tenantId, report);
    } else {
      lastCloudReport = report;
    }
    return rep.code(200).send({ report });
  } catch (e) {
    if (e instanceof ProjectImportError) {
      return rep.code(e.statusCode).send({ error: e.message });
    }
    return rep.code(502).send({ error: "Read-Only-Analyse fehlgeschlagen." });
  }
});

app.post<{ Body: { repo?: unknown; branch?: unknown } }>(
  root + "cloud/codespaces",
  async (req, rep) => {
    try {
      const active = currentProjectFor(req);
      const repoInput =
        typeof req.body?.repo === "string" && req.body.repo.trim()
          ? req.body.repo
          : active?.repo;
      if (!repoInput) {
        return rep.code(400).send({ error: "Bitte zuerst ein Repository angeben oder laden." });
      }
      const branchInput =
        typeof req.body?.branch === "string" && req.body.branch.trim()
          ? req.body.branch
          : active && active.repo.toLowerCase() === repoInput.trim().toLowerCase()
            ? active.branch
            : undefined;
      const codespace = await createGitHubCodespace(repoInput, branchInput);
      return rep.code(201).send({ codespace });
    } catch (e) {
      if (e instanceof ProjectImportError) {
        return rep.code(e.statusCode).send({ error: e.message });
      }
      return rep.code(502).send({ error: "Codespace konnte nicht erstellt werden." });
    }
  },
);

app.post<{ Params: { name: string } }>(
  root + "cloud/codespaces/:name/start",
  async (req, rep) => {
    try {
      const result = await controlGitHubCodespace(req.params?.name, "start");
      return rep.code(200).send(result);
    } catch (e) {
      if (e instanceof ProjectImportError) {
        return rep.code(e.statusCode).send({ error: e.message });
      }
      return rep.code(502).send({ error: "Codespace konnte nicht gestartet werden." });
    }
  },
);

app.post<{ Params: { name: string } }>(
  root + "cloud/codespaces/:name/stop",
  async (req, rep) => {
    try {
      const result = await controlGitHubCodespace(req.params?.name, "stop");
      return rep.code(200).send(result);
    } catch (e) {
      if (e instanceof ProjectImportError) {
        return rep.code(e.statusCode).send({ error: e.message });
      }
      return rep.code(502).send({ error: "Codespace konnte nicht gestoppt werden." });
    }
  },
);

app.post(root+"tools/check",async(req,rep)=>{
 if(auth)return rep.code(403).send({error:"Werkzeugprüfung nur im lokalen Einzelbetrieb"});
 return await toolCheck();
});
app.get(root+"history",async(req)=>{
 const rows=await queryFor(req)(`select trace_id as trace,revision,state->>'githubUrl' as repo,
 state->'events'->0->>'timestamp' as time,state->'artifacts'->0->'content'->>'sha' as sha,
 (state->'paused') is not null as paused from checkpoints where state->>'demo'='false' order by time desc limit 30`);
 return rows;
});
let pauseAfter="";
app.post<{Body:{action:string;trace:string;revision:number}}>(root+"control",async(req,rep)=>{
 if(auth)return rep.code(403).send({error:"Laufsteuerung nur im lokalen Einzelbetrieb"});
 const {action,trace,revision}=req.body??{};
 if(typeof trace!=="string"||!Number.isSafeInteger(revision)||!["open","pause","resume"].includes(action))return rep.code(400).send({error:"Ungültige Aktion"});
 if(action==="pause"&&(active?.traceId!==trace||active.revision!==revision||active.demo||!active.queue.length))
   return rep.code(409).send({error:"Lauf geändert. Bitte aktuellen Schritt prüfen."});
 if(busy&&action==="pause"&&active?.traceId===trace){
   pauseAfter=trace;return rep.code(202).send({pending:true});
 }
 if(busy||action!=="pause"&&active?.queue.length)return rep.code(409).send({error:"Aktiver Lauf"});
 busy=true;
 try{
  const saved=(await q("select state from checkpoints where trace_id=$1",trace))[0]?.state;
  if(!saved)throw Error();
  await commit(control(saved,action,revision));return {trace,action};
 }catch{return rep.code(409).send({error:"Checkpoint geändert oder Aktion nicht möglich"})}
 finally{busy=false}
});
app.get(root + "state", async (req) => (await runFor(req)) ?? null);
app.post(root + "revenue", async (req, rep) => {
  try {
    const result = await recordRevenue(queryFor(req), await runFor(req), req.body);
    return rep.code(result.created ? 201 : 200).send(result);
  } catch (e) {
    return rep
      .code(400)
      .send({ error: e instanceof Error ? e.message : "Buchung ungültig" });
  }
});
app.get(root + "revenue/summary", async (req, rep) => {
  const run = await runFor(req);
  if (!run) return rep.code(404).send({ error: "Kein Lauf vorhanden" });
  return revenueSummary(queryFor(req), run.projectId);
});
app.get(root + "events/stream", async (req, rep) => {
  rep.hijack();
  const s = rep.raw;
  sseClients.add(s);
  s.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  const send = () => {
    if (stopping || s.destroyed || s.writableEnded) return;
    void runFor(req)
      .then((run) => {
        if (!stopping && !s.destroyed && !s.writableEnded)
          s.write("data: " + JSON.stringify(run ?? null) + "\n\n");
      })
      .catch(() => {
        if (!s.destroyed && !s.writableEnded) s.end();
      });
  };
  stream.on("state", send);
  send();
  const timer = setInterval(() => {
    if (!stopping && !s.destroyed && !s.writableEnded) s.write(": ping\n\n");
  }, 15000);
  s.on("close", () => {
    clearInterval(timer);
    stream.off("state", send);
    sseClients.delete(s);
  });
});
// F05 actions are opt-in, separate from checkpoints and never write to a repository.
let swarmBusy = false;
app.post<{Body: {prompt?: unknown; publicConsent?: unknown; dryRun?: unknown; includeSmithy?: unknown}}>(root + "swarm/execute", async (req, rep) => {
  if (swarmBusy) return rep.code(409).send({error: "SWARM_BUSY"});
  swarmBusy = true;
  try { return await executeSwarm(req.body ?? {}); }
  catch (e) { return rep.code(400).send({error: e instanceof IntegrationError ? e.code : "SWARM_FAILED"}); }
  finally { swarmBusy = false; }
});
app.post<{Body: {tool?: unknown}}>(root + "swarm/smithy", async (req, rep) => {
  try { return await runSmithy(req.body?.tool); }
  catch (e) { return rep.code(400).send({error: e instanceof IntegrationError ? e.code : "SMITHY_FAILED"}); }
});
for (const kind of ["ingest", "swarm", "apex"])
  app.post<{
    Params: { id: string };
    Body: {
      githubUrl: string;
      goal?: string;
      expectedSha?:string;
      operation?:string;
      maxRepairs?: number;
      autopilot: boolean;
      demo: boolean;
      status: string;
    };
  }>(
    root + kind + (kind === "ingest" ? "" : "/:id/decision"),
    async (req, rep) => {
      if (busy || active?.queue.length)
        return rep.code(409).send({ error: "Lauf aktiv" });
      if (auth)
        return rep.code(503).send({
          error: "LAUFSTEUERUNG_IM_MANDANTENMODUS_NICHT_AKTIV",
        });
      busy = true;
      try {
        const b = req.body;
        let r: Run;
        if (kind === "ingest") {
          if (typeof b?.githubUrl !== "string") throw Error();
          if (
            b.goal !== undefined &&
            (typeof b.goal !== "string" || b.goal.length > 3500)
          )
            throw Error();
          r = start(b.githubUrl, b.demo === true, b.autopilot === true);
          if (!r.demo) {
            if(b.expectedSha!==undefined&& (typeof b.expectedSha!=="string"||! /^(?:[a-f0-9]{40})$/.test(b.expectedSha)))throw Error();
            r.expectedSha=b.expectedSha;
            if(b.operation!==undefined){
              if(!r.expectedSha||!["TEST","BUILD"].includes(b.operation))throw Error();
              r.operation=b.operation as "TEST"|"BUILD";
              r.queue=[0,9];
              r.autopilot=false;
            }
            r.goal = b.goal?.trim();
            r.maxRepairs = repairLimit(b.maxRepairs);
          }
        } else {
          if (
            !active ||
            !["APPROVED", "REJECTED"].includes(b?.status) ||
            Boolean(active.decision) !== (kind === "apex")
          )
            throw Error();
          r = structuredClone(active);
          vote(r, req.params.id, b.status === "APPROVED");
        }
        await commit(r);
        return rep.code(202).send({
          traceId: r.traceId,
          projectId: r.projectId,
          status: r.events[0].status,
        });
      } catch {
        return rep
          .code(400)
          .send({ error: "URL oder Freigabe ungültig. Speicherung prüfen." });
      } finally {
        busy = false;
      }
    },
  );
async function applyPause(){
 if(pauseAfter&&pauseAfter===active?.traceId&&active.queue.length)await commit(control(active,"pause",active.revision));
 pauseAfter="";
}
async function run() {
  if(pauseAfter)await applyPause();
  if (!active?.queue.length) return;
  const r = structuredClone(active);
  if (r.events[0].status !== "RUNNING") {
    log(r, r.queue[0], "RUNNING", "Bearbeitung");
    await commit(r);
    return;
  }
  await step(r, worker);
  await commit(r);
}
async function tick() {
  if (!busy) {
    busy = true;
    try {
      for (const row of await q(
        "select id,payload from outbox_events where published_at is null order by created_at limit 20",
      )) {
        if (bus) await bus.publish(row.payload);
        await q(
          "update outbox_events set published_at=now() where id=$1",
          row.id,
        );
      }
      if (bus)
        await bus.poll(async (e) => {
          if (
            active?.traceId === e.traceId &&
            active.revision === e.revision &&
            active.queue[0] === e.targetFloor
          )
            await run();
        });
      else await run();
      if(pauseAfter)await applyPause();
    } catch {
      console.error("Worker oder Outbox gestört");
    } finally {
      busy = false;
    }
  }
  if (!stopping) timer = setTimeout(tick, 250);
}
let stopping = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const sseClients = new Set<ServerResponse>();
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  if (timer) clearTimeout(timer);
  const watchdog = setTimeout(() => process.exit(1), 5000);
  watchdog.unref();
  for (const client of sseClients) {
    if (!client.destroyed && !client.writableEnded) client.end();
  }
  sseClients.clear();
  try {
    const closing = app.close();
    app.server.closeIdleConnections?.();
    app.server.closeAllConnections?.();
    await closing;
    if (bus) await bus.close();
    if (auth) await (auth.pool as { end?: () => Promise<void> }).end?.();
    await closeStore();
  } catch {
    console.error("Fehler beim Herunterfahren (" + signal + ")");
    process.exitCode = 1;
  } finally {
    clearTimeout(watchdog);
  }
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
if (!auth && process.env.NEXUS_ADMIN_EMAIL && process.env.NEXUS_ADMIN_PASSWORD) {
  const seeded = await seedAdminFromEnv(q);
  if (seeded) console.log("Admin-Konto bereit:", seeded.email);
}
console.log(await app.listen({ host, port }));
if (auth) console.log("Mandantenmodus aktiv: kein globaler Hintergrundlauf");
else tick();
function loginPage(oidcEnabled: boolean) {
  const oidcBlock = oidcEnabled
    ? `<a class="btn-alt" href="/auth/login">Per OIDC anmelden</a>`
    : "";
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NexusTower OS · Anmeldung</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(640px 420px at 15% 10%,rgba(45,212,191,.18),transparent 65%),radial-gradient(580px 420px at 88% 18%,rgba(139,92,246,.2),transparent 62%),radial-gradient(520px 380px at 50% 95%,rgba(56,189,248,.14),transparent 68%),#0b1020;color:#eef4ff;font-family:Inter,system-ui,-apple-system,sans-serif;padding:20px}
.card{width:100%;max-width:400px;background:rgba(15,23,42,.66);backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px);border:1px solid rgba(186,230,253,.18);border-radius:22px;padding:28px 26px;box-shadow:0 24px 60px rgba(3,8,20,.65),inset 0 1px 0 rgba(255,255,255,.1)}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:18px}
.spire{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:linear-gradient(135deg,rgba(45,212,191,.2),rgba(139,92,246,.24));border:1px solid rgba(125,211,252,.32);flex-shrink:0}
h1{margin:0;font-size:20px;letter-spacing:-.02em;font-weight:700}
.ver{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;color:#7dd3fc;letter-spacing:.04em;text-transform:uppercase;margin-top:2px}
.ver::before{content:"";width:6px;height:6px;border-radius:99px;background:#2dd4bf;box-shadow:0 0 8px #2dd4bf}
p{margin:0 0 18px;font-size:13px;line-height:1.5;color:#9fb2cc}
label{display:block;font-size:12px;font-weight:500;color:#c7d6ea;margin:14px 0 6px}
input{width:100%;padding:11px 13px;border-radius:12px;border:1px solid rgba(148,197,255,.22);background:rgba(8,14,28,.72);color:#eef4ff;font-size:14px;outline:none;transition:border-color .18s,box-shadow .18s}
input:focus{border-color:#38bdf8;box-shadow:0 0 0 3px rgba(56,189,248,.18)}
button,.btn-alt{display:block;width:100%;text-align:center;margin-top:18px;padding:12px;border-radius:12px;border:0;font-weight:650;font-size:14px;cursor:pointer;text-decoration:none;transition:transform .14s,filter .14s}
button{background:linear-gradient(135deg,#2dd4bf,#38bdf8 55%,#8b5cf6);color:#06101e;box-shadow:0 8px 24px rgba(56,189,248,.28)}
button:hover,.btn-alt:hover{filter:brightness(1.08);transform:translateY(-1px)}
.btn-alt{margin-top:10px;background:rgba(30,41,66,.72);color:#dce8f8;border:1px solid rgba(148,197,255,.22)}
#err{margin-top:12px;font-size:13px;color:#fb7185;min-height:18px}
.legal{display:flex;justify-content:center;gap:14px;margin-top:18px;padding-top:14px;border-top:1px solid rgba(148,197,255,.14);font-size:12px}
.legal a{color:#9fb2cc;text-decoration:none}
.legal a:hover{color:#7dd3fc;text-decoration:underline}
@media (prefers-reduced-motion:reduce){button,.btn-alt,input{transition:none}}
</style></head><body><main class="card"><div class="brand"><div class="spire" aria-hidden="true"><svg width="20" height="22" viewBox="0 0 20 22" fill="none"><path d="M10 1L18 6V16L10 21L2 16V6L10 1Z" stroke="#5eead4" stroke-width="1.5" fill="rgba(56,189,248,0.16)"/><path d="M10 1V21M2 6L10 11L18 6" stroke="#c4b5fd" stroke-width="1.1"/></svg></div><div><h1>NexusTower OS</h1><span class="ver">0.6.2 · Aurora-Glass</span></div></div><p>Anmeldung erforderlich, um auf Server und Steuerung zuzugreifen.</p>
<form id="f"><label for="e">E-Mail</label><input id="e" type="email" autocomplete="username" required>
<label for="p">Passwort</label><input id="p" type="password" autocomplete="current-password" required>
<button type="submit">Anmelden</button>${oidcBlock}<div id="err" role="alert"></div></form>
<script>
document.getElementById("f").addEventListener("submit",async ev=>{
  ev.preventDefault();const err=document.getElementById("err");err.textContent="";
  try{
    const r=await fetch("/auth/local/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:document.getElementById("e").value,password:document.getElementById("p").value})});
    if(r.ok){location.replace("/");return;}
    err.textContent=r.status===429?"Zu viele Fehlversuche. Bitte 15 Minuten warten.":"Anmeldung fehlgeschlagen. Zugangsdaten prüfen.";
  }catch{err.textContent="Server nicht erreichbar.";}
});
</script><footer class="legal" aria-label="Rechtliches"><a href="/privacy">Datenschutz</a><a href="/impressum">Impressum</a></footer></main></body></html>`;
}
