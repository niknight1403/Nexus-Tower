import type { FastifyInstance, FastifyReply } from "fastify";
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

type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;
export interface SprintRouteDeps {
  q: Query;
  run: () => Run | undefined;
}

const message = (e: unknown) =>
  e instanceof Error ? e.message : "Anfrage ungültig";

/**
 * Sprint 2-10 HTTP surface. Every route works on the current run's project and
 * on evidence the scanner actually produced; nothing here invents a result.
 */
export function registerSprintRoutes(app: FastifyInstance, deps: SprintRouteDeps) {
  const project = () => {
    const r = deps.run();
    if (!r) throw Error("KEIN_LAUF");
    return r;
  };
  const source = () => project().artifacts[0]?.content;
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
      const r = project();
      const goal = typeof req.body?.goal === "string" ? req.body.goal : "";
      const session = createSession(r.projectId, goal, source());
      await saveSession(deps.q, session);
      return rep.code(201).send(session);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.get<{ Params: { id: string } }>("/api/tower/deep-agent/session/:id", async (req, rep) => {
    try {
      const session = await loadSession(deps.q, req.params.id);
      if (!session) return rep.code(404).send({ error: "SITZUNG_UNBEKANNT" });
      return session;
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.get("/api/tower/deep-agent/session", async (_, rep) => {
    try {
      const session = await latestSession(deps.q, project().projectId);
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
        const session = await loadSession(deps.q, req.params.id);
        if (!session) return rep.code(404).send({ error: "SITZUNG_UNBEKANNT" });
        const text = typeof req.body?.text === "string" ? req.body.text : "";
        if (text.length > 2000) return rep.code(400).send({ error: "TEXT_ZU_LANG" });
        const reply = answer(session, text, source());
        session.turn++;
        await saveSession(deps.q, session);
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
        const session = await loadSession(deps.q, req.params.id);
        if (!session) return rep.code(404).send({ error: "SITZUNG_UNBEKANNT" });
        advanceSession(session, req.params.taskId);
        await saveSession(deps.q, session);
        return session;
      } catch (e) {
        return fail(rep, e);
      }
    },
  );

  // Sprint 3 - Integrator
  app.get("/api/tower/integrator", async (_, rep) => {
    try {
      return await listIntegrations(deps.q, project().projectId);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{
    Body: { kind?: unknown; name?: unknown; endpoint?: unknown; scopes?: unknown; secret?: unknown };
  }>("/api/tower/integrator", async (req, rep) => {
    try {
      const integration = createIntegration(project().projectId, req.body);
      await saveIntegration(deps.q, integration);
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
        const status = await setStatus(deps.q, req.params.id, req.body?.status);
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
        const list = await listIntegrations(deps.q, project().projectId);
        const integration = list.find((i) => i.id === req.params.id);
        if (!integration) return rep.code(404).send({ error: "INTEGRATION_UNBEKANNT" });
        const raw = typeof req.body?.body === "string" ? req.body.body : "";
        const header = req.headers["x-nexus-signature"];
        const event = ingestEvent(
          integration,
          raw,
          header,
          await seenDigests(deps.q, integration.id),
        );
        await saveEvent(deps.q, event);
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
          projectId: project().projectId,
          brief: typeof req.body?.brief === "string" ? req.body.brief : "",
          source: source(),
          budget: req.body?.budget,
        });
        await saveRun(deps.q, run);
        return rep.code(201).send(run);
      } catch (e) {
        return fail(rep, e);
      }
    },
  );
  app.get("/api/tower/swarm/run", async (_, rep) => {
    try {
      const run = await latestRun(deps.q, project().projectId);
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
      const execution = await execute(mesh, undefined);
      await saveExecution(deps.q, execution);
      return rep.code(execution.status === "COMPLETED" ? 200 : 503).send(execution);
    } catch (e) {
      return fail(rep, e);
    }
  });

  // Sprint 6 - AI Engineering
  app.get("/api/tower/engineering/jobs", async (_, rep) => {
    try {
      return await listJobs(deps.q, project().projectId);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{ Body: { brief?: unknown } }>("/api/tower/engineering/jobs", async (req, rep) => {
    try {
      const job = createJob(
        project().projectId,
        typeof req.body?.brief === "string" ? req.body.brief : "",
        source(),
      );
      await saveJob(deps.q, job);
      return rep.code(201).send(job);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{ Params: { id: string }; Body: { file?: unknown; diff?: unknown; syntaxOk?: unknown } }>(
    "/api/tower/engineering/jobs/:id/draft",
    async (req, rep) => {
      try {
        const job = await loadJob(deps.q, req.params.id);
        if (!job) return rep.code(404).send({ error: "AUFTRAG_UNBEKANNT" });
        addDraft(job, {
          file: String(req.body?.file ?? ""),
          diff: String(req.body?.diff ?? ""),
          syntaxOk: req.body?.syntaxOk === true,
        });
        await saveJob(deps.q, job);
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
      await saveRecord(deps.q, ledger);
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
        const r = project();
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
        await saveBuildJob(deps.q, job);
        return rep.code(job.status === "PASSED" ? 200 : 422).send(job);
      } catch (e) {
        return fail(rep, e);
      }
    },
  );

  // Sprint 9 - Mobile Studio
  app.get("/api/tower/mobile/builds", async (_, rep) => {
    try {
      const build = await latestBuild(deps.q, project().projectId);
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
          projectId: project().projectId,
          preflight: checks,
          apkSha256: String(req.body?.apkSha256 ?? ""),
        });
        await saveBuild(deps.q, build);
        return rep.code(checks.ready ? 201 : 409).send(build);
      } catch (e) {
        return fail(rep, e);
      }
    },
  );

  // Sprint 10 - Release Engine
  app.get("/api/tower/releases", async (_, rep) => {
    try {
      const record = await latestRelease(deps.q, project().projectId);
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
      const r = project();
      const record = evaluate({
        projectId: r.projectId,
        version: req.body?.version,
        commit: String(r.artifacts[0]?.content.sha ?? ""),
        source: source(),
        testsPassed: req.body?.testsPassed,
        mobile: (await latestBuild(deps.q, r.projectId)) ?? undefined,
        approvedBy: req.body?.approvedBy,
      });
      await saveRelease(deps.q, record);
      return rep.code(record.gate === "LOCKED" ? 409 : 201).send(record);
    } catch (e) {
      return fail(rep, e);
    }
  });
  app.post<{ Params: { id: string }; Body: { actor?: unknown } }>(
    "/api/tower/releases/:id/approve",
    async (req, rep) => {
      try {
        const record = await latestRelease(deps.q, project().projectId);
        if (!record || record.id !== req.params.id)
          return rep.code(404).send({ error: "RELEASE_UNBEKANNT" });
        approve(record, req.body?.actor);
        await saveRelease(deps.q, record);
        return record;
      } catch (e) {
        return fail(rep, e);
      }
    },
  );
}
