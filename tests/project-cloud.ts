import test from "node:test";
import assert from "node:assert/strict";
import {
  parseGitHubRepo,
  distributeProjectToTower,
  ProjectImportError,
} from "../apps/api/src/projectImport.ts";
import {
  buildCodespacesUrl,
  getSandboxAdapterStatus,
} from "../apps/api/src/cloudComputer.ts";
import { MISSION_CLUSTERS } from "../packages/shared-types/src/mission.ts";
import { floors } from "../packages/floor-engine/src/engine.ts";

test("parseGitHubRepo accepts owner/repo and https://github.com URLs", () => {
  assert.deepEqual(parseGitHubRepo("niknight1403/Nexus-Tower"), {
    owner: "niknight1403",
    name: "Nexus-Tower",
    repo: "niknight1403/Nexus-Tower",
    branch: undefined,
  });
  assert.deepEqual(
    parseGitHubRepo("https://github.com/niknight1403/Nexus-Tower.git"),
    {
      owner: "niknight1403",
      name: "Nexus-Tower",
      repo: "niknight1403/Nexus-Tower",
      branch: undefined,
    },
  );
  assert.deepEqual(
    parseGitHubRepo("https://github.com/niknight1403/Nexus-Tower/tree/main"),
    {
      owner: "niknight1403",
      name: "Nexus-Tower",
      repo: "niknight1403/Nexus-Tower",
      branch: "main",
    },
  );
});

test("parseGitHubRepo rejects SSRF, non-GitHub hosts, queries, credentials, and traversal", () => {
  const badInputs = [
    "http://127.0.0.1:8080/a/b",
    "https://169.254.169.254/latest/meta-data",
    "https://evil.example/niknight1403/Nexus-Tower",
    "https://user:pass@github.com/niknight1403/Nexus-Tower",
    "https://github.com/niknight1403/Nexus-Tower?tab=readme",
    "https://github.com/niknight1403/Nexus-Tower#readme",
    "https://github.com/niknight1403/Nexus-Tower/blob/main/README.md",
    "../secret/repo",
    "owner/repo/../other",
    "git@github.com:niknight1403/Nexus-Tower.git",
    "owner/repo;rm -rf /",
  ];
  for (const bad of badInputs) {
    assert.throws(
      () => parseGitHubRepo(bad),
      ProjectImportError,
      `expected rejection for: ${bad}`,
    );
  }
  assert.throws(
    () => parseGitHubRepo("niknight1403/Nexus-Tower", "../bad"),
    ProjectImportError,
  );
});

test("MISSION_CLUSTERS covers all 51 floors exactly once", () => {
  const seen = new Set<number>();
  for (const cluster of MISSION_CLUSTERS) {
    for (const fid of cluster.floorIds) {
      assert.equal(seen.has(fid), false, `duplicate floorId ${fid}`);
      seen.add(fid);
    }
  }
  assert.equal(MISSION_CLUSTERS.length, 4);
  assert.equal(seen.size, floors.length);
  for (const f of floors) {
    assert.equal(seen.has(f.floorId), true, `missing floorId ${f.floorId}`);
  }
});

test("distributeProjectToTower distributes real paths across 4 clusters and keeps F46 strictly LOCKED", () => {
  const target = parseGitHubRepo("niknight1403/Nexus-Tower", "main");
  const snapshot = distributeProjectToTower({
    owner: target.owner,
    name: target.name,
    branch: "main",
    commitSha: "a".repeat(40),
    treeSha: "b".repeat(40),
    focusNote: "UX ruhiger machen",
    source: "github-api",
    metadata: {
      description: "Test repo",
      language: "TypeScript",
      defaultBranch: "main",
      archived: false,
      stars: 1,
      openIssues: 0,
      license: "MIT",
      htmlUrl: "https://github.com/niknight1403/Nexus-Tower",
      isPrivate: false,
    },
    paths: [
      "README.md",
      "package.json",
      "apps/web/src/main.tsx",
      "apps/api/src/server.ts",
      "tests/project-cloud.ts",
      ".github/workflows/accept-source.yml",
      "docs/privacy.md",
    ],
    treeTruncated: false,
    readmeExcerpt: "# Nexus-Tower",
    keyFiles: [{ path: "package.json", summary: "node scripts" }],
  });

  assert.equal(snapshot.clusters.length, 4);
  assert.equal(Object.keys(snapshot.floors).length, 51);
  assert.equal(snapshot.floors[46].status, "LOCKED");
  assert.match(snapshot.floors[46].summary, /gesperrt/i);
  assert.equal(snapshot.floors[0].status, "READY");
  assert.ok(snapshot.clusters.find((c) => c.id === "analyze")!.lockedCount === 1);
  assert.ok(snapshot.clusters.find((c) => c.id === "develop")!.highlights.some((h) => h.includes("UX ruhiger machen")));
});

test("buildCodespacesUrl and getSandboxAdapterStatus report honest free/optional status", () => {
  assert.equal(buildCodespacesUrl(null), null);
  assert.equal(
    buildCodespacesUrl("niknight1403/Nexus-Tower", "main"),
    "https://codespaces.new/niknight1403/Nexus-Tower?ref=main",
  );
  assert.equal(buildCodespacesUrl("https://evil.example/a/b"), null);

  const unset = getSandboxAdapterStatus({});
  assert.equal(unset.status, "optional_unconfigured");
  assert.equal(unset.label, "Optional · nicht konfiguriert");

  const configured = getSandboxAdapterStatus({
    NEXUS_SANDBOX_PROVIDER: "e2b",
    NEXUS_SANDBOX_API_KEY: "dummy-key-for-unit-test",
  });
  assert.equal(configured.status, "configured");
  assert.equal(configured.provider, "e2b");
});
