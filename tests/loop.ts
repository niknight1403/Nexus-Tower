import test from "node:test";
import assert from "node:assert/strict";
import { start, step, type Run } from "../packages/floor-engine/src/engine.ts";
import { repairLimit } from "../packages/floor-engine/src/loop.ts";
import { classifyFailure } from "../apps/api/src/engineering.ts";
async function exercise(limit: number, passAt = 99, duplicate = false) {
  let r: Run = start("https://github.com/x/y", false, true);
  r.maxRepairs = limit;
  r.queue = [3, 4];
  let round = 0;
  while (r.queue.length) {
    assert(r.artifacts.length < 11);
    await step(r, async (_, i) => {
      if (i === 9) {
        const diff = "patch" + round;
        return round === passAt
          ? { message: "ok", diff, testsPassed: true, exitCode: 0 }
          : { ...classifyFailure({ code: 1, stdout: "AssertionError" }), diff };
      }
      if (i === 10 && !duplicate) round++;
      return { message: "Entwurf", diff: "patch" + round };
    });
    r = JSON.parse(JSON.stringify(r));
  }
  return r.artifacts;
}
test("Wiederaufnahme bis zum zweiten erfolgreichen Prüflauf", async () => {
  const a = await exercise(3, 1);
  assert.deepEqual(
    a.map((x) => x.sourceFloorId),
    [3, 9, 10, 9, 4],
  );
  assert.equal(a[3].content.loopState, "PASSED");
  assert.equal(a[3].content.draftId, a[2].id);
});
test("Grenzen gelten auch im Autopilot", async () => {
  for (const n of [0, 1, 2, 3]) {
    const a = await exercise(n);
    assert.equal(a.filter((x) => x.sourceFloorId === 9).length, n + 1);
    assert.equal(a.at(-2)?.content.reason, "LIMIT");
  }
  assert.equal(repairLimit(undefined), 2);
  for (const x of [-1, 4, 0.5, "1", null]) assert.throws(() => repairLimit(x));
});
test("Doppelter Diff beendet die Schleife", async () => {
  const a = await exercise(3, 99, true);
  assert.equal(a.at(-2)?.content.reason, "DUPLICATE");
  assert.equal(a.length, 4);
});
test("Keine Logtexte oder Reparatur bei Infrastrukturfehlern", () => {
  const err = { code: 1, stderr: "AssertionError /src/cart.ts:42:9 SECRET123" };
  const r = classifyFailure(err);
  assert(!JSON.stringify(r).includes("SECRET123"));
  assert.match(r.message, /42:9/);
  for (const e of [
    { ...err, killed: true },
    { ...err, code: 125 },
    { code: 1, stderr: "MODULE_NOT_FOUND AssertionError" },
    { code: 1 },
  ])
    assert.equal(classifyFailure(e).reason, "SANDBOX_FAILED");
});
