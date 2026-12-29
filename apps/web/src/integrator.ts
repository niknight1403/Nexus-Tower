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

export type Intent = "Frage"|"Analyse"|"Prompt"|"Testplan"|"Entwicklung"|"Reparatur"|"Test"|"Build"|"Veröffentlichung"|"Werkzeug";
export function intentOf(q:string, question:boolean):Intent {
  if (/\b(?:master[ -]?)?promp?ts?\b/i.test(q) && !/^(?:wie|warum|was ist)\b/i.test(q)) return "Prompt";
  if (/test[ -]?(plan|konzept|strategie)/i.test(q) && !question) return "Testplan";
  if (question) return "Frage";
  if (/analysier|analyse|bestandsaufnahme|ist[- ]?stand|nur prüfen/i.test(q)) return "Analyse";
  if (/reparier|beheb|fixe?\b/i.test(q)) return "Reparatur";
  if (/veröffentl|deploy|push|release/i.test(q)) return "Veröffentlichung";
  if (/apk|build|kompil/i.test(q)) return "Build";
  if (/tests? (ausführen|starten)|teste\b|führe .*test/i.test(q) && !/reparier|entwick|implement/i.test(q)) return "Test";
  return /entwick|erstell|implement|verbesser|optimier|integrier|intigrier/i.test(q)?"Entwicklung":"Werkzeug";
}
