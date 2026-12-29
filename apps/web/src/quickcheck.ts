/** Nur Dateinamen werden geprüft, nicht die Datei-Inhalte. */
export function inspect(paths: string[]) {
  const checks = [
    ["Dokumentation", /(^|\/)readme(\.\w+)?$/i],
    ["Tests", /(^|[\/_\.])(tests?|spec|__tests__)([\/_\.]|$)/i],
    ["GitHub Actions", /^\.github\/workflows\/[^/]+\.ya?ml$/],
    ["Abhängigkeiten fixiert", /(^|\/)(package-lock.json|yarn.lock|pnpm-lock.yaml|Cargo.lock|poetry.lock)$/],
    ["Lizenzdatei", /(^|\/)(licen[cs]e|copying)(\.\w+)?$/i],
  ] as const;
  return checks.map(([label, regex]) => ({ label, path: paths.find((p) => regex.test(p)) }));
}

type RepoMetadata = { description?: string; language?: string; defaultBranch?: string; archived: boolean };
type WorkflowInfo = { state: "available"; status: string; conclusion?: string; branch: string; runId?: number } | { state: "empty" } | { state: "unavailable" };
const requestOptions = () => ({ credentials: "omit" as const, redirect: "error" as const, signal: AbortSignal.timeout(18000) });
const text = (value: unknown, max = 160) => typeof value === "string" && value.trim() ? value.slice(0, max) : undefined;

// Zusatzdaten sind optional: Fehler dürfen den eigentlichen Dateibaum nicht verwerfen.
async function optionalJson(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, requestOptions());
    return response.ok ? await response.json() : undefined;
  } catch { return undefined; }
}
function parseMetadata(value: unknown): RepoMetadata | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const d = value as Record<string, unknown>;
  if (typeof d.archived !== "boolean" || typeof d.default_branch !== "string") return undefined;
  return { description: text(d.description, 500), language: text(d.language), defaultBranch: text(d.default_branch), archived: d.archived };
}
function parseWorkflow(value: unknown, sha: string, branch: string): WorkflowInfo {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { state: "unavailable" };
  const runs = (value as Record<string, unknown>).workflow_runs;
  if (!Array.isArray(runs)) return { state: "unavailable" };
  if (!runs.length) return { state: "empty" };
  if (runs.some(run => !run || typeof run !== "object" || Array.isArray(run))) return { state: "unavailable" };
  const run = runs.find(run => run.head_sha === sha && run.head_branch === branch);
  if (!run) return { state: "empty" }; // Never report another commit's success.
  const status = text(run.status);
  if (!status) return { state: "unavailable" };
  return { state: "available", status, conclusion: text(run.conclusion), branch, runId: Number.isSafeInteger(run.id) && run.id > 0 ? run.id : undefined };
}

export async function quickCheck(input: string) {
  const url = input.trim().replace(/\/$/, "").replace(/\.git$/, "");
  if (!/^https:\/\/github\.com\/[a-z\d-]{1,39}\/[a-z\d_.-]{1,100}$/i.test(url) || /\/\.{1,2}$/.test(url))
    throw Error("Bitte eine öffentliche GitHub-Projektadresse eingeben.");
  const repo = url.slice(19), api = "https://api.github.com/repos/" + repo;
  const metadata = parseMetadata(await optionalJson(api));
  const branch = metadata?.defaultBranch;
  if (!branch) throw Error("Standard-Branch nicht verifizierbar. GitHub-Zugriff und Limit prüfen.");
  const shaPattern = /^[a-f0-9]{40}$/i;
  const commitResponse = await fetch(api + "/commits/" + encodeURIComponent(branch), requestOptions());
  if (!commitResponse.ok) throw Error("GitHub-Commit nicht verfügbar (HTTP " + commitResponse.status + ").");
  const commit = await commitResponse.json(), commitSha = commit?.sha, treeSha = commit?.commit?.tree?.sha;
  if (typeof commitSha !== "string" || !shaPattern.test(commitSha) || typeof treeSha !== "string" || !shaPattern.test(treeSha))
    throw Error("Commit oder Git-Baum nicht verifizierbar.");
  const response = await fetch(api + "/git/trees/" + treeSha + "?recursive=1", requestOptions());
  if (!response.ok) throw Error([403, 429].includes(response.status)
    ? "GitHub-Limit oder Zugriffssperre. Später erneut versuchen."
    : "GitHub antwortet mit HTTP " + response.status + ". Adresse und Freigabe prüfen.");
  const data = await response.json();
  if (!data || data.truncated !== false || !Array.isArray(data.tree) || data.sha !== treeSha)
    throw Error("Dateibaum unvollständig oder abweichend. Bitte Serveranalyse verwenden.");
  const paths: string[] = data.tree.filter((v: unknown) => v && typeof v === "object" && (v as {type?: unknown}).type === "blob" && typeof (v as {path?: unknown}).path === "string").map((v: { path: string }) => v.path);
  const query = new URLSearchParams({head_sha:commitSha, branch, per_page:"20"});
  const workflowRaw = await optionalJson(api + "/actions/runs?" + query);
  return { paths, repo, sha: commitSha.slice(0, 8), commitSha, treeSha, files: paths.length, checks: inspect(paths), metadata, workflow: parseWorkflow(workflowRaw, commitSha, branch) };
}
