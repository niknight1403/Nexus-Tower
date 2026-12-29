# Sprints 2–10 · Implementierung und Grenzen

Stand 29.12.2026 · Version `0.6.0-preview` · Quellstand `main`

Die Sprints 2–10 sind als eigene Module umgesetzt, an die Etagen-Registry
angeschlossen und über die lokale API sowie ein Dashboard-Panel nutzbar. Jedes
Modul berichtet ausschließlich, was der gescannte Repository-Stand belegt. Fehlt
ein Nachweis, bleibt ein Ergebnis gesperrt statt erfolgreich.

## Zuordnung Etage → Sprint

| Sprint | Modul | Etagen |
|---|---|---|
| 2 | `apps/api/src/deepAgent.ts` | F01, F02, F04, F25, F27, F28 |
| 3 | `apps/api/src/integrator.ts` | F16, F18, F19, F20, F21, F22, F30, F42 |
| 4 | `apps/api/src/agentSwarm.ts` | F05, F41, F43, F48 |
| 5 | `apps/api/src/omniMesh.ts` | F06, F07, F08, F14, F26 |
| 6 | `apps/api/src/engineeringJobs.ts` | F11, F13, F24, F29 |
| 7 | `apps/api/src/loopTelemetry.ts` | F39, F40 (F09/F10 nutzen weiter den Patch-Worker) |
| 8 | `apps/api/src/buildFactory.ts` | F17 |
| 9 | `apps/api/src/mobileStudio.ts` | F15 |
| 10 | `apps/api/src/releaseEngine.ts` | F12, F32–F37, F44, F45, F46, F47 |

F03, F09 und F10 bleiben bewusst beim vorhandenen Patch- und Schleifen-Worker
(`worker.ts`, `loop.ts`): dort laufen echter Checkout, Modellaufruf und
Containertest. Sprint 2 und 7 liefern für diese Etagen Planung und Protokoll
über ihre APIs, nicht über einen zweiten Etagen-Handler.

`registerSprintFloors` registriert 42 Handler. Die Registry prüft die Etage
(0–50) und ersetzt den bisherigen reinen Dateinamens-Audit durch eine
belegbasierte Auswertung. Ohne Registrierung, etwa in Einzeltests, verhält sich
die Engine unverändert.

## API

Alle Routen liegen unter `http://127.0.0.1:4330/api/tower/` und arbeiten auf dem
aktuellen Lauf. Ohne Lauf antworten sie mit `KEIN_LAUF`.

| Sprint | Route | Zweck |
|---|---|---|
| — | `GET sprints` | Sprints, Etagen und Fähigkeiten |
| — | `GET sprints/floor/:id` | zuständiger Sprint einer Etage |
| 2 | `POST deep-agent/session` | Sitzung mit Aufgabenplan aus den Belegen |
| 2 | `GET deep-agent/session` | jüngste Sitzung des Projekts |
| 2 | `POST deep-agent/session/:id/message` | beleggebundene Antwort |
| 2 | `POST deep-agent/session/:id/task/:taskId/done` | Aufgabe abschließen |
| 3 | `POST integrator` | Integration anlegen, gibt den Signaturschlüssel einmalig zurück |
| 3 | `GET integrator` | Integrationen des Projekts |
| 3 | `POST integrator/:id/status` | ACTIVE, PAUSED oder REVOKED |
| 3 | `POST integrator/:id/events` | signiertes Ereignis, Header `x-nexus-signature` |
| 4 | `POST swarm/run` | Rollenpipeline mit Budget und Widerspruchsliste |
| 4 | `GET swarm/run` | jüngster Schwarmlauf |
| 5 | `GET mesh/capabilities` | Katalog aus der Konfiguration |
| 5 | `POST mesh/plan` | Nur kostenfreie Routen, Ablehnungen mit Grund |
| 5 | `POST mesh/execute` | Ausführung; ohne Route `503` statt erfundenem Ergebnis |
| 6 | `POST engineering/jobs` | Auftrag anlegen |
| 6 | `GET engineering/jobs` | Aufträge des Projekts |
| 6 | `POST engineering/jobs/:id/draft` | Entwurf prüfen und Freigabe neu bewerten |
| 7 | `POST loops/:jobId/decide` | nächster Schleifenzustand mit Budget |
| 8 | `GET builds/runtime` | erkannte Container-Laufzeit |
| 8 | `POST builds` | erlaubte Schritte `CHECK`, `TEST`, `BUILD` |
| 9 | `POST mobile/builds` | Manifest, Vorprüfung, APK-Prüfsumme |
| 9 | `GET mobile/builds` | jüngster Mobilbau |
| 10 | `POST releases` | Prüfungen und Gate |
| 10 | `GET releases` | jüngster Release-Datensatz |
| 10 | `POST releases/:id/approve` | Freigabe mit benanntem Freigeber |

## Sicherheitsentscheidungen

- **Webhook-Secrets**: gespeichert wird nur der abgeleitete Signaturschlüssel
  (`sha256("nexus-integration:" + secret)`). Der rohe Wert verlässt den Server
  nie. Ein Datenbankleck erlaubt damit Signaturen für genau diese eine
  Integration; Widerruf bleibt pro Integration möglich.
- **Signaturprüfung** arbeitet auf dem unveränderten Text aus dem Feld `body`
  und vergleicht in konstanter Zeit. Fehlende, falsche oder fremde Signaturen
  werden mit `401` abgelehnt; Wiederholungen erkennt die Datenbank über
  `unique(integration_id, digest)`.
- **Baujob**: feste Befehlsliste im Code (`npm run check`, `npm test`,
  `npm run build`). Ein Request kann keinen eigenen Befehl einschleusen.
  Die Umgebung enthält keine Tokens; `networkAllowed` ist konstant `false`.
  Ein Fehlschlag beendet den Job sofort, ohne automatische Wiederholung.
- **Mobile Studio**: ein Keystore im Repository ist ein Blocker, kein Hinweis.
  JDK und Android SDK werden nur gemeldet, nicht ersetzt.
- **Release-Gate**: `UNKNOWN` blockiert wie `FAIL`. Freigabe verlangt einen
  benannten Freigeber und mindestens einen Datensatz je Prüfung.

## Prüfnachweis

```
npm run check                 bestanden
npm test                      132 Tests, 128 bestanden, 0 fehlgeschlagen, 4 übersprungen
npm run build                 bestanden
node --test tests/sprints.ts  13/13 bestanden
```

Die vier übersprungenen Tests brauchen eine Container-Laufzeit
(`node:22-alpine`) beziehungsweise einen separaten Free-Route-Hunter-Checkout.
Das ist unverändert dieselbe Grenze wie in 0.5.2.

Zusätzlich geprüft: Serverstart mit frischer PGlite-Datenbank, alle
Sprint-Routen per HTTP (Sitzung, Frage, Schwarm, Mesh-Plan, Auftrag mit Entwurf,
Schleifenentscheidung, Release-Gate), Signaturannahme, Signaturablehnung mit
`401`, Doppel-Erkennung, Pausieren einer Integration und die Sperre des
Baujobs ohne konfigurierte Bauwurzel (`403`).

## Offene Grenzen

- **Mandanten**: `db/migrations/002_sprints_tenant.sql` ergänzt `tenant_id` und
  RLS für alle neuen Tabellen, wird aber nicht automatisch angewandt. Ohne
  OIDC-Login und produktive Sitzungsausstellung bleibt der Server ein
  Einzelnutzer-Werkzeug. Das ist unverändert der Sprint-1-Blocker.
- **Modellaufrufe**: ohne konfigurierte Route bleibt `mesh/execute` gesperrt.
  Die Module erfinden keine Modellantwort.
- **Patch-Prüfung**: ohne Docker oder Podman bleibt jeder Patch ungeprüft und
  gesperrt (F09/F10).
- **Mobilbau**: Vorprüfung und Prüfsumme sind belegt; ein echter signierter
  Build braucht JDK, SDK und einen Keystore außerhalb des Repositories.
- **Kein Merge, kein Deploy, kein Release**: die Module erzeugen keine
  Pull-Requests und veröffentlichen nichts.
