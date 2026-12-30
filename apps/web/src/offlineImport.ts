import { floors } from "../../../packages/floor-engine/src/engine.ts";
import { signals } from "../../../packages/floor-engine/src/audit.ts";
import {
  MISSION_CLUSTERS,
  type CloudAnalysisReport,
  type CloudComputerStatus,
  type CloudWorkflowRun,
  type FloorAnalysis,
  type ImportedProjectSnapshot,
  type ImportedRepoMetadata,
  type MissionClusterReport,
  type RepoListResponse,
  type SelectableRepo,
} from "../../../packages/shared-types/src/mission.ts";

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,120}$/;

function isValidBranch(raw: string): boolean {
  return (
    Boolean(raw) &&
    raw.length <= 120 &&
    BRANCH_RE.test(raw) &&
    !raw.startsWith("/") &&
    !raw.endsWith("/") &&
    !raw.endsWith(".lock") &&
    !raw.includes("..") &&
    !raw.includes("//") &&
    !raw.includes("@{")
  );
}

export function parseClientRepo(input: string, branchOverride?: string): {
  owner: string;
  name: string;
  repo: string;
  branch?: string;
} {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 300 || /[\u0000-\u001f\u007f\\\s]/.test(trimmed)) {
    throw new Error("Bitte eine gültige GitHub-URL oder owner/repo eingeben.");
  }
  let owner = "";
  let name = "";
  let branchFromUrl: string | undefined;

  if (/^https:\/\//i.test(trimmed)) {
    const u = new URL(trimmed);
    if (
      u.protocol !== "https:" ||
      u.hostname.toLowerCase() !== "github.com" ||
      u.port !== "" ||
      u.username !== "" ||
      u.password !== "" ||
      u.search !== "" ||
      u.hash !== ""
    ) {
      throw new Error("Nur https://github.com/owner/repo wird unterstützt.");
    }
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) throw new Error("Owner und Repository fehlen.");
    owner = parts[0];
    name = parts[1].replace(/\.git$/i, "");
    if (parts.length > 2) {
      if (parts[2] !== "tree" || parts.length < 4) {
        throw new Error("Nutze owner/repo oder https://github.com/owner/repo/tree/branch.");
      }
      branchFromUrl = decodeURIComponent(parts.slice(3).join("/"));
    }
  } else if (trimmed.includes("://") || trimmed.includes("@")) {
    throw new Error("Nur https://github.com/owner/repo oder owner/repo ist erlaubt.");
  } else {
    const parts = trimmed.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "").split("/");
    if (parts.length !== 2) throw new Error("Format: owner/repo oder GitHub-URL.");
    [owner, name] = parts;
  }

  if (!OWNER_RE.test(owner) || !REPO_RE.test(name) || name === "." || name === ".." || name.includes("..")) {
    throw new Error("Ungültiger GitHub-Name.");
  }

  const branch = branchOverride?.trim() || branchFromUrl;
  if (branch !== undefined && !isValidBranch(branch)) {
    throw new Error("Ungültiger Branch-Name.");
  }
  return { owner, name, repo: `${owner}/${name}`, branch };
}

export async function listGitHubRepositoriesOffline(ownerInput = "niknight1403"): Promise<RepoListResponse> {
  const owner = ownerInput.trim() || "niknight1403";
  if (!OWNER_RE.test(owner)) {
    throw new Error("Ungültiger GitHub-Owner.");
  }
  const res = await fetch(
    `https://api.github.com/users/${encodeURIComponent(owner)}/repos?per_page=100&sort=updated`,
    {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!res.ok) {
    if (res.status === 404) throw new Error(`GitHub-Konto „${owner}“ nicht gefunden.`);
    if (res.status === 403 || res.status === 429) {
      throw new Error("GitHub-API-Ratenlimit erreicht. Du kannst das Repo unten direkt eingeben.");
    }
    throw new Error(`Repository-Liste nicht erreichbar (HTTP ${res.status}).`);
  }
  const raw = (await res.json()) as Array<{
    full_name?: string;
    name?: string;
    description?: string | null;
    language?: string | null;
    private?: boolean;
    default_branch?: string | null;
    updated_at?: string | null;
    archived?: boolean;
    fork?: boolean;
  }>;
  const repos: SelectableRepo[] = (Array.isArray(raw) ? raw : [])
    .filter((r) => typeof r.full_name === "string" && typeof r.name === "string")
    .map((r) => ({
      fullName: r.full_name as string,
      name: r.name as string,
      description: r.description ?? null,
      language: r.language ?? null,
      visibility: r.private ? "private" : "public",
      defaultBranch: r.default_branch ?? null,
      updatedAt: r.updated_at ?? null,
      archived: r.archived === true,
      fork: r.fork === true,
    }));
  return {
    owner,
    repos,
    source: "offline-browser",
    tokenConfigured: false,
    cached: false,
    fetchedAt: new Date().toISOString(),
  };
}

export async function importGitHubProjectOffline(
  repoInput: string,
  branchOverride?: string,
  focusNoteRaw?: string,
): Promise<ImportedProjectSnapshot> {
  const target = parseClientRepo(repoInput, branchOverride);
  const focusNote = (focusNoteRaw ?? "").trim().slice(0, 400);
  const gh = async (path: string, accept = "application/vnd.github+json") => {
    const res = await fetch(`https://api.github.com${path}`, {
      headers: { Accept: accept },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      if (res.status === 404) throw new Error(`Repository ${target.repo} nicht gefunden.`);
      if (res.status === 403 || res.status === 429) throw new Error("GitHub-API-Ratenlimit erreicht.");
      throw new Error(`GitHub-API-Fehler (${res.status}).`);
    }
    return res;
  };

  const repoJson = (await (await gh(`/repos/${target.owner}/${target.name}`)).json()) as {
    description?: string | null;
    language?: string | null;
    default_branch?: string;
    archived?: boolean;
    stargazers_count?: number;
    open_issues_count?: number;
    license?: { spdx_id?: string; name?: string } | null;
    private?: boolean;
  };
  const branch = target.branch || repoJson.default_branch || "main";
  const commitJson = (await (
    await gh(`/repos/${target.owner}/${target.name}/commits/${encodeURIComponent(branch)}`)
  ).json()) as { sha: string; commit?: { tree?: { sha?: string } } };
  const treeSha = commitJson.commit?.tree?.sha ?? commitJson.sha;
  const treeJson = (await (
    await gh(`/repos/${target.owner}/${target.name}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`)
  ).json()) as { truncated?: boolean; tree?: Array<{ type?: string; path?: string }> };

  const paths = (treeJson.tree ?? [])
    .filter((e) => e.type === "blob" && typeof e.path === "string")
    .map((e) => e.path as string)
    .slice(0, 2500);

  let readmeExcerpt = "";
  try {
    const readmeRes = await gh(
      `/repos/${target.owner}/${target.name}/readme?ref=${encodeURIComponent(branch)}`,
      "application/vnd.github.raw+json",
    );
    readmeExcerpt = (await readmeRes.text()).trim().slice(0, 1600);
  } catch {
    readmeExcerpt = "";
  }

  const metadata: ImportedRepoMetadata = {
    description: repoJson.description ?? null,
    language: repoJson.language ?? null,
    defaultBranch: branch,
    archived: repoJson.archived === true,
    stars: Number(repoJson.stargazers_count ?? 0),
    openIssues: Number(repoJson.open_issues_count ?? 0),
    license: repoJson.license?.spdx_id ?? repoJson.license?.name ?? null,
    htmlUrl: `https://github.com/${target.owner}/${target.name}`,
    isPrivate: repoJson.private === true,
  };

  const workflowPaths = paths.filter((p) => /^\.github\/workflows\/.+\.ya?ml$/i.test(p));
  const floorMap: Record<number, FloorAnalysis> = {};

  for (const fl of floors) {
    const cluster = MISSION_CLUSTERS.find((c) => c.floorIds.includes(fl.floorId))!;
    if (fl.floorId === 46) {
      floorMap[46] = {
        floorId: 46,
        code: fl.code,
        name: fl.name,
        clusterId: cluster.id,
        status: "LOCKED",
        summary: "Release-Gate bleibt im Code strikt gesperrt (manuelle Inhaber-Freigabe erforderlich).",
        findings: ["F46-Guard ist aktiv und wird durch einen Repo-Import nicht geöffnet."],
        files: workflowPaths.slice(0, 4),
        nextSteps: ["Veröffentlichung nur nach ausdrücklicher manueller Freigabe."],
        matchedCount: workflowPaths.length,
        checkedCount: paths.length,
      };
      continue;
    }
    const re = signals[fl.floorId];
    const matched = re ? paths.filter((p) => re.test(p)) : [];
    const status = fl.floorId === 0 || fl.floorId === 3 || fl.floorId === 5 || fl.floorId === 50
      ? "READY"
      : re
        ? matched.length ? "READY" : "FINDING"
        : "OPEN";
    floorMap[fl.floorId] = {
      floorId: fl.floorId,
      code: fl.code,
      name: fl.name,
      clusterId: cluster.id,
      status,
      summary:
        fl.floorId === 0
          ? `${paths.length} Dateien auf ${branch} lokal eingelesen.`
          : re
            ? matched.length
              ? `${matched.length} passende Dateien in ${paths.length} Pfaden.`
              : `Keine direkt passenden Dateinamen in ${paths.length} Pfaden.`
            : `Konzept-Etage bereit für ${cluster.title.toLowerCase()}.`,
      findings: [
        ...(focusNote && fl.floorId === 3 ? [`Fokus: ${focusNote}`] : []),
        matched.length ? `Treffer: ${matched.slice(0, 3).join(", ")}` : "Namensabgleich über Dateibaum.",
      ],
      files: matched.slice(0, 6),
      nextSteps: [
        matched.length
          ? `${matched[0]} im Studio oder in Codespaces weiter prüfen.`
          : `Nächsten Schritt für ${fl.name} im Studio planen.`,
      ],
      matchedCount: matched.length,
      checkedCount: paths.length,
    };
  }

  const clusters: MissionClusterReport[] = MISSION_CLUSTERS.map((spec) => {
    const items = spec.floorIds.map((fid) => floorMap[fid]);
    return {
      id: spec.id,
      title: spec.title,
      subtitle: spec.subtitle,
      accent: spec.accent,
      representativeFloorId: spec.representativeFloorId,
      floorCount: spec.floorIds.length,
      readyCount: items.filter((i) => i.status === "READY").length,
      findingCount: items.filter((i) => i.status === "FINDING").length,
      lockedCount: items.filter((i) => i.status === "LOCKED").length,
      highlights: [
        ...(focusNote && spec.id === "develop" ? [`Fokus: ${focusNote}`] : []),
        floorMap[spec.representativeFloorId].summary,
      ],
      keyFiles: [...new Set(items.flatMap((i) => i.files))].slice(0, 6),
      nextSteps: [...new Set(items.flatMap((i) => i.nextSteps))].slice(0, 3),
      floorIds: [...spec.floorIds],
    };
  });

  return {
    repo: target.repo,
    owner: target.owner,
    name: target.name,
    branch,
    commitSha: commitJson.sha,
    treeSha,
    importedAt: new Date().toISOString(),
    focusNote,
    metadata,
    filesCount: paths.length,
    treeTruncated: treeJson.truncated === true,
    samplePaths: paths.slice(0, 80),
    readmeExcerpt,
    keyFiles: workflowPaths.slice(0, 3).map((p) => ({ path: p, summary: "GitHub-Actions-Workflow" })),
    clusters,
    floors: floorMap,
    source: "offline-browser",
  };
}

export async function loadOfflineCloudStatus(
  project: ImportedProjectSnapshot | null,
  lastReport: CloudAnalysisReport | null,
): Promise<CloudComputerStatus> {
  const repo = project?.repo ?? null;
  const branch = project?.branch ?? null;
  let runs: CloudWorkflowRun[] = [];
  let actionsStatus: CloudComputerStatus["actions"]["status"] = "needs-repo";
  let note = "Lade zuerst ein Repo über den +-Button am Turm.";

  if (repo) {
    try {
      const target = parseClientRepo(repo, branch ?? undefined);
      const q = target.branch ? `&branch=${encodeURIComponent(target.branch)}` : "";
      const res = await fetch(
        `https://api.github.com/repos/${target.owner}/${target.name}/actions/runs?per_page=6${q}`,
        { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(8_000) },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          workflow_runs?: Array<{
            id: number;
            name?: string;
            status?: string;
            conclusion?: string | null;
            head_branch?: string;
            head_sha?: string;
            html_url?: string;
            event?: string;
            created_at?: string;
          }>;
        };
        runs = (json.workflow_runs ?? []).slice(0, 6).map((r) => ({
          id: r.id,
          name: r.name ?? "Workflow",
          status: r.status ?? "unknown",
          conclusion: r.conclusion ?? null,
          branch: r.head_branch ?? "",
          sha: (r.head_sha ?? "").slice(0, 8),
          htmlUrl: r.html_url ?? `https://github.com/${repo}/actions`,
          event: r.event ?? "push",
          createdAt: r.created_at ?? "",
        }));
        actionsStatus = runs.length ? "live" : "empty";
        note = runs.length ? "Direkt von der GitHub-API geladen." : "Keine aktuellen Läufe gefunden.";
      } else {
        actionsStatus = "unavailable";
        note = `GitHub-Actions-API meldet HTTP ${res.status}.`;
      }
    } catch {
      actionsStatus = "unavailable";
      note = "GitHub-Actions-API nicht erreichbar.";
    }
  }

  return {
    repo,
    branch,
    checkedAt: new Date().toISOString(),
    codespaces: {
      status: repo ? "live" : "needs-repo",
      connected: false,
      tokenConfigured: false,
      launchUrl: repo ? `https://codespaces.new/${repo}${branch ? `?ref=${encodeURIComponent(branch)}` : ""}` : null,
      quotaSummary: "120 Core-Std./Monat (= 60 Std. auf 2-Core-VM) · 15 GB Storage frei · keine Kreditkarte",
      items: [],
      note: "Direktlink funktioniert sofort im Browser. Für Fernsteuerung (Start/Stop/Neu anlegen) auf dem Server GITHUB_TOKEN setzen.",
    },
    actions: {
      status: actionsStatus,
      tokenConfigured: false,
      runsUrl: repo ? `https://github.com/${repo}/actions` : null,
      runs,
      note,
    },
    analysisWorker: {
      status: "live",
      mode: "read-only",
      lastReport,
      note: "Im Offline-Modus nur sichere Read-Only-Prüfungen über GitHub.",
    },
    sandboxAdapter: {
      status: "optional_unconfigured",
      provider: null,
      label: "Optional · nicht konfiguriert",
      supportedProviders: ["e2b", "freestyle", "daytona"],
      note: "Nur über Server-Umgebungsvariablen aktivierbar.",
    },
  };
}
