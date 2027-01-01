import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  assert.ok(address && typeof address === "object");
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return address.port;
}

test("Real PGlite project inventory and explicitly saved notes survive actual server restart", { timeout: 90000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), "nexus-project-restart-"));
  const dataDir = join(directory, "database");
  const one = crypto.randomUUID(), two = crypto.randomUUID(), demo = crypto.randomUUID();
  const firstTrace = crypto.randomUUID(), newTrace = crypto.randomUUID(), otherTrace = crypto.randomUUID();
  const db = new PGlite(dataDir, { extensions: { vector } });
  try {
    await db.exec(readFileSync("db/schema.sql", "utf8"));
    for (const [id, url] of [[one, "https://github.com/test/alpha"], [two, "https://github.com/test/beta"], [demo, "Atelier / Lichtwerk"]])
      await db.query("insert into projects(id,github_url) values($1,$2)", [id, url]);
    // Explicit database fixtures. Queue is empty: no external repository or model is touched.
    for (const [project, trace, revision, timestamp] of [
      [one, firstTrace, 3, "2026-01-01T00:00:00Z"],
      [two, otherTrace, 4, "2026-01-02T00:00:00Z"],
      [one, newTrace, 8, "2026-01-03T00:00:00Z"],
      [demo, crypto.randomUUID(), 2, "2026-01-04T00:00:00Z"],
    ]) {
      const state = { traceId: trace, projectId: project, queue: [], events: [], artifacts: [], proposals: [], revision, githubUrl: project === demo ? "Atelier / Lichtwerk" : project === one ? "https://github.com/test/alpha" : "https://github.com/test/beta", demo: project === demo, autopilot: false };
      await db.query("insert into checkpoints(trace_id,project_id,revision,state,created_at) values($1,$2,$3,$4,$5)", [trace, project, revision, JSON.stringify(state), timestamp]);
    }
  } finally { await db.close(); }
  const token = "b".repeat(64); // Test-only value, not a real session secret.
  let savedNote = "";
  try {
    for (let run = 0; run < 2; run++) {
      const port = await freePort();
      const child = spawn(process.execPath, ["apps/api/src/server.ts"], { cwd: process.cwd(), env: { PATH: process.env.PATH, HOME: directory, PORT: String(port), DATA_DIR: dataDir, NEXUS_DEVICE_TOKEN: token }, stdio: ["ignore", "pipe", "pipe"] });
      const exit = once(child, "exit");
      let diagnostic = "";
      child.stdout.on("data", chunk => diagnostic = (diagnostic + chunk).slice(-4000));
      child.stderr.on("data", chunk => diagnostic = (diagnostic + chunk).slice(-4000));
      try {
        const url = `http://127.0.0.1:${port}/api/tower/projects`;
        let response: Response | undefined;
        const deadline = Date.now() + 20000;
        while (Date.now() < deadline) {
          if (child.exitCode !== null) throw Error("server exited: " + diagnostic);
          try { response = await fetch(url, { headers: { Cookie: "nexus_device=" + token }, signal: AbortSignal.timeout(3000) }); break; } catch {}
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.ok(response, "startup timeout: " + diagnostic);
        assert.equal(response.status, 200);
        const json = await response.json() as { projects: {id:string;githubUrl:string;traceId:string;revision:number}[] };
        assert.equal(json.projects.length, 2);
        assert.deepEqual(json.projects.map(project => project.id), [one, two]);
        assert.equal(json.projects[0].traceId, newTrace);
        assert.equal(json.projects[0].revision, 8);
        assert.equal(json.projects[0].githubUrl, "https://github.com/test/alpha");
        assert.ok(!JSON.stringify(json).includes("Atelier / Lichtwerk"));
        const unauthenticated = await fetch(url, { signal: AbortSignal.timeout(3000) });
        assert.equal(unauthenticated.status, 401);
        const root = `http://127.0.0.1:${port}/api/tower/projects`;
        const headers = { Cookie: "nexus_device=" + token, "Content-Type": "application/json" };
        const notes = (id: string) => `${root}/${id}/notes`;
        if (run === 0) {
          const rejected = await fetch(notes(one), { method: "POST", headers, body: JSON.stringify({ title: "Secret", body: "api_key=" + "x".repeat(24) }) });
          assert.equal(rejected.status, 400);
          assert.equal((await rejected.json()).error, "POSSIBLE_SECRET");
          const added = await fetch(notes(one), { method: "POST", headers, body: JSON.stringify({ title: "Entscheidung", body: "Nur lokale Modelle verwenden" }) });
          assert.equal(added.status, 201);
          savedNote = (await added.json()).note.id;
          assert.match(savedNote, /^[0-9a-f-]{36}$/);
          const updated = await fetch(`${notes(one)}/${savedNote}`, { method: "PATCH", headers, body: JSON.stringify({ title: "Entscheidung", body: "Nur geprüfte lokale Modelle verwenden", version: 1 }) });
          assert.equal(updated.status, 200);
          assert.equal((await updated.json()).note.version, 2);
          const previewUrl = `${root}/${one}/context/preview`;
          const preview = await fetch(previewUrl, { method: "POST", headers, body: JSON.stringify({ noteIds: [savedNote], contentByteBudget: 500 }) });
          assert.equal(preview.status, 200);
          const bundle = await preview.json();
          assert.equal(bundle.trust, "untrusted-user-data");
          assert.equal(bundle.projectId, one);
          assert.equal(bundle.notes[0].body, "Nur geprüfte lokale Modelle verwenden");
          assert.equal(bundle.notes[0].version, 2);
          const mixed = await fetch(`${root}/${two}/context/preview`, { method: "POST", headers, body: JSON.stringify({ noteIds: [savedNote], contentByteBudget: 500 }) });
          assert.equal(mixed.status, 404);
          assert.equal((await mixed.json()).error, "NOTE_NOT_FOUND");
          const noCookie = await fetch(previewUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ noteIds: [savedNote], contentByteBudget: 500 }) });
          assert.equal(noCookie.status, 401);
          const search = await fetch(`${notes(one)}?q=Modelle`, { headers });
          assert.equal(search.status, 200);
          assert.equal((await search.json()).notes[0].id, savedNote);
          const crossSearch = await fetch(`${notes(two)}?q=Modelle`, { headers });
          assert.deepEqual((await crossSearch.json()).notes, []);
          const invalidSearch = await fetch(`${notes(one)}?q=`, { headers });
          assert.equal(invalidSearch.status, 400);
          assert.equal((await invalidSearch.json()).error, "INVALID_QUERY");
          const stale = await fetch(`${notes(one)}/${savedNote}`, { method: "PATCH", headers, body: JSON.stringify({ title: "Alte Fassung", body: "Darf nicht überschreiben", version: 1 }) });
          assert.equal(stale.status, 409);
          assert.equal((await stale.json()).error, "VERSION_CONFLICT");
          const foreign = await fetch(`${notes(two)}/${savedNote}`, { method: "PATCH", headers, body: JSON.stringify({ title: "Fremd", body: "Darf nicht überschreiben", version: 2 }) });
          assert.equal(foreign.status, 404);
          const other = await fetch(notes(two), { headers });
          assert.deepEqual((await other.json()).notes, []);
          const foreignDeletion = await fetch(`${notes(two)}/${savedNote}`, { method: "DELETE", headers: { Cookie: headers.Cookie, "X-Nexus-Confirm": "delete" } });
          assert.equal(foreignDeletion.status, 404);
          const noConfirmation = await fetch(`${notes(one)}/${savedNote}`, { method: "DELETE", headers: { Cookie: headers.Cookie } });
          assert.equal(noConfirmation.status, 400);
          assert.equal((await noConfirmation.json()).error, "CONFIRMATION_REQUIRED");
        } else {
          const restored = await fetch(notes(one), { headers });
          const stored = (await restored.json()).notes;
          assert.equal(stored.length, 1);
          assert.equal(stored[0].id, savedNote);
          assert.equal(stored[0].body, "Nur geprüfte lokale Modelle verwenden");
          assert.equal(stored[0].version, 2);
          const deleted = await fetch(`${notes(one)}/${savedNote}`, { method: "DELETE", headers: { Cookie: headers.Cookie, "X-Nexus-Confirm": "delete" } });
          assert.equal(deleted.status, 204);
          assert.deepEqual((await (await fetch(notes(one), { headers })).json()).notes, []);
        }

      } finally {
        child.kill("SIGTERM");
        const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
        await exit;
        clearTimeout(timer);
      }
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
