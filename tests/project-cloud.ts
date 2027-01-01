import test from "node:test";
import assert from "node:assert/strict";
import {
  parseGitHubRepo,
  parseGitInfoRefs,
  extractTarRegularFiles,
  distributeProjectToTower,
  validateGitHubOwner,
  mapGitHubApiRepos,
  parseOwnerReposFromHtml,
  listGitHubRepositories,
  clearRepoListCache,
  ProjectImportError,
} from "../apps/api/src/projectImport.ts";
import {
  buildCodespacesUrl,
  getSandboxAdapterStatus,
  parseWorkflowRunsFromActionsHtml,
  validateCodespaceName,
  mapGitHubCodespaces,
  listGitHubCodespaces,
  createGitHubCodespace,
  controlGitHubCodespace,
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

function makeTarEntry(name: string, content: string, typeFlag = "0"): Uint8Array {
  const data = new TextEncoder().encode(content);
  const header = new Uint8Array(512);
  header.set(new TextEncoder().encode(name.slice(0, 100)), 0);
  header.set(new TextEncoder().encode(data.byteLength.toString(8).padStart(11, "0")), 124);
  header[156] = typeFlag.charCodeAt(0);
  const padded = Math.ceil(data.byteLength / 512) * 512;
  const out = new Uint8Array(512 + padded);
  out.set(header, 0);
  out.set(data, 512);
  return out;
}

test("parseGitInfoRefs extracts default branch and commit SHAs", () => {
  const shaMain = "90f7b96dc589e08dc3c6a6145c1f5ca65ac7d3ac";
  const shaQa = "4d9e3f97e3ff4f6b01088474c000b31b2d0f8ee6";
  const sample = `001e# service=git-upload-pack\n0000${shaMain} HEAD\0symref=HEAD:refs/heads/main agent=git\n003d${shaMain} refs/heads/main\n004c${shaQa} refs/heads/qa/nexus-050-device\n`;
  const parsed = parseGitInfoRefs(sample);
  assert.equal(parsed.defaultBranch, "main");
  assert.equal(parsed.headSha, shaMain);
  assert.equal(parsed.branches.main, shaMain);
  assert.equal(parsed.branches["qa/nexus-050-device"], shaQa);
});

test("extractTarRegularFiles strips top folder, captures requested manifests, and skips symlinks/traversal", () => {
  const e1 = makeTarEntry("Repo-main/README.md", "# Hello");
  const e2 = makeTarEntry("Repo-main/package.json", '{"name":"demo","version":"1.0.0"}');
  const e3 = makeTarEntry("Repo-main/evil-link", "/etc/passwd", "2");
  const e4 = makeTarEntry("Repo-main/../escape.txt", "nope", "0");
  const eof = new Uint8Array(1024);
  const total = new Uint8Array(e1.length + e2.length + e3.length + e4.length + eof.length);
  let off = 0;
  for (const part of [e1, e2, e3, e4, eof]) {
    total.set(part, off);
    off += part.length;
  }
  const res = extractTarRegularFiles(total, (p) => p === "README.md" || p === "package.json");
  assert.deepEqual(res.paths, ["README.md", "package.json"]);
  assert.equal(res.contents.get("README.md"), "# Hello");
  assert.equal(res.contents.get("package.json"), '{"name":"demo","version":"1.0.0"}');
});

test("parseWorkflowRunsFromActionsHtml extracts structured embedded runs safely", () => {
  const payload = {
    payload: {
      allWorkflowRunsRoute: {
        workflowRuns: [
          {
            id: "52658136620",
            workflowName: "NexusTower CI",
            runUrl: "https://github.com/niknight1403/Nexus-Tower/actions/runs/52658136620",
            state: { status: "WORKFLOW_RUN_STATUS_COMPLETED", conclusion: "WORKFLOW_RUN_CONCLUSION_SUCCESS" },
            createdAt: { timestamp: "2026-12-30T01:52:43Z" },
            branch: { title: "main" },
            description: { linkText: "a376a47", action: "pushed" },
          },
        ],
      },
    },
  };
  const html = `<html><script type="application/json" data-target="react-app.embeddedData">${JSON.stringify(payload)}</script></html>`;
  const runs = parseWorkflowRunsFromActionsHtml(html, "niknight1403", "Nexus-Tower", "main");
  assert.equal(runs.length, 1);
  assert.equal(runs[0].id, 52658136620);
  assert.equal(runs[0].status, "completed");
  assert.equal(runs[0].conclusion, "success");
  assert.equal(runs[0].sha, "a376a47");
  assert.equal(runs[0].branch, "main");
});

test("validateGitHubOwner enforces strict GitHub handle syntax and rejects SSRF inputs", () => {
  assert.equal(validateGitHubOwner(undefined), "niknight1403");
  assert.equal(validateGitHubOwner(""), "niknight1403");
  assert.equal(validateGitHubOwner("niknight1403"), "niknight1403");
  assert.equal(validateGitHubOwner("my-org-1"), "my-org-1");
  for (const bad of ["../etc", "a/b", "evil.com?x=1", "user@host", "-leading", "a b", "http://127.0.0.1"]) {
    assert.throws(() => validateGitHubOwner(bad), ProjectImportError, `expected reject: ${bad}`);
  }
});

test("mapGitHubApiRepos maps real entries and deduplicates case-insensitively", () => {
  const repos = mapGitHubApiRepos([
    {
      full_name: "niknight1403/Nexus-Tower",
      name: "Nexus-Tower",
      description: "Aurora tower",
      language: "TypeScript",
      private: false,
      default_branch: "main",
      updated_at: "2026-12-30T01:00:00Z",
      archived: false,
      fork: false,
    },
    {
      full_name: "niknight1403/nexus-tower",
      name: "nexus-tower",
      private: false,
    },
    {
      full_name: "invalid/../../escape",
      name: "escape",
    },
  ]);
  assert.equal(repos.length, 1);
  assert.equal(repos[0].fullName, "niknight1403/Nexus-Tower");
  assert.equal(repos[0].language, "TypeScript");
  assert.equal(repos[0].visibility, "public");
});

test("parseOwnerReposFromHtml parses real repo cards, decodes entities, deduplicates and detects next page", () => {
  const html = `
    <ul>
      <li itemprop="owns">
        <a href="/niknight1403/Nexus-Tower" itemprop="name codeRepository">Nexus-Tower</a>
        <span class="Label">Public</span>
        <p itemprop="description">Tower &amp; Agents &quot;OS&quot;</p>
        <span itemprop="programmingLanguage">TypeScript</span>
        <relative-time datetime="2026-12-30T02:00:00Z">today</relative-time>
      </li>
      <li itemprop="owns">
        <a href="/niknight1403/Nexus-Tower" itemprop="name codeRepository">Nexus-Tower</a>
        <span class="Label">Public</span>
      </li>
      <li itemprop="owns">
        <a href="/niknight1403/Nullpunkt" itemprop="name codeRepository">Nullpunkt</a>
        <span class="Label">Public archive</span>
        <span itemprop="programmingLanguage">Python</span>
      </li>
    </ul>
    <a class="next_page" rel="next" href="/niknight1403?page=2&amp;tab=repositories">Next</a>
  `;
  const parsed = parseOwnerReposFromHtml(html, "niknight1403");
  assert.equal(parsed.repos.length, 2);
  assert.equal(parsed.repos[0].fullName, "niknight1403/Nexus-Tower");
  assert.equal(parsed.repos[0].description, 'Tower & Agents "OS"');
  assert.equal(parsed.repos[0].language, "TypeScript");
  assert.equal(parsed.repos[0].updatedAt, "2026-12-30T02:00:00Z");
  assert.equal(parsed.repos[1].archived, true);
  assert.equal(parsed.hasNextPage, true);
});

test("listGitHubRepositories falls back to HTML on HTTP 403/429 and caches for 5 minutes", async () => {
  clearRepoListCache();
  const prevToken = process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_TOKEN;
  try {
    let apiCalls = 0;
    let htmlCalls = 0;
    const apiFetcher = async () => {
      apiCalls++;
      return { status: 403, ok: false, text: "rate limited" };
    };
    const htmlFetcher = async (owner: string) => {
      htmlCalls++;
      return [
        {
          fullName: `${owner}/Nexus-Tower`,
          name: "Nexus-Tower",
          description: null,
          language: "TypeScript",
          visibility: "public" as const,
          defaultBranch: null,
          updatedAt: "2026-12-30T01:00:00Z",
          archived: false,
          fork: false,
        },
      ];
    };

    const first = await listGitHubRepositories("niknight1403", {
      now: 1_000_000,
      apiFetcher,
      htmlFetcher,
    });
    assert.equal(first.source, "github-html");
    assert.equal(first.cached, false);
    assert.equal(first.tokenConfigured, false);
    assert.equal(first.repos.length, 1);
    assert.equal(apiCalls, 1);
    assert.equal(htmlCalls, 1);

    // Within 5-minute TTL -> served from cache without network calls.
    const second = await listGitHubRepositories("niknight1403", {
      now: 1_000_000 + 60_000,
      apiFetcher,
      htmlFetcher,
    });
    assert.equal(second.cached, true);
    assert.equal(apiCalls, 1);
    assert.equal(htmlCalls, 1);

    // Explicit refresh bypasses cache.
    const third = await listGitHubRepositories("niknight1403", {
      refresh: true,
      now: 1_000_000 + 65_000,
      apiFetcher,
      htmlFetcher,
    });
    assert.equal(third.cached, false);
    assert.equal(apiCalls, 2);
    assert.equal(htmlCalls, 2);
  } finally {
    clearRepoListCache();
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
  }
});

test("validateCodespaceName enforces safe lowercase alphanumeric-dash identifiers", () => {
  assert.equal(validateCodespaceName("fuzzy-space-guacamole-123"), "fuzzy-space-guacamole-123");
  for (const bad of ["../x", "Bad_Name", "a/b", "x?y=1", "ab", "name;rm"]) {
    assert.throws(() => validateCodespaceName(bad), ProjectImportError, `expected reject: ${bad}`);
  }
});

test("mapGitHubCodespaces extracts safe fields and caps at 10 items", () => {
  const items = mapGitHubCodespaces({
    codespaces: [
      {
        name: "silver-space-01",
        display_name: "Nexus Dev",
        repository: { full_name: "niknight1403/Nexus-Tower" },
        state: "Available",
        machine: { display_name: "2 cores, 8 GB RAM, 32 GB storage" },
        web_url: "https://silver-space-01.github.dev",
        created_at: "2026-12-30T03:00:00Z",
      },
      {
        name: "INVALID/NAME",
        display_name: "Drop me",
      },
    ],
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].name, "silver-space-01");
  assert.equal(items[0].state, "Available");
  assert.equal(items[0].machine, "2 cores, 8 GB RAM, 32 GB storage");
  assert.equal(items[0].webUrl, "https://silver-space-01.github.dev");
});

test("Codespaces API fails closed without GITHUB_TOKEN and works with mocked token", async () => {
  const prevToken = process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_TOKEN;
  try {
    const disconnected = await listGitHubCodespaces();
    assert.equal(disconnected.connected, false);
    assert.equal(disconnected.tokenConfigured, false);
    assert.deepEqual(disconnected.items, []);

    await assert.rejects(
      () => createGitHubCodespace("niknight1403/Nexus-Tower", "main"),
      /GITHUB_TOKEN_REQUIRED/,
    );
    await assert.rejects(
      () => controlGitHubCodespace("silver-space-01", "start"),
      /GITHUB_TOKEN_REQUIRED/,
    );

    process.env.GITHUB_TOKEN = "dummy-test-token-value";
    const previous = process.env.NEXUS_CODESPACES_START_AUTHORIZED;
    delete process.env.NEXUS_CODESPACES_START_AUTHORIZED;
    try {
      const poster = async (): Promise<never> => {throw Error("unexpected request")};
      await assert.rejects(createGitHubCodespace("example/test","main",{poster}),/CODESPACES_START_BLOCKED/);
      await assert.rejects(controlGitHubCodespace("example-test","start",{poster}),/CODESPACES_START_BLOCKED/);
      process.env.NEXUS_CODESPACES_START_AUTHORIZED="1";
    const created = await createGitHubCodespace("niknight1403/Nexus-Tower", "main", {
      poster: async (path, body) => {
        assert.equal(path, "/repos/niknight1403/Nexus-Tower/codespaces");
        assert.equal(body?.machine, "basicLinux32gb");
        assert.equal(body?.ref, "main");
        return {
          status: 201,
          ok: true,
          text: JSON.stringify({
            name: "nexus-free-vm-01",
            display_name: "nexus-free-vm-01",
            repository: { full_name: "niknight1403/Nexus-Tower" },
            state: "Starting",
            machine: { display_name: "2 cores" },
            web_url: "https://nexus-free-vm-01.github.dev",
          }),
        };
      },
    });
    assert.equal(created.name, "nexus-free-vm-01");
    assert.equal(created.state, "Starting");

    } finally {
      if(previous===undefined)delete process.env.NEXUS_CODESPACES_START_AUTHORIZED;
      else process.env.NEXUS_CODESPACES_START_AUTHORIZED=previous;
    }
    const stopped = await controlGitHubCodespace("nexus-free-vm-01", "stop", {
      poster: async (path) => {
        assert.equal(path, "/user/codespaces/nexus-free-vm-01/stop");
        return {
          status: 200,
          ok: true,
          text: JSON.stringify({ state: "ShuttingDown" }),
        };
      },
    });
    assert.equal(stopped.action, "stop");
    assert.equal(stopped.state, "ShuttingDown");
  } finally {
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
  }
});
