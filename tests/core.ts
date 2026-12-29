import test from "node:test";
import assert from "node:assert/strict";
import {
  start,
  step,
  vote,
  floors,
  FloorRegistry,
  type Run,
} from "../packages/floor-engine/src/engine.ts";
import { Router } from "../packages/llm-router/src/router.ts";
async function drain(r: Run) {
  let n = 0;
  while (r.queue.length) {
    assert(++n <= 15);
    await step(r);
  }
}
test("E bis F50", () => {
  assert.deepEqual(
    floors.map((f) => f.floorId),
    Array.from({ length: 51 }, (_, i) => i),
  );
  assert.throws(() => new FloorRegistry([]));
});
test("Import nur von GitHub", () => {
  for (const bad of [
    "https://github.com/x/..",
    "https://github.com.evil/x/y",
    "file:///etc",
    "https://github.com/x/y?token=abc",
  ])
    assert.throws(() => start(bad, false, false));
});
test("Freigaben, Ablehnung, Replay", async () => {
  const r = start("", true, false);
  await drain(r);
  vote(r, r.proposals[0].id, false);
  assert.throws(() => vote(r, r.proposals[0].id, true));
  vote(r, r.proposals[1].id, true);
  await drain(r);
  assert.equal(r.decision?.proposalId, r.proposals[1].id);
  vote(r, r.decision!.id, false);
  assert.throws(() => vote(r, r.decision!.id, true));
  assert.equal(r.queue.length, 0);
});
test("Autopilot endet am Release-Gate", async () => {
  const r = start("", true, true);
  await drain(r);
  assert.deepEqual(
    r.artifacts.map((a) => a.sourceFloorId),
    [0, 1, 2, 3, 4, 5, 50, 31, 38, 49, 46],
  );
  assert.equal(r.events[0].status, "BLOCKED");
  assert.equal(r.decision?.snapshot.length, 6);
});
test("Importfehler stoppt Folgeschritte", async () => {
  const r = start("https://github.com/a/b", false, true);
  await step(r, async () => {
    throw Error("offline");
  });
  assert.equal(r.events[0].status, "FAILED");
  assert.equal(r.queue.length, 0);
});
test("429 sperrt weitere Anfragen bis zur Probe", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("", { status: 429, headers: { "retry-after": "120" } }),
  );
  const router = new Router();
  await assert.rejects(router.complete("x", true));
  await assert.rejects(router.complete("x", true));
  assert.equal(mock.mock.callCount(), 1);
  assert(router.circuits.get("ollama")!.until > Date.now() + 110000);
});
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
test("Python-Worker liest Git-Index ohne Env-Werte", () => {
  const cwd = mkdtempSync(join(tmpdir(), "tower-test-"));
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd });
    git("init", "-q");
    writeFileSync(join(cwd, ".env.example"), "DEMO_KEY=do_not_export");
    writeFileSync(join(cwd, "package.json"), '{"dependencies":{"react":"19"}}');
    writeFileSync(join(cwd, "app.ts"), "// TODO");
    git("add", ".");
    const raw = execFileSync(
      "python3",
      [resolve("apps/worker/src/scan.py"), cwd],
      { encoding: "utf8" },
    );
    assert(!raw.includes("do_not_export"));
    const scan = JSON.parse(raw);
    assert.deepEqual(scan.envKeys, ["DEMO_KEY"]);
    assert.deepEqual(scan.dependencies, ["react"]);
    assert.deepEqual(scan.markers, ["app.ts"]);
  } finally {
    rmSync(cwd, { recursive: true });
  }
});
