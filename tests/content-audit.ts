import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { audit, signals } from "../packages/floor-engine/src/audit.ts";
import { start, step } from "../packages/floor-engine/src/engine.ts";
import { createWorker } from "../apps/api/src/worker.ts";

function fixture(body: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "nt-evidence-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    body(dir);
    execFileSync("git", ["add", "."], { cwd: dir });
    const raw = execFileSync(
      "python3",
      [resolve("apps/worker/src/scan.py"), dir],
      { encoding: "utf8" },
    );
    assert(!raw.includes("do_not_export"));
    return JSON.parse(raw);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test("F00 liefert für alle 37 Inhaltsprüfungen nur Pfade und Zeilennummern", async () => {
  const map = fixture((dir) => {
    writeFileSync(
      join(dir, "probe.md"),
      [
        "do_not_export",
        "app.get( aria-label create table test npm audit consent revoke SPDX-License-Identifier:",
        "cache-control <manifest <application plan: free runs-on: run: proxy_pass logger.info(",
        "pg_dump budget exceeded secretKeyRef: <svg viewBox= onboarding step i18next npm ci",
        "experiment variant steps to reproduce featureFlag stripe.checkout hubspot sendmail(",
        "affiliate_id upsell offer churn rate competitor price trend keyword workspace:*",
        "openapi: paths: support_ticket influencer campaign forecast target cashflow",
        "<<<<<<< HEAD",
        "=======",
        ">>>>>>> branch",
      ].join("\n"),
    );
  });
  assert.equal(Object.keys(signals).length, 37);
  assert.deepEqual(Object.keys(map.contentChecks.hits), Object.keys(signals));
  const run = start("https://github.com/x/y", false, false);
  run.queue = [0];
  await step(run, async () => ({ ...map, message: "import" }));
  for (const id of Object.keys(signals).map(Number)) {
    const output = audit(id, map);
    assert.equal(output.mode, "content");
    assert.equal(output.evidence?.length, 1, "F" + id);
    assert.equal(output.blocked, id === 48);
    assert.deepEqual(await createWorker()(run, id), output);
  }
  run.queue = [6, 48];
  await step(run);
  assert.deepEqual(run.artifacts.at(-1)?.content.evidence, [
    { path: "probe.md", lines: [2] },
  ]);
  await step(run);
  assert.equal(run.events[0].status, "BLOCKED");
});
test("Namenshinweis, leerer Inhalt, unsichere Eingaben und beschädigte Berichte unterscheiden", () => {
  const map = fixture((dir) => {
    writeFileSync(join(dir, "server.ts"), "nothing");
    writeFileSync(join(dir, ".env"), "app.get(do_not_export");
    writeFileSync(join(dir, "large.js"), "app.get(" + "a".repeat(250001));
    writeFileSync(join(dir, "binary.js"), "\0app.get(");
    symlinkSync("cycle.ts", join(dir, "cycle.ts"));
  });
  assert.equal(map.contentChecks.checked, 1);
  assert.deepEqual(audit(6, map).evidence, []);
  assert.deepEqual(audit(6, map.files).evidence, ["server.ts"]);
  map.contentChecks.hits["6"] = [{ path: "server.ts", lines: [-1] }];
  assert.equal(audit(6, map).blocked, true);
});
test("Maximal fünf Belege pro Etage und expliziter Budgetabbruch", () => {
  const map = fixture((dir) => {
    for (let n = 0; n < 19; n++)
      writeFileSync(join(dir, n + ".js"), "app.get(" + "a".repeat(249990));
  });
  const check = audit(6, map);
  assert.equal(check.evidence?.length, 5);
  assert.match(check.message, /Scanlimit/);
});
