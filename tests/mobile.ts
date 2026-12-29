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
    if(url.endsWith('/repos/a/b'))return Response.json({default_branch:'main',archived:false});
    if(url.endsWith('/commits/main'))return Response.json({sha:'a'.repeat(40),commit:{tree:{sha:'b'.repeat(40)}}});
    assert.equal(url, "https://api.github.com/repos/a/b/git/trees/"+'b'.repeat(40)+"?recursive=1");
    return Response.json({ truncated: true, tree: [], sha: 'b'.repeat(40) });
  });
  await assert.rejects(
    quickCheck("https://github.com/a/b.git"),
    /unvollständig/,
  );
});
