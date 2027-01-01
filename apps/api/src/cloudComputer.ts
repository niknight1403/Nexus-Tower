import type {
  CloudAnalysisReport,
  CloudCheckItem,
  CloudCodespaceItem,
  CloudComputerStatus,
  CloudWorkflowRun,
  ImportedProjectSnapshot,
} from "../../../packages/shared-types/src/mission.ts";
import {
  fetchAllowedUrlBytes,
  fetchGitHubBounded,
  githubHeaders,
  isValidBranchName,
  parseGitHubRepo,
  ProjectImportError,
} from "./projectImport.ts";

const SUPPORTED_SANDBOX_PROVIDERS = ["e2b", "freestyle", "daytona"] as const;
const CODESPACE_NAME_RE = /^[a-z0-9-]{3,100}$/;
const DEFAULT_CODESPACE_MACHINE = "basicLinux32gb";

export function validateCodespaceName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ProjectImportError("Ungültiger Codespace-Name.", 400);
  }
  const trimmed = raw.trim();
  if (!CODESPACE_NAME_RE.test(trimmed)) {
    throw new ProjectImportError("Ungültiger Codespace-Name (nur Kleinbuchstaben, Ziffern und Bindestrich).", 400);
  }
  return trimmed;
}

export function mapGitHubCodespaces(raw: unknown): CloudCodespaceItem[] {
  const container = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? (raw as { codespaces?: unknown }).codespaces
      : [];
  const list = Array.isArray(container) ? container : [];
  const items: CloudCodespaceItem[] = [];

  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const cs = entry as {
      name?: unknown;
      display_name?: unknown;
      repository?: { full_name?: unknown } | null;
      state?: unknown;
      machine?: { display_name?: unknown; name?: unknown } | null;
      web_url?: unknown;
      created_at?: unknown;
    };
    if (typeof cs.name !== "string" || !CODESPACE_NAME_RE.test(cs.name)) continue;
    const webUrl =
      typeof cs.web_url === "string" && cs.web_url.startsWith("https://")
        ? cs.web_url
        : null;
    const machineLabel =
      typeof cs.machine?.display_name === "string" && cs.machine.display_name.trim()
        ? cs.machine.display_name.trim()
        : typeof cs.machine?.name === "string" && cs.machine.name.trim()
          ? cs.machine.name.trim()
          : null;
    items.push({
      name: cs.name,
      displayName: typeof cs.display_name === "string" && cs.display_name.trim() ? cs.display_name.trim() : cs.name,
      repository:
        typeof cs.repository?.full_name === "string" && cs.repository.full_name.trim()
          ? cs.repository.full_name.trim()
          : null,
      state: typeof cs.state === "string" && cs.state.trim() ? cs.state.trim() : "Unknown",
      machine: machineLabel,
      webUrl,
      createdAt: typeof cs.created_at === "string" ? cs.created_at : null,
    });
    if (items.length >= 10) break;
  }
  return items;
}

function requireStartAuthorization() {
  if(process.env.NEXUS_CODESPACES_START_AUTHORIZED !== "1")
    throw new ProjectImportError("CODESPACES_START_BLOCKED: Kontingent und Kostenlimit zuerst prüfen.",403);
}
function requireCodespacesToken(): string {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    throw new ProjectImportError(
      "GITHUB_TOKEN_REQUIRED: Setze GITHUB_TOKEN auf dem Server (Rechte: Codespaces Read & write, Metadata Read), um Codespaces direkt zu starten oder zu stoppen.",
      412,
    );
  }
  return token;
}

export async function listGitHubCodespaces(options?: {
  fetcher?: typeof fetchGitHubBounded;
}): Promise<{
  connected: boolean;
  tokenConfigured: boolean;
  items: CloudCodespaceItem[];
  note: string;
}> {
  const tokenConfigured = Boolean(process.env.GITHUB_TOKEN?.trim());
  if (!tokenConfigured) {
    return {
      connected: false,
      tokenConfigured: false,
      items: [],
      note: "Direktlink funktioniert sofort im Browser. Für Fernsteuerung (Start/Stop/Neu anlegen) auf Render GITHUB_TOKEN mit minimalen Rechten setzen: Codespaces (Read & write), Metadata (Read), optional Contents & Actions (Read).",
    };
  }
  const fetcher = options?.fetcher ?? fetchGitHubBounded;
  try {
    const res = await fetcher("/user/codespaces?per_page=10", {
      maxBytes: 400_000,
      timeoutMs: 8_000,
    });
    if (!res.ok) {
      return {
        connected: false,
        tokenConfigured: true,
        items: [],
        note:
          res.status === 401 || res.status === 403
            ? `Codespaces-API lehnte das Token ab (HTTP ${res.status}). Prüfe Berechtigung „Codespaces: Read and write“.`
            : `Codespaces-API nicht erreichbar (HTTP ${res.status}).`,
      };
    }
    const items = mapGitHubCodespaces(JSON.parse(res.text));
    return {
      connected: true,
      tokenConfigured: true,
      items,
      note: items.length
        ? `${items.length} Codespace(s) direkt aus deinem GitHub-Konto geladen.`
        : "Verbunden · aktuell keine aktiven Codespaces vorhanden.",
    };
  } catch {
    return {
      connected: false,
      tokenConfigured: true,
      items: [],
      note: "Codespaces-API war im Zeitlimit nicht erreichbar.",
    };
  }
}

async function postGitHubApi(
  path: string,
  body?: Record<string, unknown>,
): Promise<{ status: number; ok: boolean; text: string }> {
  if (!path.startsWith("/") || path.includes("://") || path.includes("..")) {
    throw new ProjectImportError("Interner API-Pfad ungültig.", 400);
  }
  const res = await fetch(`https://api.github.com${path}`, {
    method: "POST",
    headers: {
      ...githubHeaders(),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  const text = (await res.text()).slice(0, 200_000);
  return { status: res.status, ok: res.ok, text };
}

export async function createGitHubCodespace(
  repoInput: unknown,
  branchInput?: unknown,
  options?: { poster?: typeof postGitHubApi },
): Promise<CloudCodespaceItem> {
  requireCodespacesToken();
  requireStartAuthorization();
  const target = parseGitHubRepo(repoInput, branchInput);
  const payload: Record<string, unknown> = {
    machine: DEFAULT_CODESPACE_MACHINE,
  };
  if (target.branch) payload.ref = target.branch;

  const poster = options?.poster ?? postGitHubApi;
  const res = await poster(`/repos/${target.owner}/${target.name}/codespaces`, payload);
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new ProjectImportError(
        "GitHub lehnte das Anlegen des Codespaces ab (Prüfe Token-Recht „Codespaces: Read and write“).",
        403,
      );
    }
    if (res.status === 404) {
      throw new ProjectImportError(`Repository ${target.repo} wurde nicht gefunden.`, 404);
    }
    throw new ProjectImportError(`Codespace konnte nicht erstellt werden (HTTP ${res.status}).`, 502);
  }
  const mapped = mapGitHubCodespaces([JSON.parse(res.text)]);
  if (!mapped.length) {
    throw new ProjectImportError("GitHub lieferte keine gültigen Codespace-Daten zurück.", 502);
  }
  return mapped[0];
}

export async function controlGitHubCodespace(
  nameInput: unknown,
  action: "start" | "stop",
  options?: { poster?: typeof postGitHubApi },
): Promise<{ name: string; action: "start" | "stop"; state: string; webUrl: string | null }> {
  requireCodespacesToken();
  if(action !== "stop") requireStartAuthorization();
  const name = validateCodespaceName(nameInput);
  const poster = options?.poster ?? postGitHubApi;
  const res = await poster(`/user/codespaces/${encodeURIComponent(name)}/${action}`);
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new ProjectImportError("GitHub lehnte die Codespace-Steuerung ab (Token-Rechte prüfen).", 403);
    }
    if (res.status === 404) {
      throw new ProjectImportError(`Codespace „${name}“ wurde nicht gefunden.`, 404);
    }
    throw new ProjectImportError(`Codespace-${action === "start" ? "Start" : "Stop"} fehlgeschlagen (HTTP ${res.status}).`, 502);
  }
  let state = action === "start" ? "Starting" : "ShuttingDown";
  let webUrl: string | null = null;
  try {
    const parsed = JSON.parse(res.text) as { state?: unknown; web_url?: unknown };
    if (typeof parsed.state === "string" && parsed.state.trim()) state = parsed.state.trim();
    if (typeof parsed.web_url === "string" && parsed.web_url.startsWith("https://")) webUrl = parsed.web_url;
  } catch {
    // Keep default optimistic transition state.
  }
  return { name, action, state, webUrl };
}

interface EmbeddedWorkflowRun {
  id?: string | number;
  name?: string;
  workflowName?: string;
  runUrl?: string;
  state?: { status?: string; conclusion?: string | null };
  createdAt?: { timestamp?: string };
  branch?: { title?: string; name?: string };
  description?: { linkText?: string; action?: string };
}

/**
 * Parses structured SSR JSON embedded on public github.com/<owner>/<repo>/actions pages
 * when api.github.com hits shared-IP rate limits (403/429).
 */
export function parseWorkflowRunsFromActionsHtml(
  html: string,
  owner: string,
  name: string,
  branchFilter?: string,
): CloudWorkflowRun[] {
  const match = html.match(/<script[^>]*data-target="react-app\.embeddedData"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) return [];
  let parsed: { payload?: { allWorkflowRunsRoute?: { workflowRuns?: EmbeddedWorkflowRun[] } } };
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    return [];
  }
  const list = parsed?.payload?.allWorkflowRunsRoute?.workflowRuns;
  if (!Array.isArray(list)) return [];

  const normStatus = (raw?: string): string => {
    if (!raw) return "unknown";
    const s = raw.replace(/^WORKFLOW_RUN_STATUS_/, "").toLowerCase();
    if (s === "in_progress") return "in_progress";
    if (s === "queued" || s === "waiting" || s === "pending") return "queued";
    if (s === "completed") return "completed";
    return s;
  };
  const normConclusion = (raw?: string | null): string | null => {
    if (!raw) return null;
    return raw.replace(/^WORKFLOW_RUN_CONCLUSION_/, "").toLowerCase();
  };

  const runs: CloudWorkflowRun[] = [];
  for (const r of list) {
    const branchTitle = (r.branch?.title ?? r.branch?.name ?? "").replace(/^refs\/heads\//, "");
    if (branchFilter && branchTitle && branchTitle !== branchFilter) continue;
    const idNum = Number(r.id);
    if (!Number.isFinite(idNum) || idNum <= 0) continue;
    const urlCandidate = typeof r.runUrl === "string" && r.runUrl.startsWith("https://github.com/")
      ? r.runUrl
      : `https://github.com/${owner}/${name}/actions/runs/${idNum}`;
    runs.push({
      id: idNum,
      name: r.workflowName ?? r.name ?? "Workflow",
      status: normStatus(r.state?.status),
      conclusion: normConclusion(r.state?.conclusion),
      branch: branchTitle,
      sha: (r.description?.linkText ?? "").slice(0, 8),
      htmlUrl: urlCandidate,
      event: r.description?.action ?? "push",
      createdAt: r.createdAt?.timestamp ?? "",
    });
    if (runs.length >= 8) break;
  }
  return runs;
}

async function fetchWorkflowRunsFromPublicPage(
  owner: string,
  name: string,
  branch?: string,
): Promise<{ status: "live" | "empty" | "unavailable"; runs: CloudWorkflowRun[]; note: string }> {
  try {
    const res = await fetchAllowedUrlBytes(`https://github.com/${owner}/${name}/actions`, {
      headers: { Accept: "text/html", "User-Agent": "NexusTower-OS/0.6.2" },
      maxBytes: 1_200_000,
      timeoutMs: 9_000,
    });
    if (!res.ok) {
      return {
        status: "unavailable",
        runs: [],
        note: `GitHub-API-Ratenlimit erreicht und Actions-Seite lieferte HTTP ${res.status}. Optionales GITHUB_TOKEN erhöht das Kontingent.`,
      };
    }
    const html = new TextDecoder("utf-8", { fatal: false }).decode(res.bytes);
    const runs = parseWorkflowRunsFromActionsHtml(html, owner, name, branch);
    if (!runs.length) {
      return {
        status: "empty",
        runs: [],
        note: "Keine öffentlichen Workflow-Läufe auf der GitHub-Actions-Seite gefunden.",
      };
    }
    return {
      status: "live",
      runs,
      note: "Echte letzte Läufe direkt von github.com/actions geladen (api.github.com im Shared-IP-Limit).",
    };
  } catch {
    return {
      status: "unavailable",
      runs: [],
      note: "GitHub-API-Ratenlimit erreicht und Fallback-Seite nicht im Zeitlimit erreichbar.",
    };
  }
}

export function buildCodespacesUrl(repo: string | null, branch?: string | null): string | null {
  if (!repo) return null;
  try {
    const target = parseGitHubRepo(repo, branch ?? undefined);
    const base = `https://codespaces.new/${target.owner}/${target.name}`;
    if (target.branch && isValidBranchName(target.branch)) {
      return `${base}?ref=${encodeURIComponent(target.branch)}`;
    }
    return base;
  } catch {
    return null;
  }
}

export function getSandboxAdapterStatus(env: NodeJS.ProcessEnv = process.env): CloudComputerStatus["sandboxAdapter"] {
  const providerRaw = (env.NEXUS_SANDBOX_PROVIDER ?? "").trim().toLowerCase();
  const hasKey = Boolean((env.NEXUS_SANDBOX_API_KEY ?? "").trim());
  const validProvider = SUPPORTED_SANDBOX_PROVIDERS.includes(
    providerRaw as (typeof SUPPORTED_SANDBOX_PROVIDERS)[number],
  )
    ? providerRaw
    : null;

  if (validProvider && hasKey) {
    return {
      status: "configured",
      provider: validProvider,
      label: `Konfiguriert · ${validProvider.toUpperCase()}`,
      supportedProviders: SUPPORTED_SANDBOX_PROVIDERS,
      note: "API-Schlüssel ist über Umgebungsvariablen hinterlegt (niemals im Client sichtbar).",
    };
  }

  return {
    status: "optional_unconfigured",
    provider: validProvider,
    label: "Optional · nicht konfiguriert",
    supportedProviders: SUPPORTED_SANDBOX_PROVIDERS,
    note: "Setze NEXUS_SANDBOX_PROVIDER (e2b, freestyle oder daytona) und NEXUS_SANDBOX_API_KEY, um eine zusätzliche Remote-Sandbox anzubinden.",
  };
}

export async function fetchGitHubWorkflowRuns(
  repo: string,
  branch?: string | null,
): Promise<{
  status: "live" | "empty" | "unavailable";
  runs: CloudWorkflowRun[];
  note: string;
}> {
  const target = parseGitHubRepo(repo, branch ?? undefined);
  const query = target.branch ? `&branch=${encodeURIComponent(target.branch)}` : "";
  try {
    const res = await fetchGitHubBounded(
      `/repos/${target.owner}/${target.name}/actions/runs?per_page=8${query}`,
      { maxBytes: 500_000, timeoutMs: 8_000 },
    );
    if (res.status === 403 || res.status === 429) {
      return fetchWorkflowRunsFromPublicPage(target.owner, target.name, target.branch);
    }
    if (!res.ok) {
      return {
        status: "unavailable",
        runs: [],
        note: `Workflow-Läufe konnten nicht geladen werden (HTTP ${res.status}).`,
      };
    }
    const json = JSON.parse(res.text) as {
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
    const runs: CloudWorkflowRun[] = (json.workflow_runs ?? []).slice(0, 8).map((r) => ({
      id: r.id,
      name: r.name ?? "Workflow",
      status: r.status ?? "unknown",
      conclusion: r.conclusion ?? null,
      branch: r.head_branch ?? "",
      sha: (r.head_sha ?? "").slice(0, 8),
      htmlUrl: typeof r.html_url === "string" && r.html_url.startsWith("https://github.com/")
        ? r.html_url
        : `https://github.com/${target.owner}/${target.name}/actions`,
      event: r.event ?? "push",
      createdAt: r.created_at ?? "",
    }));
    if (!runs.length) {
      return {
        status: "empty",
        runs: [],
        note: "Für dieses Repository / diesen Branch wurden keine aktuellen GitHub-Actions-Läufe gefunden.",
      };
    }
    return {
      status: "live",
      runs,
      note: "Echte letzte Läufe direkt von der GitHub-API geladen.",
    };
  } catch {
    return {
      status: "unavailable",
      runs: [],
      note: "GitHub-Actions-API war im Zeitlimit nicht erreichbar.",
    };
  }
}

/**
 * Runs a strictly read-only network & repository hygiene check (no shell / no RCE).
 */
export async function runReadOnlyCloudAnalysis(
  snapshot: ImportedProjectSnapshot | null,
  repoOverride?: string | null,
): Promise<CloudAnalysisReport> {
  const started = Date.now();
  const checks: CloudCheckItem[] = [];
  const rawRepo = repoOverride ?? snapshot?.repo ?? null;

  if (!rawRepo) {
    checks.push({
      id: "repo",
      label: "Projekt geladen",
      status: "info",
      detail: "Noch kein Repository geladen. Nutze den +-Button am Turm.",
    });
    return {
      repo: null,
      branch: null,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      mode: "read-only",
      checks,
    };
  }

  const target = parseGitHubRepo(rawRepo, snapshot?.branch);
  try {
    const res = await fetchGitHubBounded(`/repos/${target.owner}/${target.name}`, {
      maxBytes: 250_000,
      timeoutMs: 6_000,
    });
    if (res.ok) {
      const json = JSON.parse(res.text) as {
        default_branch?: string;
        pushed_at?: string;
        visibility?: string;
        open_issues_count?: number;
      };
      checks.push({
        id: "github-network",
        label: "GitHub-Netzwerkzugriff",
        status: "ok",
        detail: `api.github.com erreichbar · Sichtbarkeit: ${json.visibility ?? "public"} · Branch: ${json.default_branch ?? "main"}`,
      });
      checks.push({
        id: "issues",
        label: "Offene Aufgaben (Issues)",
        status: (json.open_issues_count ?? 0) > 25 ? "warn" : "info",
        detail: `${json.open_issues_count ?? 0} offene Issues · letzter Push: ${(json.pushed_at ?? "").slice(0, 10) || "unbekannt"}`,
      });
    } else {
      if (res.status === 403 || res.status === 429) {
        try {
          const fallbackRes = await fetchAllowedUrlBytes(
            `https://github.com/${target.owner}/${target.name}.git/info/refs?service=git-upload-pack`,
            {
              headers: { "User-Agent": "git/2.43.0 NexusTower-OS/0.6.2" },
              maxBytes: 256_000,
              timeoutMs: 6_000,
            },
          );
          if (fallbackRes.ok) {
            checks.push({
              id: "github-network",
              label: "GitHub-Netzwerkzugriff",
              status: "ok",
              detail: `api.github.com im Shared-IP-Limit (HTTP ${res.status}), aber github.com erreichbar (HTTP 200) · Branch: ${snapshot?.branch ?? "main"}`,
            });
          } else {
            checks.push({
              id: "github-network",
              label: "GitHub-Netzwerkzugriff",
              status: "warn",
              detail: `HTTP ${res.status} von api.github.com (Fallback HTTP ${fallbackRes.status}).`,
            });
          }
        } catch {
          checks.push({
            id: "github-network",
            label: "GitHub-Netzwerkzugriff",
            status: "warn",
            detail: `HTTP ${res.status} von api.github.com erhalten.`,
          });
        }
      } else {
      checks.push({
        id: "github-network",
        label: "GitHub-Netzwerkzugriff",
        status: "warn",
        detail: `HTTP ${res.status} von api.github.com erhalten.`,
      });
      }
    }
  } catch {
    checks.push({
      id: "github-network",
      label: "GitHub-Netzwerkzugriff",
      status: "warn",
      detail: "api.github.com war im Zeitlimit nicht erreichbar.",
    });
  }

  if (snapshot && snapshot.repo.toLowerCase() === target.repo.toLowerCase()) {
    const paths = snapshot.samplePaths;
    const hasTestsCluster = snapshot.clusters.find((c) => c.id === "analyze");
    const hasWorkflows = snapshot.keyFiles.some((k) => k.path.startsWith(".github/workflows/"));
    checks.push({
      id: "readme",
      label: "README & Einstieg",
      status: snapshot.readmeExcerpt ? "ok" : "warn",
      detail: snapshot.readmeExcerpt
        ? `README vorhanden (${snapshot.readmeExcerpt.length}+ Zeichen).`
        : "Kein README erkannt.",
    });
    checks.push({
      id: "ci",
      label: "CI / GitHub Actions",
      status: hasWorkflows ? "ok" : "warn",
      detail: hasWorkflows
        ? "Workflow-Konfiguration unter .github/workflows/ gefunden."
        : "Noch kein Workflow im Dateibaum erkannt.",
    });
    checks.push({
      id: "f46-gate",
      label: "F46 Release-Guard",
      status: "ok",
      detail: "Strikt LOCKED — keine automatische Freigabe oder Umgehung.",
    });
    checks.push({
      id: "tree-summary",
      label: "Cluster-Verteilung",
      status: "info",
      detail: `${snapshot.filesCount} Dateien auf 4 Missions-Cluster (${hasTestsCluster ? hasTestsCluster.floorCount : 12} Analyse-Etagen, Stichprobe ${paths.length}).`,
    });
  }

  return {
    repo: target.repo,
    branch: target.branch ?? snapshot?.branch ?? null,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    mode: "read-only",
    checks,
  };
}

export async function buildCloudComputerStatus(params: {
  snapshot: ImportedProjectSnapshot | null;
  lastReport: CloudAnalysisReport | null;
  repoOverride?: string | null;
}): Promise<CloudComputerStatus> {
  const repo = params.repoOverride ?? params.snapshot?.repo ?? null;
  const branch = params.snapshot?.branch ?? null;
  const tokenConfigured = Boolean(process.env.GITHUB_TOKEN?.trim());

  let actions: CloudComputerStatus["actions"];
  if (!repo) {
    actions = {
      status: "needs-repo",
      tokenConfigured,
      runsUrl: null,
      runs: [],
      note: "Lade zuerst ein Repo über den +-Button am Turm, um echte GitHub-Actions-Läufe zu sehen.",
    };
  } else {
    const live = await fetchGitHubWorkflowRuns(repo, branch);
    actions = {
      status: live.status,
      tokenConfigured,
      runsUrl: `https://github.com/${repo}/actions`,
      runs: live.runs,
      note: live.note,
    };
  }

  const codespacesUrl = buildCodespacesUrl(repo, branch);
  const csRemote = await listGitHubCodespaces();
  return {
    repo,
    branch,
    checkedAt: new Date().toISOString(),
    codespaces: {
      status: codespacesUrl ? "live" : "needs-repo",
      connected: csRemote.connected,
      tokenConfigured: csRemote.tokenConfigured,
      startAllowed: process.env.NEXUS_CODESPACES_START_AUTHORIZED === "1",
      launchUrl: codespacesUrl,
      quotaSummary: "Kontingent und Kosten vor dem Start bei GitHub prüfen.",
      items: csRemote.items,
      note: csRemote.note,
    },
    actions,
    analysisWorker: {
      status: "live",
      mode: "read-only",
      lastReport: params.lastReport,
      note: "Sichere Read-Only-Prüfungen ohne offene Public-Shell oder RCE auf dem Render-Free-Tier.",
    },
    sandboxAdapter: getSandboxAdapterStatus(),
  };
}
