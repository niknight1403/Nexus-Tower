import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import pg from "pg";
import { readFileSync } from "node:fs";
import type { Run } from "../../../packages/floor-engine/src/engine.ts";
// Tenant mode owns its schema through db/migrations/*; the legacy bootstrap must
// never run against a tenant database, so the store stays closed there.
const tenantMode = process.env.NEXUS_TENANT_MODE === "1";
const db: pg.Client | PGlite | null = tenantMode
  ? null
  : process.env.DATABASE_URL
    ? new pg.Client({ connectionString: process.env.DATABASE_URL })
    : new PGlite(process.env.DATA_DIR || "./tower-data", {
        extensions: { vector },
      });
if (db instanceof pg.Client) {
  await db.connect();
  await db.query("SELECT pg_advisory_lock(507751)");
}
try {
  if (db)
    for (const file of ["schema", "schema_sprints", "seed_floors"]) {
      const sql = readFileSync("db/" + file + ".sql", "utf8");
      if (db instanceof pg.Client) await db.query(sql);
      else await db.exec(sql);
    }
} finally {
  if (db instanceof pg.Client) {
    await db.query("SELECT pg_advisory_unlock(507751)");
  }
}
export const legacyStoreActive = db !== null;
export async function q(sql: string, ...args: unknown[]) {
  if (!db) throw Error("MANDANTENMODUS_KEIN_LEGACY_STORE");
  if (db instanceof pg.Client) return (await db.query(sql, args)).rows;
  return (await db.query<Record<string, any>>(sql, args)).rows;
}
export async function closeStore() {
  if (!db) return;
  if (db instanceof pg.Client) await db.end();
  else await db.close();
}
export async function current(): Promise<Run | undefined> {
  if (!db) return undefined;
  return (
    await q("select state from checkpoints order by coalesce(state->'events'->0->>'timestamp',created_at::text) desc limit 1")
  )[0]?.state;
}
export async function save(r: Run) {
  if (!db) throw Error("MANDANTENMODUS_KEIN_LEGACY_STORE");
  await q("BEGIN");
  try {
    const project = (
      await q(
        "insert into projects values($1,$2) on conflict(github_url) do update set github_url=excluded.github_url returning id",
        r.projectId,
        r.githubUrl,
      )
    )[0];
    r.projectId = project.id;
    const j = JSON.stringify;
    const a = r.artifacts.at(-1);
    if (
      a &&
      !(await q("select id from project_artifacts where id=$1", a.id)).length
    ) {
      const last = (
        await q(
          "select * from project_artifacts where project_id=$1 and source_floor_id=$2 order by version desc limit 1",
          project.id,
          a.sourceFloorId,
        )
      )[0];
      if (last?.checksum_sha256 === a.checksumSha256) {
        a.id = last.id;
        a.version = last.version;
      } else {
        a.version = (last?.version ?? 0) + 1;
        await q(
          "insert into project_artifacts values($1,$2,$3,$4,$5,$6)",
          a.id,
          project.id,
          a.sourceFloorId,
          a.version,
          a.checksumSha256,
          j(a.content),
        );
        if (a.sourceFloorId === 49 && !r.demo)
          await q(
            "insert into strategic_memory(id,project_id,summary) values($1,$2,$3)",
            a.id,
            project.id,
            String(a.content.plan),
          );
      }
    }
    await q(
      "insert into checkpoints(trace_id,project_id,revision,state) values($1,$2,$3,$4) on conflict(trace_id) do update set state=excluded.state,revision=excluded.revision",
      r.traceId,
      project.id,
      r.revision,
      j(r),
    );
    for (const p of r.proposals)
      await q(
        "insert into swarm_proposals values($1,$2,$3,$4) on conflict(id) do update set status=excluded.status,payload=excluded.payload",
        p.id,
        r.traceId,
        p.status,
        j(p),
      );
    const d = r.decision;
    if (d)
      await q(
        "insert into apex_decisions values($1,$2,$3,$4,case when $3='APPROVED' then now() end) on conflict(id) do update set status=excluded.status,payload=excluded.payload,approved_at=coalesce(apex_decisions.approved_at,excluded.approved_at)",
        d.id,
        r.traceId,
        d.status,
        j(d),
      );
    const e = r.events[0];
    await q(
      "insert into floor_executions values($1,$2,$3,$4,$5)",
      e.eventId,
      r.traceId,
      e.sourceFloor,
      e.status,
      j(e),
    );
    await q(
      "insert into outbox_events(id,payload) values($1,$2)",
      e.eventId,
      j({ ...e, revision: r.revision }),
    );
    await q("COMMIT");
  } catch (e) {
    await q("ROLLBACK");
    throw e;
  }
}
