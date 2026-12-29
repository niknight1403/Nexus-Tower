import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { generate, edit, candidates } from "../apps/api/src/engineering.ts";
import { start, step } from "../packages/floor-engine/src/engine.ts";
test("Zielwahl im Monorepo ohne fremde Ausweichdatei", () => {
  const list = [
    "src/other.ts",
    "apps/web/src/cart.ts",
    "src/tests/cart.ts",
    "../src/cart.ts",
  ];
  assert.deepEqual(
    candidates(list, list, "cart.ts korrigieren").map((x) => x.file),
    [list[1]],
  );
  assert.equal(candidates(list, list, "booking.ts").length, 0);
});
test("Eindeutigkeit und Syntax sind Pflicht", () => {
  assert.throws(() => edit("x+x", '{"before":"x","after":"y"}', "x.ts"));
  assert.throws(
    () => edit("let x=1", '{"before":"1","after":"("}', "x.ts"),
    /SYNTAX/,
  );
});
test("Lokale Modell-Fixture mit Korrektur erzeugt anwendbaren Git-Patch", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "nt-"));
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd });
    git("init", "-q");
    mkdirSync(join(cwd, "src"));
    const file = "src/cart.ts";
    writeFileSync(join(cwd, file), "export const sum = 1;\n");
    git("add", ".");
    let calls = 0;
    const out = await generate(cwd, file, "cart.ts", {
      async complete(_, local) {
        assert(local);
        return {
          model: "fixture",
          provider: "fixture",
          content: ++calls === 1 ? "invalid" : '{"before":"1","after":"2"}',
        };
      },
    });
    assert.equal(out.attempt, 2);
    git("restore", "--worktree", file);
    execFileSync("git", ["apply", "-"], { cwd, input: String(out.diff) });
    assert.equal(
      readFileSync(join(cwd, file), "utf8"),
      "export const sum = 2;\n",
    );
  } finally {
    rmSync(cwd, { recursive: true });
  }
});
test("F09 delegiert nur bei Testfehler und stoppt bei gleichem Patch", async () => {
  for (const reason of ["TEST_FAILED", "SANDBOX_FAILED"]) {
    const r = start("https://github.com/a/b", false, false);
    r.queue = [3, 4];
    const visited: number[] = [];
    while (r.queue.length) {
      assert(visited.length < 5);
      await step(r, async (_, i) => {
        visited.push(i);
        return { message: "fixture", diff: "x", blocked: i === 9, reason };
      });
    }
    assert.deepEqual(
      visited,
      reason === "TEST_FAILED" ? [3, 9, 10, 4] : [3, 9, 4],
    );
  }
});

test("Große Quelldateien und mögliche GitHub-Tokens erreichen das Modell nicht", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "nt-safety-"));
  try {
    mkdirSync(join(cwd, "src"));
    const file = "src/cart.ts";
    let calls = 0;
    const model = { async complete() { calls++; throw Error("Modell darf nicht laufen"); } };
    writeFileSync(join(cwd, file), "x".repeat(250001));
    assert.equal((await generate(cwd, file, "cart.ts", model)).blocked, true);
    writeFileSync(join(cwd, file), "export const example = 1;\n");
    const fakeToken = "github_pat_" + "A".repeat(32);
    assert.equal((await generate(cwd, file, "cart.ts", model, fakeToken)).blocked, true);
    assert.equal(calls, 0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
