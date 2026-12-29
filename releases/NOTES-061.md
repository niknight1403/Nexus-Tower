# NexusTower OS 0.6.1

Dieses Release bündelt den aktuellen geprüften Entwicklungsstand seit `0.5.2-preview` inklusive Server-, Sicherheits- und Render-Free-Tier-Härtung. Es ist **kein NexusTower 1.0-Produktionsrelease** und nutzt für das Android-APK weiterhin eine einmalige CI-Testsignatur (kein privater Produktions-Keystore, keine physische Geräteabnahme). **F46 bleibt geschlossen.**

## Neuerungen in 0.6.1

- **Sprints 2–10 & Auth-/Mandantenbasis**: DeepAgent-Sitzung, Integrator-Webhooks, Agentenschwarm, kostenfreie OmniMesh-Routenplanung, AI-Engineering-Aufträge, Loop Engineering, isolierte Build Factory, Mobile Studio, Release Engine (`UNKNOWN` blockiert wie `FAIL`), scrypt-Passwort-Login, Rollen (`owner`/`editor`/`viewer`) sowie OIDC/RLS-Mandantenfundament ([`docs/sprints-2-10.md`](../docs/sprints-2-10.md), [`docs/auth-tenant.md`](../docs/auth-tenant.md)).
- **Projektkontext & Mehrdateipatches**: Lesender DeepAgent, bis zu vier gemeinsame JS-/TS-Dateipatches, commitgebundene isolierte Tests/Builds direkt aus dem Server-Chat sowie Sandbox-Laufzeit-Fallback für `node:22-alpine`.
- **Deployment-Paket & Render Free Tier**: `Dockerfile`, `compose.yml` (`app`-Profil), `deploy/preflight.mjs`, Reverse-Proxy-/systemd-Vorlagen, Host-freies `GET /healthz`, SSE-sicheres `SIGTERM`-Beenden, `RENDER_EXTERNAL_URL`-Fallback, idempotentes `seedAdminFromEnv()` vor dem Start und eingebaute OLED-Anmeldeseite ([`docs/deployment.md`](../docs/deployment.md)).
- **Härtung im Release-Commit**:
  - `render.yaml` setzt `ipAllowList: []` für `nexustower-db` (rein interner Datenbankzugriff innerhalb des Render-Netzwerks statt `0.0.0.0/0`).
  - `apps/api/src/store.ts` gibt `pg_advisory_lock(507751)` nach der Schema-Initialisierung im `finally`-Block wieder frei, sodass Rolling-Deploys ohne Downtime nicht mehr gegen den laufenden Alt-Container blockieren.
  - `.dockerignore`-Regel für `tests/projects/dateiagent/plugin.ts` durch einen Regressionstest in `tests/deploy.ts` abgesichert.
  - Einheitliche Versionierung auf `0.6.1` (`package.json`, Web-Oberfläche, `SprintsPanel`, `.env.example`, Android-Manifest und CI-Abnahme).
  - `npm audit --audit-level=moderate`: 0 bekannte Schwachstellen.

## Live-Betrieb (Render Free Tier)

- **URL**: `https://nexustower-m6tf.onrender.com` (Region Frankfurt, verwaltetes TLS, `plan: free`).
- **Datenbank**: PostgreSQL 16 mit `pgvector 0.8.7` (`nexustower-db-m6tf`, `plan: free`). Hinweis: kostenlose Render-Postgres-Datenbanken laufen nach 30 Tagen ab (`28.01.2027`), und Free-Webservices schlafen nach 15 Minuten Inaktivität ein (~1 Minute Kaltstart).
- Für dauerhaften kostenlosen Betrieb ohne Datenbankablauf kann `dist/NexusTower.html` als statische Offline-Demo genutzt werden.

## Android

- Paket `de.niknight.nexustower.rel061`, `versionCode 9`, `versionName 0.6.1`, Label `NexusTower 0.6.1`. Eigene Paketkennung, damit `0.5.1-preview` (`de.niknight.nexustower.preview`) und `0.6.1-rc.1` (`de.niknight.nexustower.rc061`) unverändert parallel installiert bleiben können (getrennte Daten).
- Das CI-APK wird aus dem exakten Release-Commit neu gebaut, gegen `dist/NexusTower.html` (`assets/index.html`) bytegenau verglichen und im Android-35-Emulator kalt gestartet und per USB-Sitzung geprüft. Signiert mit einem **einmaligen ephemeren CI-Testschlüssel** (nicht dauerhaft gespeichert; keine Produktionssignatur, kein App-Store-Release).
- Prüfsummen und Herkunft: `SHA256SUMS-061` und `PROVENANCE-061.txt` in den GitHub-Release-Assets.

## Lokal starten

- **Offline-Demo**: `dist/NexusTower.html` im Browser öffnen.
- **Einzelnutzer-Server**: `npm ci && npm run build && npm run deploy:check && npm start` (bindet standardmäßig an `http://127.0.0.1:4330`; für Codeänderungen Node 24, Git, Python 3, Ollama und Docker/Podman mit `node:22-alpine`).
- **USB-Verbindung (Android)**: genau ein autorisiertes Gerät anschließen und `npm run android:connect` ausführen. Strg+C trennt die Sitzung.
- **Eigenständig signiertes Android-Release**: siehe [Abschnitt 7 in `docs/deployment.md`](../docs/deployment.md#7-android-release-build-extern-signieren) (`KEYSTORE` und `PASSFILE` außerhalb des Repos).

## Ehrlich offene externe Punkte

- Privater Produktions-Keystore (`KEYSTORE` / `PASSFILE`) für dauerhaft signierte In-Place-Updates.
- Physische Geräteabnahme auf einem echten Android-Gerät.
- Langfristige Datenbankablösung vor Ablauf der kostenlosen Render-Postgres-Instanz (`28.01.2027`).
- Optionale OIDC-/Mandanten-Produktivkonfiguration und optionale KI-Provider (Ollama lokal oder freigegebene kostenlose APIs).
- **F46 bleibt unverändert gesperrt**; es erfolgt keine automatische Veröffentlichung aus dem Kernprodukt.
