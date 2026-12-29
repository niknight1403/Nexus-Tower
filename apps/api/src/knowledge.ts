/** Browser-safe. Only inspect the latest user turn, never a generated instruction. */
export function lastTurn(prompt: string) {
  const block = prompt.match(
    /(?:^|\n)Auftrag im Gesprächsverlauf\n• ([\s\S]*?)\n\nVorrangige Vorgaben · /,
  );
  return (block?.[1].split("\n• ").at(-1) ?? prompt).trim();
}

export function localGuide(prompt: string): string | undefined {
  const q = lastTurn(prompt);
  if (
    !q ||
    q.includes("\n") ||
    !/(?:\?|\b(?:wie|was|wo|warum|kann|sind|reicht|erklär|woran|wieso|genügt|welche)\w*\b)/i.test(
      q,
    )
  )
    return;
  const file = /datei|dateien|foto|bilder|ordner|handyspeicher/i;
  const duplicates =
    /duplikat|doppel(?:t|ung)|identisch|inhaltsgleich|gleich(?:en)? inhalt/i;
  const previous = prompt.split("\n• ").at(-2) ?? "";
  const followup =
    /^(?:und )?(?:reicht|genügt|was ist mit|wie (?:prüfe|vergleiche)|woran erkenne)/i.test(
      q,
    );
  const scope =
    followup && !file.test(q) && !/datenbank|sql|kunden|git|konto/i.test(q)
      ? previous + " " + q
      : q;
  if (
    file.test(scope) &&
    duplicates.test(scope) &&
    /prüf|erkenn|vergleich|find|gleich|identisch|duplikat|reich|genüg/i.test(q)
  ) {
    return "Dateinamen und Ordner sagen nichts über identische Inhalte aus. Vergleiche zunächst die Dateigrößen. Bei gleicher Größe berechne SHA-256 über den vollständigen Inhalt beider Dateien. Bei gleichen Prüfsummen bestätigt ein byteweiser Vergleich unveränderter Dateien die exakte Übereinstimmung. Nicht lesbare oder während der Prüfung veränderte Dateien bleiben ungeklärt. Vor dem Entfernen einer Kopie das Original sichern und die konkrete Auswahl bestätigen.";
  }
  if (
    /datei.?agent/i.test(q) &&
    /wo |integriert|enthalten|öffne|testprojekt|zugriff|installier/i.test(q)
  )
    return "Der DateiAgent ist ein isoliertes Testprojekt unter tests/projects/dateiagent. Der reguläre Android-Build enthält keinen Dateimanager. Der Studio-Test prüft den erzeugten Java-Code mit Testdaten.";
  if (
    /\bF09\b/i.test(q) &&
    /wie (?:test|prüf|funktioniert)|was macht|wozu|erklär|was ist/i.test(q)
  )
    return "F09 vergleicht den Testlauf vor und nach einem Patch in einem isolierten Container. Läuft der Ausgangstest bereits erfolgreich, belegt ein zweiter Erfolg keine Fehlerbehebung. Ohne Docker oder Podman und das lokale Image node:22-alpine bleibt die Prüfung offen.";
  if (/\bF05\b/i.test(q) && /schwarm|funktioniert|was macht|freigabe/i.test(q))
    return "F05 nutzt einen separat konfigurierten Free Route Hunter mit OmniMesh. Für die Modellaufrufe muss der Auftrag ausdrücklich als öffentlich freigegeben sein. Die drei Rollen liefern Entwürfe. Die lokale Werkzeug-Schmiede prüft unabhängig davon Inventar und JSON.";
  if (
    /ollama/i.test(q) &&
    /einricht|verbind|erreich|starte|konfigurier/i.test(q)
  )
    return "Starte Ollama auf dem Rechner des NexusTower-Servers. Prüfe mit ollama list, welches Modell installiert ist. Setze OLLAMA_MODEL auf genau diesen Namen und starte den Tower-Server neu. Das Entwicklungsstudio verwendet für freie Antworten den lokalen Dienst auf 127.0.0.1:11434.";
}
