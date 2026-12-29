# NexusTower OS · MVP 0.1

## Direkt ausprobieren

Öffne dist/NexusTower.html in einem aktuellen Browser mit JavaScript. Starte die Demo. Entscheide über beide Hypothesen und genehmige anschließend F50. Ein zweiter Lauf mit Autopilot delegiert automatisch. F46 sperrt jede Veröffentlichung. Die Offline-Datei enthält React und alle Stile, nutzt Beispieldaten, speichert keine Eingaben und sendet nichts.

## Lokaler Server

Getestet mit Node 24 unter Linux. Git und Python 3.10+ sind für den Repository-Worker erforderlich. Im entpackten Hauptordner ausführen.

```sh
npm ci
npm run check
npm test
npm run build
npm start
```

Öffne http://127.0.0.1:4330 und gib eine öffentliche URL im Format https://github.com/owner/repo ein. Der erste Start initialisiert PGlite und pgvector in tower-data. DATA_DIR legt einen anderen Speicherort fest. Das Dashboard zeigt den jüngsten Lauf. Ein neuer Lauf ersetzt auch die Ansicht offener Entscheidungen. Historische Checkpoints bleiben in der Datenbank. Nur für einen lokalen Benutzer. Kein Login oder Mandantenschutz. Keine öffentliche Portfreigabe. Verwende nur vertrauenswürdige Projekte in einer isolierten Entwicklungsumgebung. Das Klonen erfolgt vor der Containerprüfung und besitzt keine Festplattenquote.

## Module

| Pfad | Zuständigkeit |
|---|---|
| apps/web | React, Tailwind, eingebettete Offline-Engine und SSE-Ansicht |
| apps/api | Fastify, Laufsteuerung, SQL-Transaktionen, Git und Container |
| apps/worker | Python liest versionierte Pfade, JS-Manifeste, Namen von Env-Schlüsseln und TODO-Marker |
| packages/shared-types | Verträge für Etagen, Artefakte, Vorschläge und Entscheidungen |
| packages/floor-engine | Registry, Zustandsübergänge, Apex-Ranking und Redis Streams |
| packages/llm-router | Ollama, optionale Cloud-Kaskade, Backoff und einzelne Wiederanlaufprobe |
| db | Eigenständiges MVP-Schema und idempotenter Seed. Nicht über das umfangreichere Referenzschema installieren. |

Nach Änderungen an floors.json zuerst node db/seed.ts und npm run build ausführen. Die Registry definiert Rollen und mögliche Rechte. Ausführbar sind E bis F05 und F50 mit ausgewählten Folgeschritten F23, F31, F38, F49 und F46. Die weiteren Rollen haben noch keine Worker. Schemas beschreiben Grundfelder. Rechte und Schemas sind keine universelle Laufzeitkontrolle.

## Datenfluss

POST /api/tower/ingest nimmt githubUrl, autopilot und optional demo als JSON an. GET /api/tower/state und GET /api/tower/events/stream liefern den aktuellen Checkpoint. POST /api/tower/swarm/:id/decision und POST /api/tower/apex/:id/decision erwarten status APPROVED oder REJECTED. Einmal entschiedene IDs sind gesperrt.

Jeder Übergang speichert Checkpoint, Log, Artefakte, Entscheidungen und Outbox atomar. Standardmäßig steuert der lokale Prozess die nächste Etage über den Checkpoint. Für separate Dienste POSTGRES_PASSWORD setzen, docker compose up -d ausführen und DATABASE_URL für PostgreSQL auf Port 5433 sowie REDIS_URL=redis://127.0.0.1:6380 setzen. Eigene leere Datenbank und Redis-Instanz verwenden. Der Prozess hält eine PostgreSQL-Sperre. Redis Streams transportieren im Redis-Modus die Folgeaufträge. Die Revision verhindert erneute Verarbeitung desselben Übergangs. Bei einem Ausfall bleiben offene Einträge erhalten. Fehlerhafte Nachrichten landen nach drei Versuchen in nexustower:dlq. SSE bezieht seinen Zustand direkt aus dem bestätigten Checkpoint. Es gibt keine horizontale Skalierung oder automatische Stream-Bereinigung.

## Modelle und Sandbox

Ollama wird lokal auf Port 11434 angesprochen. OLLAMA_MODEL wählt das installierte Modell. Ohne Modell bleiben F01 und F04 blockiert, die unabhängige Analyse läuft weiter. ALLOW_FREE_CLOUD=1 aktiviert OpenRouter mit OPENROUTER_API_KEY und dem festen Modell openrouter/free. Groq erfordert zusätzlich GROQ_FREE_CONFIRMED=1 und GROQ_API_KEY. Kontogrenzen werden nicht abgefragt. Für garantiert ausgeschaltete Cloud-Aufrufe die Standardeinstellung beibehalten. Nur aggregierte Statistik und ausgewählte Frameworknamen gehen an Cloud-Modelle.

F03 nutzt nur Ollama. Bei passender TODO-Datei unter src und Testindizien prüft Git einen Ein-Datei-Diff im temporären Klon. Anschließend läuft npm test mit lokal vorhandenem node:22-alpine in Podman oder Docker ohne Netz. Abhängigkeiten werden nicht installiert. Projekte mit externen Testabhängigkeiten benötigen ein angepasstes, vorab gebautes Testimage. Fehler oder fehlende Nachweise sperren den Patch. Keine automatischen PRs oder Merges.

F05 liefert regelbasierte Hypothesen. F50 bewertet geschätzten Nutzen mal Konfidenz geteilt durch Aufwand, protokolliert Artefaktprüfsummen und delegiert Entwürfe. F49 archiviert Hypothesen. Reale Umsatzattribution, Vektorsuche, lernende Prompt-Änderungen, Checkout, Veröffentlichung und vollständige Release-Abnahme sind offen.

## Prüfungen

npm test prüft Verträge, Fehlerpfade, Freigaben, Autopilot, Rate-Limits und den Python-Worker. Bei laufendem Server auf Port 4330 führt CHROME=/pfad/zu/chromium node tests/ui.mjs zwei Browserläufe aus. Dafür eine frische Testdatenbank verwenden. Der Test startet einen Demolauf und ersetzt die aktuelle Ansicht.
