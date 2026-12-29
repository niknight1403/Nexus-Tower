export function inspect(paths: string[]) {
  const checks = [
    ["Dokumentation", /(^|\/)readme(\.\w+)?$/i],
    ["Tests", /(^|[\/_\.])(tests?|spec|__tests__)([\/_\.]|$)/i],
    ["GitHub Actions", /^\.github\/workflows\/[^/]+\.ya?ml$/],
    [
      "Abhängigkeiten fixiert",
      /(^|\/)(package-lock.json|yarn.lock|pnpm-lock.yaml|Cargo.lock|poetry.lock)$/,
    ],
    ["Lizenzdatei", /(^|\/)(licen[cs]e|copying)(\.\w+)?$/i],
  ] as const;
  return checks.map(([label, regex]) => ({
    label,
    path: paths.find((p) => regex.test(p)),
  }));
}
export async function quickCheck(input: string) {
  const url = input
    .trim()
    .replace(/\/$/, "")
    .replace(/\.git$/, "");
  if (
    !/^https:\/\/github\.com\/[a-z\d-]{1,39}\/[a-z\d_.-]{1,100}$/i.test(url) ||
    /\/\.{1,2}$/.test(url)
  )
    throw Error("Bitte eine öffentliche GitHub-Projektadresse eingeben.");
  const repo = url.slice(19);
  const response = await fetch(
    "https://api.github.com/repos/" + repo + "/git/trees/HEAD?recursive=1",
    {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(18000),
    },
  );
  if (!response.ok)
    throw Error(
      [403, 429].includes(response.status)
        ? "GitHub-Limit oder Zugriffssperre. Später erneut versuchen."
        : "GitHub antwortet mit HTTP " +
            response.status +
            ". Adresse und Freigabe prüfen.",
    );
  const data = await response.json();
  if (
    data.truncated ||
    !Array.isArray(data.tree) ||
    typeof data.sha !== "string"
  )
    throw Error("Dateibaum unvollständig. Bitte Serveranalyse verwenden.");
  const paths: string[] = data.tree
    .filter(
      (v: { type: string; path: string }) =>
        v.type === "blob" && typeof v.path === "string",
    )
    .map((v: { path: string }) => v.path);
  return {
    repo,
    sha: data.sha.slice(0, 8),
    files: paths.length,
    checks: inspect(paths),
  };
}
