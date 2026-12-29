import {allowDevice} from "./device.ts";
import {studioAnswer} from "./studioAnswer.ts";
import {Router,discoverLocal} from "../../../packages/llm-router/src/router.ts";
import { executeSwarm, runSmithy, IntegrationError } from "./swarm.ts";
import { repairLimit } from "../../../packages/floor-engine/src/loop.ts";
import Fastify from "fastify";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { current, q, save } from "./store.ts";
import { worker } from "./worker.ts";
import { recordRevenue, revenueSummary } from "./revenue.ts";
import { registerSprintRoutes } from "./sprintRoutes.ts";
import { registerSprintFloors } from "./sprintFloors.ts";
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
// Sprint 2-10: real floor handlers replace the thin presence audit.
const sprintFloorsRegistered = registerSprintFloors(registerFloorHandler);
registerSprintRoutes(app, { q, run: () => active });
app.addHook("onRequest", async (req, rep) => {
  const host = req.headers.host;
  if(!allowDevice(req.headers.cookie))return rep.code(401).send({error:"USB-Sitzung abgelaufen"});
  if (
    !["127.0.0.1:" + port, "localhost:" + port].includes(host ?? "") ||
    (req.headers.origin && req.headers.origin !== "http://" + host) ||
    (req.method === "POST" &&
      !req.headers["content-type"]?.startsWith("application/json"))
  )
    return rep.code(403).send({ error: "Nur lokaler Zugriff" });
});
app.get("/", async (_, rep) =>
  rep.type("text/html").send(readFileSync("dist/index.html")),
);
const studioRouter=new Router();
void discoverLocal();
app.post<{Body:{prompt?:unknown}}>(root+"studio/answer",async(req,rep)=>{
 const prompt=req.body?.prompt;
 if(typeof prompt!=="string"||!prompt.trim()||prompt.length>3500)return rep.code(400).send({error:"Ungültiger Prompt"});
 try{return await studioAnswer(prompt, studioRouter, active)}
 catch{return rep.code(503).send({error:"Lokales Modell nicht erreichbar"})}
});
app.get(root+"capabilities",async()=>({server:true,localModel:await discoverLocal(),smithy:process.env.NEXUS_SMITHY_ENABLED==="1" && !!process.env.NEXUS_SMITHY_PROJECT,mesh:process.env.NEXUS_SWARM_ENABLED==="1" && !!process.env.FREE_ROUTE_HUNTER_API_KEY,sprints:{floors:sprintFloorsRegistered}}));
app.get(root + "state", async () => active ?? null);
app.post(root + "revenue", async (req, rep) => {
  try {
    const result = await recordRevenue(q, active, req.body);
    return rep.code(result.created ? 201 : 200).send(result);
  } catch (e) {
    return rep
      .code(400)
      .send({ error: e instanceof Error ? e.message : "Buchung ungültig" });
  }
});
app.get(root + "revenue/summary", async (_, rep) => {
  if (!active) return rep.code(404).send({ error: "Kein Lauf vorhanden" });
  return revenueSummary(q, active.projectId);
});
app.get(root + "events/stream", async (_, rep) => {
  rep.hijack();
  const s = rep.raw;
  s.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  const send = () =>
    s.write("data: " + JSON.stringify(active ?? null) + "\n\n");
  stream.on("state", send);
  send();
  const timer = setInterval(() => s.write(": ping\n\n"), 15000);
  s.on("close", () => {
    clearInterval(timer);
    stream.off("state", send);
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
async function run() {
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
    } catch {
      console.error("Worker oder Outbox gestört");
    } finally {
      busy = false;
    }
  }
  setTimeout(tick, 250);
}
console.log(await app.listen({ host: "127.0.0.1", port }));
tick();
