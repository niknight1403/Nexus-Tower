import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {execFileSync} from "node:child_process";
import type { Run } from "../../../packages/floor-engine/src/engine.ts";
import { SPRINTS, sprintForFloor } from "../../../packages/shared-types/src/sprints.ts";
import {
  answer,
  advanceSession,
  createSession,
  latestSession,
  loadSession,
  saveSession,
} from "./deepAgent.ts";
import {
  createIntegration,
  ingestEvent,
  listIntegrations,
  saveEvent,
  saveIntegration,
  seenDigests,
  setStatus,
} from "./integrator.ts";
import { latestRun, runSwarm, saveRun } from "./agentSwarm.ts";
import { catalog, execute, plan, saveExecution } from "./omniMesh.ts";
import {
  addDraft,
  createJob,
  listJobs,
  loadJob,
  saveJob,
} from "./engineeringJobs.ts";
import { decide, openRecord, record, saveRecord } from "./loopTelemetry.ts";
import { detectRuntime, runBuildJob, saveJob as saveBuildJob } from "./buildFactory.ts";
import {
  createBuild,
  latestBuild,
  preflight,
  readApkManifest,
  saveBuild,
} from "./mobileStudio.ts";
import { approve, evaluate, latestRelease, saveRelease } from "./releaseEngine.ts";
import { Router } from "../../../packages/llm-router/src/router.ts";

type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;
export interface SprintRouteDeps {
  /** Tenant mode binds the query to the authenticated scope per request. */
  q: (req: FastifyRequest) => Query;
  run: (req: FastifyRequest) => Promise<Run | undefined>;
}

const message = (e: unknown) =>
  e instanceof Error ? e.message : "Anfrage ungültig";

/**
 * Sprint 2-10 HTTP surface. Every route works on the current run's project and
 * on evidence the scanner actually produced; nothing here invents a result.
 */
export function registerSprintRoutes(app: FastifyInstance, deps: SprintRouteDeps) {
  // One router instance keeps the provider cooldowns across requests.
  const meshRouter = new Router();
  const project = async (req: FastifyRequest) => {
    const r = await deps.run(req);
    if (!r) throw Error("KEIN_LAUF");
    return r;
  };
  const source = async (req: FastifyRequest) => (await project(req)).artifacts[0]?.content;
  const fail = (rep: FastifyReply, e: unknown, code = 400) =>
    rep.code(code).send({ error: message(e) });

  app.get("/api/tower/sprints", async () => ({
    sprints: SPRINTS.map((s) => ({
      ...s,
      floors: s.floors.length,
    })),
    floorsCovered: new Set(SPRINTS.flatMap((s) => s.floors as number[])).size,
  }));

  app.get<{ Params: { id: string } }>("/api/tower/sprints/floor/:id", async (req, rep) => {
    const sprint = sprintForFloor(Number(req.params.id));
    if (!sprint) return rep.code(404).send({ error: "ETAGE_UNBEKANNT" });
    return sprint;
  });

  // Sprint 2 - DeepAgent
  app.post<{ Body: { goal?: unknown } }>("/api/tower/deep-agent/session", async (req, rep) => {
    try {
      const r = await project(req);
      const goal = typeof req.body?.goal === "string" ? req.body.goal : "";
      const session = createSession(r.projectId, goal, await source(req));
      await saveSession(deps.q(req), session);
      return rep.code(201).send(session);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.get<{ Params: { id: string } }>("/api/tower/deep-agent/session/:id", async (req, rep) => {
    try {
      const session = await loadSession(deps.q(req), req.params.id);
      if (!session) return rep.code(404).send({ error: "SITZUNG_UNBEKANNT" });
      return session;
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.get("/api/tower/deep-agent/session", async (req, rep) => {
    try {
      const session = await latestSession(deps.q(req), (await project(req)).projectId);
      if (!session) return rep.code(404).send({ error: "SITZUNG_UNBEKANNT" });
      return session;
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{ Params: { id: string }; Body: { text?: unknown } }>(
    "/api/tower/deep-agent/session/:id/message",
    async (req, rep) => {
      try {
        const session = await loadSession(deps.q(req), req.params.id);
        if (!session) return rep.code(404).send({ error: "SITZUNG_UNBEKANNT" });
        const text = typeof req.body?.text === "string" ? req.body.text : "";
        if (text.length > 2000) return rep.code(400).send({ error: "TEXT_ZU_LANG" });
        const reply = answer(session, text, await source(req));
        session.turn++;
        await saveSession(deps.q(req), session);
        return reply;
      } catch (e) {
        return fail(rep, e);
      }
    },
  );
  app.post<{ Params: { id: string; taskId: string } }>(
    "/api/tower/deep-agent/session/:id/task/:taskId/done",
    async (req, rep) => {
      try {
        const session = await loadSession(deps.q(req), req.params.id);
        if (!session) return rep.code(404).send({ error: "SITZUNG_UNBEKANNT" });
        advanceSession(session, req.params.taskId);
        await saveSession(deps.q(req), session);
        return session;
      } catch (e) {
        return fail(rep, e);
      }
    },
  );

  // Sprint 3 - Integrator
  app.get("/api/tower/integrator", async (req, rep) => {
    try {
      return await listIntegrations(deps.q(req), (await project(req)).projectId);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{
    Body: { kind?: unknown; name?: unknown; endpoint?: unknown; scopes?: unknown; secret?: unknown };
  }>("/api/tower/integrator", async (req, rep) => {
    try {
      const integration = createIntegration((await project(req)).projectId, req.body);
      await saveIntegration(deps.q(req), integration);
      // The derived signing key is returned exactly once, at registration.
      return rep.code(201).send({ ...integration, signingKey: integration.secretSha256 });
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{ Params: { id: string }; Body: { status?: unknown } }>(
    "/api/tower/integrator/:id/status",
    async (req, rep) => {
      try {
        const status = await setStatus(deps.q(req), req.params.id, req.body?.status);
        return { id: req.params.id, status };
      } catch (e) {
        return fail(rep, e);
      }
    },
  );
  app.post<{ Params: { id: string }; Body: { body?: unknown } }>(
    "/api/tower/integrator/:id/events",
    async (req, rep) => {
      try {
        const list = await listIntegrations(deps.q(req), (await project(req)).projectId);
        const integration = list.find((i) => i.id === req.params.id);
        if (!integration) return rep.code(404).send({ error: "INTEGRATION_UNBEKANNT" });
        const raw = typeof req.body?.body === "string" ? req.body.body : "";
        const header = req.headers["x-nexus-signature"];
        const event = ingestEvent(
          integration,
          raw,
          header,
          await seenDigests(deps.q(req), integration.id),
        );
        await saveEvent(deps.q(req), event);
        return rep.code(event.status === "REJECTED" ? 401 : 202).send(event);
      } catch (e) {
        return fail(rep, e);
      }
    },
  );

  // Sprint 4 - Agentenschwarm
  app.post<{ Body: { brief?: unknown; budget?: unknown } }>(
    "/api/tower/swarm/run",
    async (req, rep) => {
      try {
        const run = runSwarm({
          projectId: (await project(req)).projectId,
          brief: typeof req.body?.brief === "string" ? req.body.brief : "",
          source: await source(req),
          budget: req.body?.budget,
        });
        await saveRun(deps.q(req), run);
        return rep.code(201).send(run);
      } catch (e) {
        return fail(rep, e);
      }
    },
  );
  app.get("/api/tower/swarm/run", async (req, rep) => {
    try {
      const run = await latestRun(deps.q(req), (await project(req)).projectId);
      if (!run) return rep.code(404).send({ error: "KEIN_SCHWARM" });
      return run;
    } catch (e) {
      return fail(rep, e);
    }
  });

  // Sprint 5 - OmniMesh
  app.get("/api/tower/mesh/capabilities", async () => ({
    capabilities: catalog(),
    freeOnly: true,
  }));
  app.post<{ Body: { brief?: unknown; freeOnly?: unknown } }>(
    "/api/tower/mesh/plan",
    async (req, rep) => {
      try {
        const brief = typeof req.body?.brief === "string" ? req.body.brief : "";
        return plan(brief, catalog(), true);
      } catch (e) {
        return fail(rep, e);
      }
    },
  );
  app.post<{ Body: { brief?: unknown } }>("/api/tower/mesh/execute", async (req, rep) => {
    try {
      const brief = typeof req.body?.brief === "string" ? req.body.brief : "";
      const mesh = plan(brief, catalog(), true);
      // The plan names the route; the router calls exactly that free route.
      const execution = await execute(mesh, async (route) => {
        const answer = await meshRouter.completeVia(route.provider, brief);
        return answer.content;
      });
      await saveExecution(deps.q(req), execution);
      return rep.code(execution.status === "COMPLETED" ? 200 : 503).send(execution);
    } catch (e) {
      return fail(rep, e);
    }
  });

  // Sprint 6 - AI Engineering
  app.get("/api/tower/engineering/jobs", async (req, rep) => {
    try {
      return await listJobs(deps.q(req), (await project(req)).projectId);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{ Body: { brief?: unknown } }>("/api/tower/engineering/jobs", async (req, rep) => {
    try {
      const job = createJob(
        (await project(req)).projectId,
        typeof req.body?.brief === "string" ? req.body.brief : "",
        await source(req),
      );
      await saveJob(deps.q(req), job);
      return rep.code(201).send(job);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{ Params: { id: string }; Body: { file?: unknown; diff?: unknown; syntaxOk?: unknown } }>(
    "/api/tower/engineering/jobs/:id/draft",
    async (req, rep) => {
      try {
        const job = await loadJob(deps.q(req), req.params.id);
        if (!job) return rep.code(404).send({ error: "AUFTRAG_UNBEKANNT" });
        addDraft(job, {
          file: String(req.body?.file ?? ""),
          diff: String(req.body?.diff ?? ""),
          syntaxOk: req.body?.syntaxOk === true,
        });
        await saveJob(deps.q(req), job);
        return job;
      } catch (e) {
        return fail(rep, e);
      }
    },
  );

  // Sprint 7 - Loop Engineering
  app.post<{
    Params: { jobId: string };
    Body: {
      draftDiff?: unknown;
      previousDiffs?: unknown;
      testsPassed?: unknown;
      exitCode?: unknown;
      failureReason?: unknown;
      maxRepairs?: unknown;
    };
  }>("/api/tower/loops/:jobId/decide", async (req, rep) => {
    try {
      const ledger = openRecord(req.params.jobId, req.body?.maxRepairs);
      const decision = decide({
        ledger,
        draftDiff: String(req.body?.draftDiff ?? ""),
        previousDiffs: Array.isArray(req.body?.previousDiffs)
          ? (req.body.previousDiffs as unknown[]).map(String)
          : [],
        testsPassed: req.body?.testsPassed,
        exitCode: req.body?.exitCode,
        failureReason: req.body?.failureReason,
      });
      record(
        ledger,
        decision.state === "VERIFY" ? 9 : 10,
        decision.state,
        decision.message,
        "reason" in decision ? decision.reason : undefined,
      );
      await saveRecord(deps.q(req), ledger);
      return { ...decision, ledger };
    } catch (e) {
      return fail(rep, e);
    }
  });

  // Sprint 8 - Build Factory
  app.get("/api/tower/builds/runtime", async () => ({ runtime: await detectRuntime() }));
  app.post<{ Body: { steps?: unknown; artifacts?: unknown } }>(
    "/api/tower/builds",
    async (req, rep) => {
      try {
        const root = process.env.NEXUS_BUILD_ROOT;
        if (!root)
          return rep.code(403).send({ error: "BAUWURZEL_NICHT_KONFIGURIERT" });
        const r = await project(req);
        if(r.demo||!r.artifacts[0]?.content.sha)throw Error("ECHTER_COMMIT_ERFORDERLICH");
        const git=(...args:string[])=>execFileSync("git",args,{cwd:root,timeout:5000,encoding:"utf8",env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:"1"}}).trim();
        if(git("rev-parse","HEAD")!==r.artifacts[0].content.sha || git("status","--porcelain"))
          throw Error("BAUWURZEL_STAND_WEICHT_AB");
        const job = await runBuildJob({
          projectId: r.projectId,
          cwd: root,
          commit: String(r.artifacts[0]?.content.sha ?? ""),
          steps: req.body?.steps,
          runtime: await detectRuntime(),
          artifacts: Array.isArray(req.body?.artifacts)
            ? (req.body.artifacts as unknown[]).map(String)
            : [],
        });
        await saveBuildJob(deps.q(req), job);
        return rep.code(job.status === "PASSED" ? 200 : 422).send(job);
      } catch (e) {
        return fail(rep, e);
      }
    },
  );

  // Sprint 9 - Mobile Studio
  app.get("/api/tower/mobile/builds", async (req, rep) => {
    try {
      const build = await latestBuild(deps.q(req), (await project(req)).projectId);
      if (!build) return rep.code(404).send({ error: "KEIN_MOBILE_BAU" });
      return build;
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{ Body: { manifestPath?: unknown; apkSha256?: unknown } }>(
    "/api/tower/mobile/builds",
    async (req, rep) => {
      try {
        const path = process.env.NEXUS_ANDROID_MANIFEST;
        if (!path || typeof path !== "string")
          return rep.code(403).send({ error: "MANIFEST_NICHT_KONFIGURIERT" });
        const manifest = await readApkManifest(path);
        const checks = preflight({
          manifest,
          repoRoot: process.env.NEXUS_BUILD_ROOT ?? process.cwd(),
          keystore: process.env.KEYSTORE,
          jdk: process.env.JAVA_HOME,
          androidSdk: process.env.ANDROID_HOME,
        });
        const build = createBuild({
          projectId: (await project(req)).projectId,
          preflight: checks,
          apkSha256: String(req.body?.apkSha256 ?? ""),
        });
        await saveBuild(deps.q(req), build);
        return rep.code(checks.ready ? 201 : 409).send(build);
      } catch (e) {
        return fail(rep, e);
      }
    },
  );

  // Sprint 10 - Release Engine
  app.get("/api/tower/releases", async (req, rep) => {
    try {
      const record = await latestRelease(deps.q(req), (await project(req)).projectId);
      if (!record) return rep.code(404).send({ error: "KEIN_RELEASE" });
      return record;
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{
    Body: { version?: unknown; testsPassed?: unknown; approvedBy?: unknown };
  }>("/api/tower/releases", async (req, rep) => {
    try {
      const r = await project(req);
      const record = evaluate({
        projectId: r.projectId,
        version: req.body?.version,
        commit: String(r.artifacts[0]?.content.sha ?? ""),
        source: await source(req),
        testsPassed: req.body?.testsPassed,
        mobile: (await latestBuild(deps.q(req), r.projectId)) ?? undefined,
        approvedBy: req.body?.approvedBy,
      });
      await saveRelease(deps.q(req), record);
      return rep.code(record.gate === "LOCKED" ? 409 : 201).send(record);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{ Params: { id: string }; Body: { actor?: unknown } }>(
    "/api/tower/releases/:id/approve",
    async (req, rep) => {
      try {
        const record = await latestRelease(deps.q(req), (await project(req)).projectId);
        if (!record || record.id !== req.params.id)
          return rep.code(404).send({ error: "RELEASE_UNBEKANNT" });
        approve(record, req.body?.actor);
        await saveRelease(deps.q(req), record);
        return record;
      } catch (e) {
        return fail(rep, e);
      }
    },
  );
}
