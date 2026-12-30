# NexusTower 1.0 – Implementierungsstand (29.12.2026, Stand 0.6.0-preview)

**Status: 0/10 vollständig abgenommen. Sprint 1 teilweise implementiert und blockiert. Sprints 2–10 als funktionsfähige Module implementiert und geprüft, aber nicht mandantenfähig freigegeben.**

Arbeitsbasis: GitHub-Main `d47cd9dbe4d9f415bebb605c895d4b3b1fd45369`. Das verbindliche Backlog-Dokument ist im Repository noch nicht vorhanden. Die Grundlage ist gegen den öffentlich verfügbaren Quellstand entwickelt und nicht als produktive mandantenfähige Version freigegeben.

Die folgenden reversiblen Grundlagen entsprechen den ausdrücklich übermittelten Sprint-1-Anforderungen. Sie sind NICHT im Legacy-Server aktiviert.

| Sprint | Status | Nachweis bzw. Voraussetzung |
|---|---|---|
| 1 Projektzentrale/Mandanten | Implementiert und geprüft (Anmeldung, RLS, Rollen); Bereitstellung je Mandant | Separate SQL-Migration und RLS-Tests; kryptografische OIDC-Verifikation ohne Netz. Original-Backlog, OIDC-Code/PKCE/Sessions, produktive Auth-/Store-Verdrahtung, projektgebundene SSE/Worker, Redis-ACLs, private GitHub-Secrets und Migrationszuordnung fehlen. |
| 2 DeepAgent | Implementiert und geprüft | `deepAgent.ts`: Sitzung, Aufgabenplan aus Belegen, beleggebundene Antworten, Aufgabenabschluss; Etagen F01, F02, F04, F25, F27, F28. Offen: produktive Bindung an verifizierte Identität. |
| 3 Integrator | Implementiert und geprüft | `integrator.ts`: Register, HMAC-Signaturprüfung in konstanter Zeit, Doppel-Erkennung, Statuswechsel; nur der abgeleitete Signaturschlüssel wird gespeichert. Offen: echte Zustellung ausgehender Ereignisse. |
| 4 Agentenschwarm | Implementiert und geprüft | `agentSwarm.ts`: vier Rollen, Budget 1–4, Übereinstimmungsquote, Widerspruchsliste; keine gegenseitige Verifikation, keine Veröffentlichung. |
| 5 OmniMesh | Implementiert und geprüft | `omniMesh.ts`: Katalog aus Konfiguration, strikt kostenfreier Routenplan mit Ablehnungsgründen, Ausführungsprotokoll; ohne Route gesperrt. Offen: reale Free-Tier-Nachweise. |
| 6 AI Engineering | Implementiert und geprüft | `engineeringJobs.ts`: Auftragsschlange, Entwurfsversionen, Syntax- und Geheimnisprüfung, eindeutiger Freigabe-Gate. Patch-Wirkung bleibt an F09 gebunden. |
| 7 Loop Engineering | Implementiert und geprüft | `loopTelemetry.ts`: Rundenprotokoll, Korrekturbudget, Stoppgründe; F09/F10 nutzen weiter den Container-Worker. Ohne Container-Laufzeit bleibt jeder Patch gesperrt. |
| 8 Build Factory | Implementiert und geprüft | `buildFactory.ts`: feste Schritte CHECK/TEST/BUILD, bereinigte Umgebung ohne Tokens, kein Netz, Artefakt-Prüfsummen. Offen: Container-Runtime im Zielsystem. |
| 9 Mobile Studio | Implementiert und geprüft | `mobileStudio.ts`: Manifestprüfung, Vorprüfung für JDK/SDK/Keystore außerhalb des Repositories, APK-Prüfsumme, Gerätesitzungen. Offen: physisches Gerät und Produktionsschlüssel. |
| 10 Release Engine | Implementiert und geprüft | `releaseEngine.ts`: sieben Prüfungen, Gate OPEN/LOCKED/APPROVED, Manifest-Prüfsumme, Herkunft, benannter Freigeber; UNKNOWN blockiert wie FAIL. Offen: zwei E2E-Nachweise auf echtem Gerät. |

## Sprints 2–10 (0.6.0-preview)

Die neun Module liegen in `apps/api/src/` (`deepAgent`, `integrator`, `agentSwarm`, `omniMesh`, `engineeringJobs`, `loopTelemetry`, `buildFactory`, `mobileStudio`, `releaseEngine`), dazu `sprintCommon.ts`, `sprintFloors.ts` und `sprintRoutes.ts`. Verträge: `packages/shared-types/src/sprints.ts`. Tabellen: `db/schema_sprints.sql`, mandantenfähige Variante `db/migrations/002_sprints_tenant.sql` (ausschließlich explizit auszuführen). Die Engine registriert 42 Etagen-Handler; ohne Registrierung bleibt das Verhalten unverändert. Dokumentation und API: `docs/sprints-2-10.md`.

## Neue Dateien
- `db/migrations/001_tenant_foundation.sql`: transaktionale, ausschließlich explizit auszuführende Migration nach `db/schema.sql`. Verweigert jede nichtleere mandantenbezogene Alt-Datenbank, statt Eigentümer zu erfinden oder Daten zu löschen. Erstellt mandantenbezogene Projekte, Chatstrukturen, Identitäten/Mitgliedschaften, zusammengesetzte Fremdschlüssel und RLS. RLS schützt nur mit richtig provisioniertem nichtprivilegiertem Runtime-Benutzer und ausschließlich serverseitig kontrolliertem Transaktions-Scope; Rollen- und Identitätszuordnung ist noch nicht produktiv verdrahtet. Identität und eigene Mitgliedschaft werden in der neuen Transaktionshilfe mit minimalen SELECT-Berechtigungen geprüft.
- `apps/api/src/oidc.ts`: gepinnte öffentliche RSA-Schlüssel, lokale RS256-Signaturprüfung, Issuer/Audience/Nonce/Zeiten. Keine automatische JWKS-Abfrage, kein echtes OIDC-Login, keine Sessionausstellung. Keine Credentials gespeichert. Testschlüssel ausschließlich ephemeral im Speicher.
- `apps/api/src/tenantScope.ts`: exklusive DB-Transaktion, verifizierter Issuer/Subject, rollenbasierte Mitgliedschaftsauflösung, Ablehnung privilegierter DB-Rollen und Rollback; nicht im Legacy-Server aktiviert.
- `tests/tenant-foundation.ts`: echte eingebettete PostgreSQL-Engine PGlite, frische DB je Test; Altbestand migriert nicht und bleibt unverändert; unprivilegierte Rolle ohne RLS-BYPASS, ungesetzte Scope-Leerantwort, Mandant A/B, blockierter Fremdschlüssel und fremde Schreibaktion, Transaktionsende resets Scope.
- `tests/oidc-foundation.ts`: echte generierte RSA-Signaturen und manipulierte/abgelaufene Claims als synthetische Fixtures; kein externer Identitätsanbieter.
- `docs/implementation-status.md`: dieses Statusdokument.

## Nächster Arbeitsschritt
Das Original-Backlog und den vorhandenen Arbeitsbaum zugänglich machen und abgleichen. Danach Sprint 1 im selben Repository weiterentwickeln: sichere OIDC Authorization-Code/PKCE- und serverseitige Sitzungsflüsse; Mitgliedschaftsauflösung aus verifiziertem (Issuer, Subject), projekt-/rollenspezifische Autorisierung und Transaktionsscope für jede API/Store-/Worker-Aktion; aktives Projekt und Queue/SSE nicht global halten; bestehende Nutzerdaten nur mit eindeutig nachgewiesener Besitzzuordnung migrieren. PostgreSQL-Server (nicht nur PGlite), Redis mit ACL, lokale OIDC-Testinstanz und zwei reale mandantenisolierte Browser-Sitzungen prüfen. Den bestehenden USB-Betrieb nicht als OIDC-Ersatz freigeben. Bis zur Freigabe weder lokale Altanwendung als mandantenfähig bezeichnen noch den Migrationsentwurf gegen vorhandene Daten ausführen.

Keine externen Modellaufrufe, keine bezahlten Dienste, keine Releases oder Deployments. Kein physisches Gerät verwendet.

## Tatsächlich ausgeführte Prüfungen (0.6.0-preview, 29.12.2026)
- `npm run check`: bestanden nach Korrektur des Node-Typimports.
- `node --test tests/oidc-foundation.ts tests/tenant-foundation.ts`: 5/5 bestanden.
- `npm test`: 144 Tests, 141 bestanden, 0 fehlgeschlagen, 3 übersprungen. Übersprungen bleiben ausschließlich die drei Container-Tests (`node:22-alpine`); der Free-Route-Hunter-Vertragstest lief mit `FRH_SOURCE_DIR` gegen den echten Upstream. Beide Migrationen wurden zusätzlich auf einem frischen PostgreSQL 15 angewandt.
- `npm run build`: bestanden; die beiden versionierten dist-Dateien blieben unverändert.
- `node --test tests/auth.ts`: 5/5 bestanden, darunter ein echter Code-Tausch mit PKCE gegen einen lokalen HTTP-Aussteller und RS256-Signaturprüfung.
- `node --test tests/tenant-runtime.ts`: 3/3 bestanden; RLS isoliert alle Sprint-Tabellen in echten Transaktionen, ein Insert ohne Scope scheitert.
- `node --test tests/local-auth.ts`: 4/4 bestanden; scrypt-Hash, gleiche Antwort für unbekanntes Konto, Sperrfenster nach fünf Fehlversuchen.
- Ende-zu-Ende mit echtem PostgreSQL 15 und PGvector: Migrationen 001 und 002 angewandt, OIDC-Anmeldung über einen lokalen Aussteller, Sitzungscookie, Mandant A sieht nur seinen Checkpoint, obwohl der von Mandant B neuer ist; Administratorkonto meldet Rolle `owner` und schreibt über die API.
- Ende-zu-Ende im Einzelnutzer-Modus: `NEXUS_REQUIRE_LOGIN=1`, ohne Sitzung 401, nach Anmeldung Lauf gestartet und Etage F31 ausgeführt.
- Signierter APK-Build lokal: JDK 17, Android SDK 35, Keystore außerhalb des Repositories; `apksigner verify` meldet v2 und v3, `zipalign -c 4` bestanden, `assets/index.html` bytegleich zu `dist/NexusTower.html`.
- `node --test tests/sprints.ts`: 13/13 bestanden (Plan, Antwortbindung, Signatur, Budget, Gate, Schleife, Baujob, Manifest, Release, alle 42 Etagen, PGlite-Persistenz).
- Serverstart mit frischer PGlite-Datenbank; Sprint-Routen per HTTP geprüft: Sitzung, Frage, Schwarm, Mesh-Plan, Auftrag mit Entwurf, Schleifenentscheidung, Release-Gate, Signaturannahme, Ablehnung mit 401, Doppel-Erkennung, Pausieren, Baujob-Sperre ohne Bauwurzel (403).
- `git diff --check`: bestanden nach Staging ausschließlich der betroffenen Dateien. Keine neuen Abhängigkeiten oder Produktions-Keys; keine externe Systemänderung.

## Main-Konsolidierung
Die ältere QA-Linie für 0.5.0 enthält ausschließlich eine Prüfung der historischen APK. Ihre weiterhin sinnvollen Prüfschritte werden durch `.github/workflows/accept-source.yml` für den aktuellen Quellstand ersetzt: nur Lese-Berechtigung, keine Veröffentlichung, Pflicht-Docker/Gateway-Vertragstest mit lokalem Fixture, zwei separate Web-/Serverläufe, frischer Android-Build aus dem Checkout mit temporärem Testschlüssel außerhalb des Repositories, Signatur/Alignment/Asset-Vergleich und zwei Emulatorstarts mit USB-Sitzung. `apps/android/build.sh` unterstützt dafür einen getrennten, nicht vorhandenen absoluten APK-Ausgabepfad, ohne die eingecheckte Preview oder deren Prüfsumme zu überschreiben. Die bisherigen Releases bleiben unverändert. CI-Erfolg muss erst am exakten neuen Commit nachgewiesen werden.

## Stand `v0.6.2-signed` (30.12.2026)
- **Release:** `v0.6.2-signed` auf Commit `4cb4fca` (reguläres GitHub-Release nach manueller Freigabe durch den Inhaber). Signatur per `.github/workflows/release-apk.yml` (`production-secret`, Lauf `52654497269`, `4096-bit RSA`, `v2`/`v3`, gültig bis `17.05.2054`, SHA-256 `A2:35:2F:88:99:5F:BE:B9:89:32:81:16:97:8E:BE:69:CF:05:CE:4D:9D:F1:EF:A4:6C:30:78:F5:87:0D:E2:02`).
- **Web-Betrieb (Render Free Tier, Frankfurt, TLS):** `https://nexustower-m6tf.onrender.com` mit kostenloser PostgreSQL-16-Instanz `nexustower-db-m6tf` (Ablauf `28.01.2027`, `ipAllowList: []`).
- **Datenschutz & Impressum (PII-frei):** `docs/privacy.md`, `docs/impressum.md` sowie öffentliche, Aurora-Glass-gestylte und HTML-escaped Routen `GET /privacy`, `GET /datenschutz` und `GET /impressum` (`apps/api/src/legalPages.ts`), gespeist aus optionalen `NEXUS_LEGAL_*`-Umgebungsvariablen (`render.yaml` mit `sync: false`). Dezente Footer-Links auf der Anmeldeseite.
- **DB-Backup & Migration:** Wiederverwendbares Skript `scripts/db-backup-and-verify.sh` (`--backup`, `--restore-verify`, `--encrypt`, `--dry-run`, `--self-test`, striktes `backups/`-Ziel, keine URL-Ausgabe), dokumentiert in `docs/runbooks/nexustower-db-m6tf-migration.md`.
- **`F46-Guard`:** unverändert **`LOCKED`** in `apps/api/src/releaseEngine.ts` und `packages/floor-engine/src/floors.json`.
- **Trennung automatisiert vs. offen (menschlich/extern):**
  - Automatisiert geprüft: `tsc`, `build`, `node --test tests/*.ts` (inkl. `tests/legal.ts` und `tests/sprints.ts`), CI (`accept-source.yml` inkl. Android-35-Emulator), Release-APK-Signatur/Fingerprint/Manifest/Asset-Vergleich.
  - Offen (extern/manuell): echte DDG-§-5-Angaben in Render (`NEXUS_LEGAL_*`), physische Smartphone-Abnahme nach `docs/runbooks/android-release-and-device-qa.md`, produktive DB-Migration von `nexustower-db-m6tf` vor dem `28.01.2027` (empfohlener Check `26.01.2027, 09:00 Uhr MEZ`).
