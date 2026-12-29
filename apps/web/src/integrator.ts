export const tools = {
  files: /datei.?agent|handyspeicher|duplikat/i,
  smithy: /schmiede|inventur|json.prüf|werkzeug/i,
  mesh: /schwarm|omnimesh|route.?hunter/i,
  github: /github|repository|repo\b/i,
  engineer: /entwick|repar|implement|patch|programmi|erstell|baue/i,
  build: /apk|build|kompil/i,
  test: /test|prüf|abnahme/i,
  publish: /deploy|release|veröffentlich|push/i,
};
export function integrate(task: string) {
  const selected = (Object.keys(tools) as (keyof typeof tools)[]).filter((k) =>
    tools[k].test(task),
  );
  if (selected.includes("files") && selected.includes("engineer")) {
    for (const k of ["test", "build"] as const)
      if (!selected.includes(k)) selected.push(k);
  }
  return selected;
}
