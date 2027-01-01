import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { ProjectNotes } from "../apps/api/src/projectNotes.ts";

test("Existing unversioned notes migrate idempotently without losing content", { timeout: 30000 }, async () => {
  const db = new PGlite({ extensions: { vector } });
  const project = crypto.randomUUID(), note = crypto.randomUUID();
  try {
    await db.exec(`create table projects(id uuid primary key,github_url text unique not null);
      create table project_notes(id uuid primary key,project_id uuid not null references projects(id) on delete cascade,
      slot smallint not null check(slot between 1 and 100),title text not null,body text not null,
      created_at timestamptz not null default clock_timestamp(),unique(project_id,slot));`);
    await db.query("insert into projects values($1,$2)", [project, "https://github.com/example/project"]);
    await db.query("insert into project_notes(id,project_id,slot,title,body) values($1,$2,1,$3,$4)", [note, project, "Existing", "Preserve me"]);
    const schema = readFileSync("db/schema.sql", "utf8");
    await db.exec(schema);
    await db.exec(schema); // Startup migration is repeatable, not a destructive reset.
    const notes = new ProjectNotes(async (sql, ...args) => (await db.query<Record<string, unknown>>(sql, args)).rows);
    const stored = await notes.list(project);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].id, note);
    assert.equal(stored[0].body, "Preserve me");
    assert.equal(stored[0].version, 1);
    const updated = await notes.update(project, note, { title: "Existing", body: "Updated safely", version: 1 });
    assert.equal(updated.version, 2);
  } finally { await db.close(); }
});
