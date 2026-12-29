> **Release 0.6.2** · [Release-Hinweise, Installation und Grenzen](releases/NOTES-062.md) · Live (Render Free Tier): [nexustower-m6tf.onrender.com](https://nexustower-m6tf.onrender.com). Die nachfolgende Anleitung beschreibt die frühere Preview.
> **Deployment-Leitfaden** · [docs/deployment.md](docs/deployment.md) · Konfigurationsvorlage: [`.env.example`](.env.example) · Vorabprüfung: `npm run deploy:check`.

# NexusTower OS · 0.6.0 Preview

Aktueller Stand und Grenzen siehe [Release-Hinweise 0.6.0](releases/NOTES-060.md) und [Sprints 2–10](docs/sprints-2-10.md).

## Direkt ausprobieren

Öffne dist/NexusTower.html in einem aktuellen Browser mit JavaScript. Starte die Demo. Entscheide über beide Hypothesen und genehmige anschließend F50. Ein zweiter Lauf mit Autopilot delegiert automatisch. F46 sperrt jede Veröffentlichung. Die Demo nutzt Beispieldaten. Die separate Schnellprüfung sendet erst auf Knopfdruck den öffentlichen Projektpfad an die GitHub-API.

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

Nach Änderungen an floors.json zuerst node db/seed.ts und npm run build ausführen. Die Registry definiert Rollen und mögliche Rechte. Ausführbar sind E bis F05, F09, F10 und F50 mit ausgewählten Folgeschritten F23, F31, F38, F49 und F46. Die weiteren Rollen haben noch keine Worker. Schemas beschreiben Grundfelder. Rechte und Schemas sind keine universelle Laufzeitkontrolle.

## Sprints 2–10

Neun Module bedienen 42 der 51 Etagen und sind über `/api/tower/` sowie das Dashboard-Panel „Sprints 2–10“ erreichbar.

| Sprint | Modul | Etagen |
|---|---|---|
| 2 DeepAgent | `apps/api/src/deepAgent.ts` | F01, F02, F04, F25, F27, F28 |
| 3 Integrator | `apps/api/src/integrator.ts` | F16, F18–F22, F30, F42 |
| 4 Agentenschwarm | `apps/api/src/agentSwarm.ts` | F05, F41, F43, F48 |
| 5 OmniMesh | `apps/api/src/omniMesh.ts` | F06, F07, F08, F14, F26 |
| 6 AI Engineering | `apps/api/src/engineeringJobs.ts` | F11, F13, F24, F29 |
| 7 Loop Engineering | `apps/api/src/loopTelemetry.ts` | F39, F40 |
| 8 Build Factory | `apps/api/src/buildFactory.ts` | F17 |
| 9 Mobile Studio | `apps/api/src/mobileStudio.ts` | F15 |
| 10 Release Engine | `apps/api/src/releaseEngine.ts` | F12, F32–F37, F44–F47 |

F03, F09 und F10 bleiben beim vorhandenen Patch- und Schleifen-Worker. Jede Etage berichtet nur, was der gescannte Stand belegt; ein fehlender Nachweis sperrt das Ergebnis. API, Sicherheitsentscheidungen und offene Grenzen stehen in [docs/sprints-2-10.md](docs/sprints-2-10.md).

## Anmeldung und Administrator

Der Server startet im Einzelnutzer-Modus. Mit `NEXUS_TENANT_MODE=1` und PostgreSQL läuft er mandantenfähig mit RLS; Details in [docs/auth-tenant.md](docs/auth-tenant.md).

```sh
# Administratorkonto anlegen (Passwort nur über die Umgebung, nie im Repo)
NEXUS_ADMIN_EMAIL=chef@example.de NEXUS_ADMIN_PASSWORD='…' node apps/api/src/seedAdmin.ts
```

Anmeldung per `POST /auth/local/login` mit E-Mail und Passwort (scrypt-Hash, fünf Fehlversuche sperren 15 Minuten) oder im Mandantenmodus per OIDC mit PKCE. `GET /auth/me` meldet Rolle und Mandant, `POST /auth/logout` beendet die Sitzung. Im Einzelnutzer-Modus erzwingt `NEXUS_REQUIRE_LOGIN=1` die Anmeldung.

## Datenfluss

POST /api/tower/ingest nimmt githubUrl, autopilot und optional demo als JSON an. GET /api/tower/state und GET /api/tower/events/stream liefern den aktuellen Checkpoint. POST /api/tower/swarm/:id/decision und POST /api/tower/apex/:id/decision erwarten status APPROVED oder REJECTED. Einmal entschiedene IDs sind gesperrt.

Jeder Übergang speichert Checkpoint, Log, Artefakte, Entscheidungen und Outbox atomar. Standardmäßig steuert der lokale Prozess die nächste Etage über den Checkpoint. Für separate Dienste POSTGRES_PASSWORD setzen, docker compose up -d ausführen und DATABASE_URL für PostgreSQL auf Port 5433 sowie REDIS_URL=redis://127.0.0.1:6380 setzen. Eigene leere Datenbank und Redis-Instanz verwenden. Der Prozess hält eine PostgreSQL-Sperre. Redis Streams transportieren im Redis-Modus die Folgeaufträge. Die Revision verhindert erneute Verarbeitung desselben Übergangs. Bei einem Ausfall bleiben offene Einträge erhalten. Fehlerhafte Nachrichten landen nach drei Versuchen in nexustower:dlq. SSE bezieht seinen Zustand direkt aus dem bestätigten Checkpoint. Es gibt keine horizontale Skalierung oder automatische Stream-Bereinigung.

## Modelle und Sandbox

Ollama wird lokal auf Port 11434 angesprochen. OLLAMA_MODEL wählt das installierte Modell. Ohne Modell bleiben F01 und F04 blockiert, die unabhängige Analyse läuft weiter. ALLOW_FREE_CLOUD=1 aktiviert OpenRouter mit OPENROUTER_API_KEY und dem festen Modell openrouter/free. Groq erfordert zusätzlich GROQ_FREE_CONFIRMED=1 und GROQ_API_KEY. Kontogrenzen werden nicht abgefragt. Für garantiert ausgeschaltete Cloud-Aufrufe die Standardeinstellung beibehalten. Nur aggregierte Statistik und ausgewählte Frameworknamen gehen an Cloud-Modelle.

### AI Engineering

Im Server-Dashboard „AI Engineering“ öffnen, einen Auftrag mit Dateinamen eingeben, z. B. „cart.ts gegen leere Warenkörbe absichern“, und die öffentliche GitHub-URL analysieren. Der Auftrag bleibt im Checkpoint. Ohne Auftrag sucht das System nach TODO- oder FIXME-Markierungen.

- F02 listet bis zu fünf passende JS-/TS-Quelldateien unter src, auch in Monorepos. Der erste Treffer wird bearbeitet. Die Auswahl erfolgt anhand der Pfade und ist heuristisch.
- F03 sendet nur an lokales Ollama einen Ausschnitt von maximal 12.000 Zeichen. Ein einfacher Filter erkennt einige Geheimnisformate. Das Modell liefert eine Textänderung. Bei ungültiger Ausgabe gibt es einen zweiten Versuch. Der Server prüft Eindeutigkeit, Syntax und Git-Diff. Das ist keine Typ- oder Verhaltensprüfung.
- F09 klont erneut, vergleicht den Commit und prüft die Anwendbarkeit. Bei erkannten Testdateien startet der Container.
- Unter F03 und gegebenenfalls F10 lässt sich der jeweilige Entwurf herunterladen. Vor dem Anwenden das Testergebnis und den Diff prüfen. Keine automatische Freigabe. Die Offline-Demo enthält keine lokale Modellanbindung.

In der Sandbox läuft npm test mit lokal vorhandenem node:22-alpine in Podman oder Docker ohne Netz. Abhängigkeiten werden nicht installiert. Projekte mit externen Testabhängigkeiten benötigen ein angepasstes, vorab gebautes Testimage. Fehler oder fehlende Nachweise sperren den Patch. Keine automatischen PRs oder Merges.

F05 liefert regelbasierte Hypothesen. F50 bewertet geschätzten Nutzen mal Konfidenz geteilt durch Aufwand, protokolliert Artefaktprüfsummen und delegiert Entwürfe. F49 archiviert Hypothesen. Vektorsuche, lernende Prompt-Änderungen, Checkout, automatische Zahlungsanbieter-Webhooks, Veröffentlichung und vollständige Release-Abnahme sind offen.

## Umsatzattribution

POST /api/tower/revenue nimmt externalTxId, amountCents (positive Ganzzahl in Cent), optional currency (EUR, USD, GBP, CHF), provider und occurredAt (ISO 8601) als JSON an. Buchungen werden nur angenommen, wenn ein freigegebener Apex-Beschluss (F50) im aktuellen Lauf vorliegt; Demo-Läufe sind ausgeschlossen. Jede Buchung wird dem Projekt, dem Apex-Beschluss und der Etage F50 zugeordnet. external_tx_id ist eindeutig: Eine Wiederholung mit identischen Daten liefert die bestehende Buchung mit HTTP 200, abweichende Daten werden abgelehnt. GET /api/tower/revenue/summary liefert Summen je Währung, je Apex-Beschluss und die letzten 20 Buchungen des aktuellen Projekts. Im Dashboard zeigt der Reiter „Umsatz“ die Übersicht und ein Buchungsformular. Eine automatische Stripe- oder Digistore24-Webhook-Anbindung ist nicht enthalten.

## Prüfungen

npm test prüft Verträge, Fehlerpfade, Freigaben, Autopilot, Rate-Limits und den Python-Worker. Bei laufendem Server auf Port 4330 führt CHROME=/pfad/zu/chromium node tests/ui.mjs zwei Browserläufe aus. Dafür eine frische Testdatenbank verwenden. Der Test startet einen Demolauf und ersetzt die aktuelle Ansicht.


### Loop Engineering

Unter AI Engineering vor dem Start 0 bis 3 Korrekturen wählen. Die API akzeptiert im Ingest-JSON das Feld `maxRepairs` als Ganzzahl. Standard sind 2. Bei 0 bleibt der Ersttest aktiv. Das Limit zählt F10-Durchläufe, keine einzelnen Modellanfragen. F03 und jede F10-Ausführung dürfen jeweils zwei Modellantworten für eine syntaktisch gültige Änderung anfordern.

F09 prüft jeden neuen Entwurf gegen denselben Commit. Bei erkennbaren Testfehlern bekommt F10 die Fehlerkategorie, falls verfügbar die Quellposition und bis zu 3.000 Zeichen des letzten Patches. Der Worker gibt keine freien Testlogs an das Modell weiter. Jede Korrektur ersetzt den Entwurf vollständig auf Basis des ursprünglichen Codes.

Der Checkpoint enthält die nächste Etage, die Entwürfe und die Prüfergebnisse. Bei identischen Diffs, fehlender Testumgebung, unklarem Fehler, geändertem Commit oder erschöpftem Budget endet die Korrektur. Die übrige Analyse läuft weiter. Die Fehlereinordnung ist heuristisch. Ein erfolgreicher npm-Prozess ist kein Nachweis der Testabdeckung. F46 bleibt unabhängig gesperrt. Die Versionshistorie mit Downloads ist im Server-Dashboard während des aktuellen Laufs sichtbar.

## Historische Android-Version 0.4.0

Siehe [Hinweise zur Preview](releases/NOTES.md). Für den eigenen Build nach dem Web-Build unter Linux mit JDK 17 oder 21, zip und Android SDK 35 (Build Tools 35.0.0) die Variablen ANDROID_HOME, KEYSTORE und PASSFILE setzen. KEYSTORE verweist auf einen privaten Einzelschlüssel-Keystore, PASSFILE auf eine geschützte Datei mit dem Passwort. Beide außerhalb des Projekts aufbewahren. Anschließend `bash apps/android/build.sh` ausführen. Alternativ ist der Eclipse-Compiler über ECJ als JAR wählbar.

Die aktuelle APK unterstützt zusätzlich den USB-Servermodus über npm run android:connect und öffentliche Wikipedia-Recherche. Einrichtung und Grenzen stehen in den aktuellen Release-Hinweisen.
