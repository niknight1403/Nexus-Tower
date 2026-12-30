import { floors } from "../../../packages/floor-engine/src/engine.ts";
import { signals } from "../../../packages/floor-engine/src/audit.ts";
import {
  MISSION_CLUSTERS,
  type FloorAnalysis,
  type ImportedProjectSnapshot,
  type ImportedRepoMetadata,
  type MissionClusterReport,
} from "../../../packages/shared-types/src/mission.ts";

const MAX_RESPONSE_BYTES = 2_000_000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_SAMPLE_PATHS = 2500;
const MAX_README_CHARS = 1600;
const MAX_FOCUS_NOTE = 400;
const MAX_KEY_FILE_BYTES = 24_000;

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,120}$/;

export interface ParsedGitHubTarget {
  owner: string;
  name: string;
  repo: string;
  branch?: string;
}

export class ProjectImportError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function isValidBranchName(raw: string): boolean {
  if (!raw || raw.length > 120) return false;
  if (!BRANCH_RE.test(raw)) return false;
  if (raw.startsWith("/") || raw.endsWith("/") || raw.endsWith(".lock")) return false;
  if (raw.includes("..") || raw.includes("//") || raw.includes("@{")) return false;
  return true;
}

/**
 * Strictly validates a GitHub repository input (`owner/repo` or
 * `https://github.com/owner/repo[/tree/branch]`). Rejects non-GitHub hosts,
 * private IPs, userinfo, queries, fragments, traversal and control characters.
 */
export function parseGitHubRepo(input: unknown, branchOverride?: unknown): ParsedGitHubTarget {
  if (typeof input !== "string") {
    throw new ProjectImportError("Bitte eine GitHub-URL oder owner/repo angeben.");
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 300 || /[\u0000-\u001f\u007f\\\s]/.test(trimmed)) {
    throw new ProjectImportError("Ungültige Repository-Eingabe.");
  }

  let owner = "";
  let name = "";
  let branchFromUrl: string | undefined;

  if (/^https:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new ProjectImportError("Ungültige GitHub-URL.");
    }
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname.toLowerCase() !== "github.com" ||
      parsed.port !== "" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      throw new ProjectImportError("Nur öffentliche https://github.com/owner/repo-Links sind erlaubt.");
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length < 2) {
      throw new ProjectImportError("Die URL muss Owner und Repository enthalten.");
    }
    owner = parts[0];
    name = parts[1].replace(/\.git$/i, "");
    if (parts.length > 2) {
      if (parts[2] !== "tree" || parts.length < 4) {
        throw new ProjectImportError("Nicht unterstützter GitHub-Pfad. Nutze owner/repo oder /tree/branch.");
      }
      branchFromUrl = decodeURIComponent(parts.slice(3).join("/"));
    }
  } else if (trimmed.includes("://") || trimmed.includes("@")) {
    throw new ProjectImportError("Nur https://github.com/owner/repo oder owner/repo ist erlaubt.");
  } else {
    const clean = trimmed.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
    const parts = clean.split("/");
    if (parts.length !== 2) {
      throw new ProjectImportError("Format: owner/repo oder https://github.com/owner/repo.");
    }
    [owner, name] = parts;
  }

  if (!OWNER_RE.test(owner) || !REPO_RE.test(name) || name === "." || name === ".." || name.includes("..")) {
    throw new ProjectImportError("Ungültiger GitHub-Owner oder Repository-Name.");
  }

  let branch: string | undefined;
  if (typeof branchOverride === "string" && branchOverride.trim() !== "") {
    branch = branchOverride.trim();
  } else if (branchFromUrl) {
    branch = branchFromUrl;
  }
  if (branch !== undefined && !isValidBranchName(branch)) {
    throw new ProjectImportError("Ungültiger Branch-Name.");
  }

  return {
    owner,
    name,
    repo: `${owner}/${name}`,
    branch,
  };
}

export function sanitizeFocusNote(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, MAX_FOCUS_NOTE);
}

export function githubHeaders(accept = "application/vnd.github+json"): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    "User-Agent": "NexusTower-OS/0.6.2",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function fetchGitHubBounded(
  path: string,
  options?: { accept?: string; maxBytes?: number; timeoutMs?: number },
): Promise<{ status: number; ok: boolean; text: string }> {
  if (!path.startsWith("/") || path.includes("://") || path.includes("..")) {
    throw new ProjectImportError("Interner API-Pfad ungültig.", 400);
  }
  const url = `https://api.github.com${path}`;
  const parsed = new URL(url);
  if (parsed.origin !== "https://api.github.com") {
    throw new ProjectImportError("Nicht erlaubtes Ziel.", 400);
  }

  const maxBytes = options?.maxBytes ?? MAX_RESPONSE_BYTES;
  const timeoutMs = options?.timeoutMs ?? FETCH_TIMEOUT_MS;
  const res = await fetch(url, {
    method: "GET",
    headers: githubHeaders(options?.accept),
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.body) {
    return { status: res.status, ok: res.ok, text: "" };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new ProjectImportError("GitHub-Antwort überschreitet Größenlimit.", 413);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    status: res.status,
    ok: res.ok,
    text: new TextDecoder("utf-8", { fatal: false }).decode(merged),
  };
}

function summarizePackageJson(text: string): string {
  try {
    const pkg = JSON.parse(text) as {
      name?: string;
      version?: string;
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    const scripts = Object.keys(pkg.scripts ?? {}).slice(0, 6).join(", ") || "keine";
    const deps = Object.keys(pkg.dependencies ?? {}).length;
    return `${pkg.name ?? "Projekt"} ${pkg.version ? "v" + pkg.version : ""} · ${deps} Abhängigkeiten · Scripts: ${scripts}`.trim();
  } catch {
    return "package.json gefunden (JSON nicht lesbar)";
  }
}

function summarizeRenderYaml(text: string): string {
  const plans = [...text.matchAll(/^\s*plan:\s*([^\s#]+)/gm)].map((m) => m[1]);
  const hasHealth = /healthCheckPath\s*:/i.test(text);
  return `Render-Blueprint · Pläne: ${plans.length ? [...new Set(plans)].join(", ") : "unbekannt"} · Healthcheck: ${hasHealth ? "ja" : "nein"}`;
}

function summarizeWorkflow(text: string): string {
  const nameMatch = text.match(/^\s*name:\s*(.+)$/m);
  const hasTests = /npm test|pytest|go test|cargo test|gradle test/i.test(text);
  return `Workflow${nameMatch ? " „" + nameMatch[1].trim().replace(/^["']|["']$/g, "").slice(0, 60) + "“" : ""} · Tests erkannt: ${hasTests ? "ja" : "nein"}`;
}

function buildFloorAnalysis(
  floorId: number,
  paths: string[],
  metadata: ImportedRepoMetadata,
  keyFiles: Array<{ path: string; summary: string }>,
  focusNote: string,
  workflowPaths: string[],
): FloorAnalysis {
  const floor = floors[floorId];
  const cluster = MISSION_CLUSTERS.find((c) => c.floorIds.includes(floorId))!;

  // Standing safety invariant: F46 release gate stays strictly locked.
  if (floorId === 46) {
    const securityHits = paths.filter((p) => /security|codeql|sast|audit/i.test(p)).slice(0, 4);
    const testHits = paths.filter((p) => /(^|\/)(tests?|__tests__|spec)(\/|$)|\.(test|spec)\./i.test(p)).slice(0, 4);
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: "LOCKED",
      summary: "Release-Gate bleibt im Code strikt gesperrt (manuelle Inhaber-Freigabe erforderlich).",
      findings: [
        "F46-Guard ist aktiv und wird durch einen Repo-Import nicht geöffnet.",
        `${testHits.length} Test-Pfade und ${securityHits.length} Security-Pfade im geladenen Baum erkannt.`,
      ],
      files: [...new Set([...workflowPaths.slice(0, 2), ...testHits.slice(0, 2), ...securityHits.slice(0, 2)])].slice(0, 6),
      nextSteps: [
        "Tests, Build und Sicherheitsprüfung vollständig prüfen.",
        "Veröffentlichung nur nach ausdrücklicher manueller Freigabe durch den Inhaber.",
      ],
      matchedCount: securityHits.length + testHits.length,
      checkedCount: paths.length,
    };
  }

  const re = signals[floorId];
  const matched = re ? paths.filter((p) => re.test(p)) : [];

  // Special real floor insights using actual repository structure.
  if (floorId === 0) {
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: "READY",
      summary: `${paths.length} Dateien auf ${metadata.defaultBranch} eingelesen (${metadata.language ?? "Sprache offen"}).`,
      findings: [
        metadata.description ? `Beschreibung: ${metadata.description}` : "Keine Repository-Beschreibung hinterlegt.",
        metadata.archived ? "Hinweis: Repository ist archiviert." : `Offene Issues: ${metadata.openIssues} · Lizenz: ${metadata.license ?? "nicht angegeben"}.`,
      ],
      files: keyFiles.map((k) => k.path).slice(0, 6),
      nextSteps: focusNote
        ? [`Aktive Fokus-Notiz auf alle 4 Missions-Cluster anwenden: „${focusNote}“`]
        : ["In Missionen den wichtigsten Cluster wählen und per Etagen-Zoom vertiefen."],
      matchedCount: paths.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 3) {
    const srcFiles = paths.filter((p) => /\.(ts|tsx|js|jsx|py|go|rs|java|kt)$/i.test(p) && !/tests?\//i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: srcFiles.length ? "READY" : "OPEN",
      summary: `${srcFiles.length} Quellcodedateien bereit für gezielte Weiterentwicklung.`,
      findings: [
        keyFiles.find((k) => k.path === "package.json")?.summary ?? `${srcFiles.length} Programmdateien im Dateibaum gefunden.`,
        ...(focusNote ? [`Fokus-Auftrag: ${focusNote}`] : []),
      ],
      files: srcFiles.slice(0, 6),
      nextSteps: [
        "Feature-Auftrag im Studio auf einen konkreten Dateipfad eingrenzen.",
        "Änderung erst nach Test- & Build-Prüfung auf F09 übernehmen.",
      ],
      matchedCount: srcFiles.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 9) {
    const testFiles = paths.filter((p) => /(^|\/)(tests?|__tests__|spec)(\/|$)|\.(test|spec)\./i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: testFiles.length ? "READY" : "FINDING",
      summary: testFiles.length
        ? `${testFiles.length} Testdateien erkannt. Ausführergebnisse über den Cloud-Tab prüfen.`
        : "Keine Testdateien im Dateibaum erkannt.",
      findings: [
        workflowPaths.length
          ? `${workflowPaths.length} GitHub-Actions-Workflow(s) im Repo vorhanden.`
          : "Kein CI-Workflow unter .github/workflows gefunden.",
        testFiles.length
          ? "Dateinamen bestätigen noch keine bestandenen Läufe — echten CI-Status im Tab Cloud ansehen."
          : "Kritische Pfade sollten durch automatisierte Tests abgesichert werden.",
      ],
      files: testFiles.slice(0, 6),
      nextSteps: testFiles.length
        ? ["Letzte Workflow-Läufe im Tab Cloud kontrollieren.", "Neue Änderungen stets mit Regressionstest ergänzen."]
        : ["Minimalen Test-Workflow für Kernfunktionen ergänzen."],
      matchedCount: testFiles.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 10) {
    const ciOrLogs = paths.filter((p) => /error|debug|log|fix|retry|workflows\//i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: ciOrLogs.length ? "READY" : "OPEN",
      summary: `${ciOrLogs.length} Dateien für Fehlerdiagnose, Logs oder CI-Abläufe gefunden.`,
      findings: [
        metadata.openIssues > 0
          ? `${metadata.openIssues} offene Issues laut GitHub-API vorhanden.`
          : "Keine offenen GitHub-Issues gemeldet.",
      ],
      files: ciOrLogs.slice(0, 6),
      nextSteps: ["Fehlgeschlagene CI-Läufe im Cloud-Tab prüfen und Ursache isolieren."],
      matchedCount: ciOrLogs.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 5) {
    const agentFiles = paths.filter((p) => /agent|swarm|mesh|router|workflow|llm|prompt/i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: agentFiles.length ? "READY" : "FINDING",
      summary: agentFiles.length
        ? `${agentFiles.length} Dateien für Agenten-Orchestrierung oder Workflows erkannt.`
        : "Noch keine expliziten Agenten- oder Workflow-Module erkannt.",
      findings: [
        workflowPaths.length ? `CI-Automatisierung über ${workflowPaths.length} Workflow(s).` : "Noch keine GitHub-Actions-Automatisierung.",
        ...(focusNote ? [`Aktive Ausrichtung: ${focusNote}`] : []),
      ],
      files: agentFiles.slice(0, 6),
      nextSteps: [
        "Wiederkehrende Prüf- oder Bauaufgaben in isolierte Workflows bündeln.",
        "Stärkere Agenten-Rollen erst über kleine, testbare Teilaufgaben ausbauen.",
      ],
      matchedCount: agentFiles.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 4 || floorId === 1 || floorId === 50) {
    const docOrUi = paths.filter((p) => /readme|docs\/|landing|index\.html|\.tsx$/i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: docOrUi.length ? "READY" : "OPEN",
      summary: floorId === 50
        ? `Apex bündelt alle 4 Missions-Cluster für ${metadata.htmlUrl.replace("https://github.com/", "")}.`
        : `${docOrUi.length} Einstiegs-, UI- oder Doku-Dateien als Innovationsbasis erkannt.`,
      findings: [
        metadata.license ? `Lizenz erkannt: ${metadata.license}` : "Noch keine Lizenzdatei erkannt.",
        `${paths.length} Dateien bilden die reale Wissensbasis für neue Produktideen.`,
      ],
      files: docOrUi.slice(0, 6),
      nextSteps: [
        floorId === 50
          ? "Nächsten Fokus-Schritt über das Studio oder GitHub Codespaces starten."
          : "Auf Basis von README & UI den nächsten messbaren Nutzerschritt entwerfen.",
      ],
      matchedCount: docOrUi.length,
      checkedCount: paths.length,
    };
  }

  const hasMatch = matched.length > 0;
  return {
    floorId,
    code: floor.code,
    name: floor.name,
    clusterId: cluster.id,
    status: re ? (hasMatch ? "READY" : "FINDING") : "OPEN",
    summary: re
      ? hasMatch
        ? `${matched.length} passende Dateien in ${paths.length} geprüften Pfaden erkannt.`
        : `Keine direkt passenden Dateinamen in ${paths.length} Pfaden gefunden.`
      : `Konzept-Etage bereit für ${cluster.title.toLowerCase()} (manuelle Einordnung im Studio).`,
    findings: re
      ? [
          hasMatch
            ? `Reale Treffer: ${matched.slice(0, 3).join(", ")}.`
            : `Noch kein offensichtliches Modul für „${floor.name}“ erkannt.`,
          "Hinweis: Namensabgleich über den Dateibaum — keine automatische Funktionsabnahme.",
        ]
      : ["Für diese strategische Etage gibt es keinen automatischen Datei-Detektor."],
    files: matched.slice(0, 6),
    nextSteps: hasMatch
      ? [`Relevante Dateien (${matched[0]}) im Etagen-Zoom oder Studio weiter prüfen.`]
      : [`Prüfen, ob „${floor.name}“ für dieses Projekt sinnvoll ist oder bewusst offen bleibt.`],
    matchedCount: matched.length,
    checkedCount: paths.length,
  };
}

/**
 * Distributes a verified GitHub tree across all 4 mission clusters and all 51
 * real floor definitions without fabricating execution results.
 */
export function distributeProjectToTower(params: {
  owner: string;
  name: string;
  branch: string;
  commitSha: string;
  treeSha: string;
  metadata: ImportedRepoMetadata;
  paths: string[];
  treeTruncated: boolean;
  readmeExcerpt: string;
  keyFiles: Array<{ path: string; summary: string }>;
  focusNote: string;
  source: "github-api" | "offline-browser";
}): ImportedProjectSnapshot {
  const workflowPaths = params.paths.filter((p) => /^\.github\/workflows\/.+\.ya?ml$/i.test(p));
  const floorAnalyses: Record<number, FloorAnalysis> = {};

  for (const fl of floors) {
    floorAnalyses[fl.floorId] = buildFloorAnalysis(
      fl.floorId,
      params.paths,
      params.metadata,
      params.keyFiles,
      params.focusNote,
      workflowPaths,
    );
  }

  const clusters: MissionClusterReport[] = MISSION_CLUSTERS.map((spec) => {
    const items = spec.floorIds.map((fid) => floorAnalyses[fid]);
    const readyCount = items.filter((i) => i.status === "READY").length;
    const findingCount = items.filter((i) => i.status === "FINDING").length;
    const lockedCount = items.filter((i) => i.status === "LOCKED").length;
    const uniqueFiles = [...new Set(items.flatMap((i) => i.files))].slice(0, 6);
    const rep = floorAnalyses[spec.representativeFloorId];
    const highlights = [
      rep.summary,
      `${readyCount} bereit · ${findingCount} Lücken${lockedCount ? ` · ${lockedCount} gesperrt` : ""}`,
    ];
    if (params.focusNote && spec.id === "develop") {
      highlights.unshift(`Fokus: ${params.focusNote}`);
    }
    const nextSteps = [...new Set(items.flatMap((i) => i.nextSteps))].slice(0, 3);
    return {
      id: spec.id,
      title: spec.title,
      subtitle: spec.subtitle,
      accent: spec.accent,
      representativeFloorId: spec.representativeFloorId,
      floorCount: spec.floorIds.length,
      readyCount,
      findingCount,
      lockedCount,
      highlights,
      keyFiles: uniqueFiles,
      nextSteps,
      floorIds: [...spec.floorIds],
    };
  });

  return {
    repo: `${params.owner}/${params.name}`,
    owner: params.owner,
    name: params.name,
    branch: params.branch,
    commitSha: params.commitSha,
    treeSha: params.treeSha,
    importedAt: new Date().toISOString(),
    focusNote: params.focusNote,
    metadata: params.metadata,
    filesCount: params.paths.length,
    treeTruncated: params.treeTruncated,
    samplePaths: params.paths.slice(0, 80),
    readmeExcerpt: params.readmeExcerpt,
    keyFiles: params.keyFiles,
    clusters,
    floors: floorAnalyses,
    source: params.source,
  };
}

/**
 * Fetches real repository metadata, commit, file tree, README and key manifests
 * from api.github.com and distributes them across the 4 tower mission clusters.
 */
export async function importGitHubProject(
  repoInput: unknown,
  options?: { branch?: unknown; focusNote?: unknown },
): Promise<ImportedProjectSnapshot> {
  const target = parseGitHubRepo(repoInput, options?.branch);
  const focusNote = sanitizeFocusNote(options?.focusNote);

  const repoRes = await fetchGitHubBounded(`/repos/${target.owner}/${target.name}`);
  if (repoRes.status === 404) {
    throw new ProjectImportError(`Repository ${target.repo} wurde auf GitHub nicht gefunden (oder ist privat ohne GITHUB_TOKEN).`, 404);
  }
  if (repoRes.status === 403 || repoRes.status === 429) {
    throw new ProjectImportError("GitHub-API-Ratenlimit erreicht. Später erneut versuchen oder GITHUB_TOKEN setzen.", 429);
  }
  if (!repoRes.ok) {
    throw new ProjectImportError(`GitHub-API-Fehler (${repoRes.status}) beim Laden von ${target.repo}.`, 502);
  }

  const repoJson = JSON.parse(repoRes.text) as {
    description?: string | null;
    language?: string | null;
    default_branch?: string;
    archived?: boolean;
    stargazers_count?: number;
    open_issues_count?: number;
    license?: { spdx_id?: string; name?: string } | null;
    html_url?: string;
    private?: boolean;
  };

  const defaultBranch = repoJson.default_branch || "main";
  const branch = target.branch || defaultBranch;

  const commitRes = await fetchGitHubBounded(
    `/repos/${target.owner}/${target.name}/commits/${encodeURIComponent(branch)}`,
  );
  if (commitRes.status === 404) {
    throw new ProjectImportError(`Branch „${branch}“ existiert in ${target.repo} nicht.`, 404);
  }
  if (!commitRes.ok) {
    throw new ProjectImportError(`Commit-Abfrage fehlgeschlagen (${commitRes.status}).`, 502);
  }
  const commitJson = JSON.parse(commitRes.text) as {
    sha: string;
    commit?: { tree?: { sha?: string } };
  };
  const commitSha = commitJson.sha;
  const treeSha = commitJson.commit?.tree?.sha ?? commitSha;

  const treeRes = await fetchGitHubBounded(
    `/repos/${target.owner}/${target.name}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
  );
  if (!treeRes.ok) {
    throw new ProjectImportError(`Dateibaum konnte nicht geladen werden (${treeRes.status}).`, 502);
  }
  const treeJson = JSON.parse(treeRes.text) as {
    truncated?: boolean;
    tree?: Array<{ path?: string; type?: string }>;
  };
  const paths = (treeJson.tree ?? [])
    .filter((entry) => entry.type === "blob" && typeof entry.path === "string")
    .map((entry) => entry.path as string)
    .slice(0, MAX_SAMPLE_PATHS);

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

  // Optional README + key manifests (non-fatal if missing).
  let readmeExcerpt = "";
  try {
    const readmeRes = await fetchGitHubBounded(
      `/repos/${target.owner}/${target.name}/readme?ref=${encodeURIComponent(branch)}`,
      { accept: "application/vnd.github.raw+json", maxBytes: 120_000, timeoutMs: 6_000 },
    );
    if (readmeRes.ok) {
      readmeExcerpt = readmeRes.text.trim().slice(0, MAX_README_CHARS);
    }
  } catch {
    readmeExcerpt = "";
  }

  const keyFileCandidates = [
    "package.json",
    "render.yaml",
    ...paths.filter((p) => /^\.github\/workflows\/.+\.ya?ml$/i.test(p)).slice(0, 2),
  ].filter((p, idx, arr) => paths.includes(p) && arr.indexOf(p) === idx);

  const keyFiles: Array<{ path: string; summary: string }> = [];
  for (const filePath of keyFileCandidates.slice(0, 4)) {
    try {
      const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
      const fileRes = await fetchGitHubBounded(
        `/repos/${target.owner}/${target.name}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
        { accept: "application/vnd.github.raw+json", maxBytes: MAX_KEY_FILE_BYTES, timeoutMs: 6_000 },
      );
      if (!fileRes.ok) continue;
      if (filePath === "package.json") {
        keyFiles.push({ path: filePath, summary: summarizePackageJson(fileRes.text) });
      } else if (filePath === "render.yaml") {
        keyFiles.push({ path: filePath, summary: summarizeRenderYaml(fileRes.text) });
      } else {
        keyFiles.push({ path: filePath, summary: summarizeWorkflow(fileRes.text) });
      }
    } catch {
      // Non-fatal: keep tree-level analysis intact.
    }
  }

  return distributeProjectToTower({
    owner: target.owner,
    name: target.name,
    branch,
    commitSha,
    treeSha,
    metadata,
    paths,
    treeTruncated: treeJson.truncated === true || (treeJson.tree?.length ?? 0) > MAX_SAMPLE_PATHS,
    readmeExcerpt,
    keyFiles,
    focusNote,
    source: "github-api",
  });
}
