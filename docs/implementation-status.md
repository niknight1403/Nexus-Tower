# NexusTower 1.0 – Implementierungsstand (29.12.2026)

**Status: 0/10 vollständig abgenommen. Sprint 1 teilweise implementiert, blockiert.**

Arbeitsbasis: GitHub-Main `d47cd9dbe4d9f415bebb605c895d4b3b1fd45369`. Das verbindliche Backlog-Dokument ist im Repository noch nicht vorhanden. Die Grundlage ist gegen den öffentlich verfügbaren Quellstand entwickelt und nicht als produktive mandantenfähige Version freigegeben.

Die folgenden reversiblen Grundlagen entsprechen den ausdrücklich übermittelten Sprint-1-Anforderungen. Sie sind NICHT im Legacy-Server aktiviert.

| Sprint | Status | Nachweis bzw. Voraussetzung |
|---|---|---|
| 1 Projektzentrale/Mandanten | Teilweise implementiert, blockiert | Separate SQL-Migration und RLS-Tests; kryptografische OIDC-Verifikation ohne Netz. Original-Backlog, OIDC-Code/PKCE/Sessions, produktive Auth-/Store-Verdrahtung, projektgebundene SSE/Worker, Redis-ACLs, private GitHub-Secrets und Migrationszuordnung fehlen. |
| 2 DeepAgent | Nicht begonnen | Nach Sprint 1 und Backlog-Abgleich. |
| 3 Integrator | Nicht begonnen | Nach Sprint 2. |
| 4 Agentenschwarm | Nicht begonnen | Nach Sprint 3. |
| 5 OmniMesh | Nicht begonnen | Nach Sprint 4; reale Free-Tier-Nachweise fehlen. |
| 6 AI Engineering | Nicht begonnen | Nach Sprint 5. |
| 7 Loop Engineering | Nicht begonnen | Nach Sprint 6. |
| 8 Build Factory | Nicht begonnen | Nach Sprint 7; Container-Runtime fehlt lokal. |
| 9 Mobile Studio | Nicht begonnen | Nach Sprint 8. |
| 10 Release Engine | Nicht begonnen | Nach Sprint 9; zwei E2E, APK-Signatur und physisches Gerät fehlen. |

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

## Tatsächlich ausgeführte Prüfungen
- `npm run check`: bestanden nach Korrektur des Node-Typimports.
- `node --test tests/oidc-foundation.ts tests/tenant-foundation.ts`: 5/5 bestanden.
- `npm test`: 119 Tests, 115 bestanden, 0 fehlgeschlagen, 4 übersprungen (3 fehlende Container-Runtime, 1 fehlender separat konfigurierter Gateway-Checkout). Die neue Migration ist ausschließlich in frischen Testdatenbanken geprüft, nicht auf einem produktiven PostgreSQL-Server.
- `npm run build`: bestanden; die beiden versionierten dist-Dateien blieben unverändert.
- `git diff --check`: bestanden nach Staging ausschließlich der betroffenen Dateien. Keine neuen Abhängigkeiten oder Produktions-Keys; keine externe Systemänderung.

## Main-Konsolidierung
Die ältere QA-Linie für 0.5.0 enthält ausschließlich eine Prüfung der historischen APK. Ihre weiterhin sinnvollen Prüfschritte werden durch `.github/workflows/accept-source.yml` für den aktuellen Quellstand ersetzt: nur Lese-Berechtigung, keine Veröffentlichung, Pflicht-Docker/Gateway-Vertragstest mit lokalem Fixture, zwei separate Web-/Serverläufe, frischer Android-Build aus dem Checkout mit temporärem Testschlüssel außerhalb des Repositories, Signatur/Alignment/Asset-Vergleich und zwei Emulatorstarts mit USB-Sitzung. `apps/android/build.sh` unterstützt dafür einen getrennten, nicht vorhandenen absoluten APK-Ausgabepfad, ohne die eingecheckte Preview oder deren Prüfsumme zu überschreiben. Die bisherigen Releases bleiben unverändert. CI-Erfolg muss erst am exakten neuen Commit nachgewiesen werden.
