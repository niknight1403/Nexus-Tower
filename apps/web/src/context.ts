import { integrate, intentOf, type Intent } from "./integrator.ts";
export interface Context {
  intent?: Intent;
  turns: string[];
  readOnly: boolean;
  local: boolean;
  order: string;
  files: boolean;
  develop: boolean;
  del: boolean;
  sorted: boolean;
  question: boolean;
}
export function fresh(): Context {
  return {
    turns: [],
    readOnly: false,
    local: false,
    order: "",
    files: false,
    develop: false,
    del: false,
    sorted: false,
    question: false,
  };
}
export function understand(last: Context, input: string, repo: string) {
  const raw = input.trim();
  const q = raw.replace(
    /^(?:bitte\s+)?(?:neues projekt|neuer auftrag|neues thema|anderes thema|themenwechsel|vergiss alles)\b[\s:,.!–-]*/i,
    "",
  );

  const reset = q !== raw;
  const c = reset ? fresh() : { ...last };
  const more = /^(weiter|mach weiter|genau so|ja|ok)[.! ]*$/i.test(q);
  const question = more
    ? c.question
    : /^(?:bitte\s+)?(?:wie|warum|was|wer|wo|welch\w*|erklär\w*|wieso|weshalb|womit|woran|wann|kannst du mir erklären|ist das|geht das|funktioniert das|hast du|gibt es|und wie|und was)\b/i.test(
        q,
      ) || q.includes("?");
  c.question = question;
  if (!q || (!c.turns.length && more))
    return {
      context: c,
      prompt: "",
      steps: [] as ReturnType<typeof integrate>,
      ask: "Welches Projekt und welches Ergebnis meinst du?",
    };
  c.intent = more ? last.intent : intentOf(q,question);
  const matched = integrate(q);
  const deny =
    /\b(?:kein\w*|nicht|ohne|niemals|nie|verboten|deaktivier\w*|verbiet\w*)\b/i;
  // A mention in a restriction must never activate the restricted tool.
  const excluded = q
    .split(/[,;.!]|\b(?:aber|sondern)\b/i)
    .filter((segment) => deny.test(segment))
    .flatMap((segment) => integrate(segment));

  if ((!question || c.intent === "Prompt") && !more) {
    if (!["Analyse","Testplan","Prompt"].includes(c.intent ?? "")) {
    c.files ||= matched.includes("files");
    c.develop ||=
      matched.includes("engineer") ||
      /ich (will|möchte|brauche)|mach mir|füge|integrier|intigrier|verbesser|optimiere/i.test(
        q,
      );
    }
    if (
      (deny.test(q) && /lösch|entfern|schreibzugriff/i.test(q)) ||
      /nur (lesen|anzeigen|prüfen|analyse)|nicht.{0,30}(lösch|entfern)|kein.{0,25}(lösch|entfern)|ohne.{0,20}(lösch|entfern)|nichts (ändern|löschen)|lösch\w* (nicht|verbieten|deaktivieren)|schreibgeschützt/i.test(
        q,
      )
    ) {
      c.readOnly = true;
      c.del = false;
    } else if (
      /duplikate (löschen|entfernen)|lösche (die )?duplikate/i.test(q) &&
      !c.readOnly
    )
      c.del = true;
    c.local ||=
      /offline|nur lokal|keine? (cloud|extern|netzwerk|internet)|ohne (cloud|internet)|kein(en)? github/i.test(
        q,
      );
    if (/sortier|ordnen/i.test(q)) c.sorted = true;
    const order = q.match(/nach (datum|typ|name|größe)/i);
    if (order) c.order = order[1].toLowerCase();
  }
  if (!more) c.turns = [...c.turns, q];
  const history = c.turns.join("\n• ");
  if (history.length > 1850)
    return {
      context: last,
      prompt: "",
      steps: [] as ReturnType<typeof integrate>,
      ask: "Der Auftrag ist zu lang. Bitte fasse ihn zusammen oder starte einen neuen Chat. Es wurde nichts ausgeführt.",
    };
  const checks = c.files
    ? "Teste Suche, Reihenfolge, leere Ordner, verweigerten Zugriff und gleich große Dateien mit verschiedenem Inhalt."
    : "Reproduziere den Ausgangszustand, prüfe Normalfall und Fehlerfälle und führe Regressionstests aus.";
  const rules = [
    c.readOnly
      ? "Nur lesen. Keine Änderungen oder Löschung."
      : c.del
        ? "Nur bestätigte Duplikate nach erneuter Inhaltsprüfung einzeln löschen."
        : "Keine Löschung.",
    c.local
      ? "Keine externen Dienste."
      : "Externe Modellaufrufe nur mit Zustimmung.",
    c.order ? "Aktuelle Sortierung nach " + c.order + "." : "",
  ]
    .filter(Boolean)
    .join(" ");
  const prompt = [
    "Projekt " + repo,
    "Rolle · Senior-Entwickler für " +
      (c.files
        ? "Android und lokale Dateiverwaltung"
        : "Softwareentwicklung und Qualitätssicherung"),
    "Auftrag im Gesprächsverlauf\n• " + history,
    "Vorrangige Vorgaben · " + rules,
    question
      ? "Antworte auf die letzte Frage im Projektkontext. Nenne Unsicherheiten und führe nichts aus."
      : c.readOnly
        ? "Analysiere den Ist-Zustand und liefere einen Änderungsvorschlag ohne Ausführung."
        : "Plane die kleinste vollständige Änderung. Nutze bestehende Schnittstellen. " +
          checks,
    "Ergebnis · Antworte auf Deutsch. Trenne umgesetzte Änderungen, Testbelege, offene Punkte und Annahmen. Frage bei entscheidenden Lücken nach.",
  ].join("\n\n");
  const steps = question
    ? []
    : matched.filter(
        (k) =>
          !excluded.includes(k) && !(c.local && ["github", "mesh"].includes(k)),
      );
  if (
    !question &&
    c.files &&
    c.develop &&
    !steps.includes("files") &&
    (more ||
      /nur lesen|sortier|nach |auch |noch |doch |tipps|lösch|entfern/i.test(q))
  )
    steps.push("files");
  if (
    !question &&
    c.develop &&
    !steps.includes("engineer") &&
    (steps.includes("files") ||
      (!c.files &&
        (more ||
          (!matched.length &&
            /ich (will|möchte|brauche)|mach mir|füge|integrier|intigrier|verbesser|optimiere/i.test(
              q,
            )))))
  )
    steps.push("engineer");
  if (
    (c.readOnly || excluded.includes("engineer")) &&
    !steps.includes("files") &&
    steps.includes("engineer")
  )
    steps.splice(steps.indexOf("engineer"), 1);
  if(c.intent==="Veröffentlichung"&&!question)steps.splice(0,steps.length,...(excluded.includes("publish")?[]:["publish" as const]));
  if(c.intent==="Test"&&!question)steps.splice(0,steps.length,...(excluded.includes("test")?[]:["test" as const]));
  const spec = [
    c.files ? "DateiAgent" : "",
    c.order || c.sorted ? "Sortierung" : "",
    c.del && !c.readOnly ? "Duplikate löschen" : "nur lesen",
  ].join(" ");
  if (["Analyse","Testplan","Prompt"].includes(c.intent ?? "")) {
    const read = !c.local && !excluded.includes("github");
    if(!read)c.local=true;
    return {context:c,prompt:"",steps:(read ? ["github"] : []) as ReturnType<typeof integrate>,ask:"",spec,question:false, report:true};
  }
  return { context: c, prompt, steps, ask: "", spec, question };
}
