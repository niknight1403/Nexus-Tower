import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import {
  TenantRuntime,
  minimumRole,
  requireTenantId,
  type TenantPool,
} from "../apps/api/src/tenantRuntime.ts";

const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const identityA = "33333333-3333-4333-8333-333333333333";
const identityB = "44444444-4444-4444-8444-444444444444";
const outsider = "55555555-5555-4555-8555-555555555555";
const projectA = "66666666-6666-4666-8666-666666666666";
const projectB = "77777777-7777-4777-8777-777777777777";
const issuer = "https://id.example.test";

async function database() {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(readFileSync("db/schema.sql", "utf8"));
  await db.exec(readFileSync("db/schema_sprints.sql", "utf8"));
  await db.exec(readFileSync("db/migrations/001_tenant_foundation.sql", "utf8"));
  await db.exec(readFileSync("db/migrations/002_sprints_tenant.sql", "utf8"));
  await db.query("insert into tenants(id,name) values($1,$2),($3,$4)", [a, "A", b, "B"]);
  await db.query(
    "insert into identities(id,issuer,subject) values($1,$2,$3),($4,$2,$5),($6,$2,$7)",
    [identityA, issuer, "anna", identityB, "bea", outsider, "ohne-mitgliedschaft"],
  );
  await db.query(
    "insert into memberships(tenant_id,identity_id,role) values($1,$2,'editor'),($3,$4,'viewer')",
    [a, identityA, b, identityB],
  );
  await db.query(
    "insert into projects(id,github_url,tenant_id) values($1,$2,$3),($4,$5,$6)",
    [projectA, "https://github.com/a/a", a, projectB, "https://github.com/b/b", b],
  );
  // The runtime role must be non-owner and NOBYPASSRLS; provisioning does this.
  await db.exec(`create role nexus_runtime nologin nosuperuser nobypassrls;
    grant usage on schema public to nexus_runtime;
    grant select,insert,update,delete on
      tenants, identities, memberships, projects, checkpoints, integrations,
      integration_events, deep_agent_sessions, swarm_runs, engineering_jobs,
      loop_records, build_jobs, mobile_builds, releases, mesh_executions
      to nexus_runtime;
    set role nexus_runtime;`);
  const pool: TenantPool = {
    connect: async () => ({
      query: (sql: string, args?: unknown[]) => db.query(sql, args as never),
      release: () => {},
    }),
  };
  return { db, pool };
}

test("Mandantenschaltung: nur konfigurierte, gültige Mandanten-IDs", () => {
  assert.throws(() => requireTenantId({} as NodeJS.ProcessEnv), /NEXUS_TENANT_ID_INVALID/);
  assert.throws(() => requireTenantId({ NEXUS_TENANT_ID: "abc" } as NodeJS.ProcessEnv), /INVALID/);
  assert.equal(requireTenantId({ NEXUS_TENANT_ID: a.toUpperCase() } as NodeJS.ProcessEnv), a);
  assert.equal(minimumRole("GET"), "viewer");
  assert.equal(minimumRole("POST"), "editor");
});

test("Mandantenschaltung: RLS isoliert alle Sprint-Tabellen in echten Transaktionen", async () => {
  const { db, pool } = await database();
  try {
    const anna = new TenantRuntime(pool, { issuer, subject: "anna" }, a, "editor");
    // An insert without tenant_id inherits the verified scope.
    await anna.query(
      "insert into integrations(id,project_id,kind,name,endpoint,secret_sha256,scopes,status) values($1,$2,$3,$4,$5,$6,$7,$8)",
      crypto.randomUUID(),
      projectA,
      "webhook",
      "Anna",
      "",
      "a".repeat(64),
      JSON.stringify([]),
      "ACTIVE",
    );
    const own = await anna.query("select tenant_id from integrations");
    assert.equal(own.length, 1);
    assert.equal(own[0].tenant_id, a);

    const bea = new TenantRuntime(pool, { issuer, subject: "bea" }, b, "viewer");
    assert.deepEqual(await bea.query("select tenant_id from integrations"), [], "fremde Zeilen sind unsichtbar");
    assert.equal(
      (await bea.query("select id from projects")).length,
      1,
      "jeder Mandant sieht nur sein Projekt",
    );
    assert.equal((await anna.query("select id from projects"))[0].id, projectA);

    // A write that names another tenant is refused by the policy itself.
    await assert.rejects(
      anna.query(
        "insert into integrations(id,project_id,kind,name,endpoint,secret_sha256,scopes,status,tenant_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        crypto.randomUUID(),
        projectB,
        "webhook",
        "Fremd",
        "",
        "b".repeat(64),
        JSON.stringify([]),
        "ACTIVE",
        b,
      ),
      /row-level security|foreign key|violates/i,
    );

    // A viewer cannot write; the role requirement is enforced before SQL runs.
    const beaWrite = new TenantRuntime(pool, { issuer, subject: "bea" }, b, "editor");
    await assert.rejects(
      beaWrite.query(
        "insert into swarm_runs(id,project_id,brief,commit,state) values($1,$2,$3,$4,$5)",
        crypto.randomUUID(),
        projectB,
        "x",
        "y",
        "{}",
      ),
      /TENANT_ACCESS_DENIED/,
    );

    // An identity without membership gets nothing at all.
    const ghost = new TenantRuntime(pool, { issuer, subject: "ohne-mitgliedschaft" }, a, "viewer");
    await assert.rejects(ghost.query("select 1 as ok"), /TENANT_ACCESS_DENIED/);

    // Checkpoints follow the same scope, so a run is never shared across tenants.
    await db.exec("reset role");
    await db.query(
      "insert into checkpoints(trace_id,project_id,revision,state,tenant_id) values($1,$2,1,$3,$4),($5,$6,1,$7,$8)",
      [
        crypto.randomUUID(),
        projectA,
        JSON.stringify({ traceId: "a" }),
        a,
        crypto.randomUUID(),
        projectB,
        JSON.stringify({ traceId: "b" }),
        b,
      ],
    );
    await db.exec("set role nexus_runtime");
    assert.equal((await anna.currentRun())?.traceId, "a");
    assert.equal((await bea.currentRun())?.traceId, "b");
  } finally {
    await db.close();
  }
});

test("Mandantenschaltung: Insert ohne Scope scheitert geschlossen", async () => {
  const { db } = await database();
  try {
    // Runtime role, no tenant scope set: the default evaluates to NULL and the
    // NOT NULL constraint rejects the row instead of writing an orphan.
    await assert.rejects(
      db.query(
        "insert into integrations(id,project_id,kind,name,endpoint,secret_sha256,scopes,status) values($1,$2,$3,$4,$5,$6,$7,$8)",
        [
          crypto.randomUUID(),
          projectA,
          "webhook",
          "Ohne Scope",
          "",
          "c".repeat(64),
          JSON.stringify([]),
          "ACTIVE",
        ],
      ),
      /null value|violates not-null|row-level security/i,
    );
    assert.equal((await db.query("select id from integrations")).rows.length, 0);
  } finally {
    await db.close();
  }
});
