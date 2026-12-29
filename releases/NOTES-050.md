# NexusTower OS 0.5.0 Preview

Testversion für Android ab API 26, Web und lokalen Node-24-Server. Neuer Testschlüssel. Alte Installationen mit abweichender Signatur lassen sich nicht direkt aktualisieren. Vor einer Deinstallation lokale Daten sichern.

## Entwicklungsstudio

„DeepAgent · Entwicklungsstudio“ öffnen und einen Auftrag eingeben. Die lokale Regelverarbeitung erstellt einen bearbeitbaren Prompt und ordnet integrierte Werkzeuge zu. „Neuer Chat“ oder Repositorywechsel verwirft den Kontext. Der Verlauf bleibt im Arbeitsspeicher. Folgeangaben wie „nur lesen“ oder „doch nach Datum“ werden berücksichtigt. Bei mehrdeutigen Eingaben den Prompt prüfen. Keine vertraulichen Angaben eingeben.

- Nur im Testlauf erzeugt der Auftrag „Entwickle DateiAgent mit Sortierung, Tipps und Duplikate löschen“ aus geprüften Java-Bausteinen FilePolicy.java. Der Browser-Test vergleicht den Export mit dem kompilierten Quellstand. Mit node tests/studio.mjs --generate wird diese Datei im Entwickler-Checkout neu erzeugt. Android kompiliert keinen Code auf dem Telefon.
- Server mit npm ci, npm run build und npm start starten. Für freie Antworten Ollama lokal starten und OLLAMA_MODEL auf ein installiertes Modell setzen. Freie Antworten starten keine Tools. F03 benötigt ein öffentliches Repository und arbeitet mit den unterstützten Codeformaten. F09 benötigt Docker oder Podman und ein lokal vorhandenes Image node:22-alpine.
- Konfiguration für F05 siehe SCHWARM-INTEGRATION.md. Die Schmiede prüft das konfigurierte Serverprojekt. Der Integrator erkennt vorhandene Fähigkeiten und zeigt fehlende Anschlüsse. Keine automatische Installation fremder Plugins. Keine Verbindung der APK zum lokalen Server.
- 14 Ebenen nutzen die bisherige Verarbeitung, 37 bieten ergänzende Dateipfadprüfungen. Treffer belegen weder Implementierung noch Compliance.

## Isoliertes Testprojekt

Der DateiAgent unter tests/projects/dateiagent dient ausschließlich der Prüfung des Entwicklungsstudios. Der reguläre Android-Build enthält weder die nativen Testklassen noch Speicherberechtigungen. Der Generator wird nur im gesonderten Test-Bundle aktiviert. Der Java-Test prüft Sortierung, Suche und den Schutz vor unzulässigen Löschungen anhand von Testdaten. Kein Test erfordert Zugriff auf persönliche Dateien.

## Recherche

Alle 51 Etagen können über „Webrecherche“ öffentliche deutsch- und englischsprachige Wikipedia-Auszüge abrufen. Das funktioniert auch für Hintergrundwissen über Tor und Darknet. Kein direkter Zugriff auf Onion-Dienste. Der Server kann die Ergebnisse mit der jeweiligen Agentenrolle über lokales Ollama auswerten. Modellantworten können sachlich falsch sein. Verlinkte Quellen selbst prüfen.
