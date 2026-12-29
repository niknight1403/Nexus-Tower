import test from "node:test";
import assert from "node:assert/strict";
import { quickCheck, inspect } from "../apps/web/src/quickcheck.ts";
test("QuickCheck lehnt fremde Hosts und Unterseiten ab", async () => {
  for (const url of [
    "https://github.com.example/x/y",
    "https://github.com/a/b/issues",
    "https://github.com/a/..",
  ])
    await assert.rejects(quickCheck(url), /öffentliche/);
});
test("Mobile Prüfung erkennt Projektdateien", () => {
  assert.deepEqual(
    inspect([
      "README.md",
      "apps/test/main.ts",
      ".github/workflows/test.yml",
      "package-lock.json",
    ]).map((x) => !!x.path),
    [true, true, true, true, false],
  );
});
test("GitHub-URL und unvollständiger Baum", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(
      url,
      "https://api.github.com/repos/a/b/git/trees/HEAD?recursive=1",
    );
    return Response.json({ truncated: true, tree: [], sha: "123" });
  });
  await assert.rejects(
    quickCheck("https://github.com/a/b.git"),
    /unvollständig/,
  );
});
