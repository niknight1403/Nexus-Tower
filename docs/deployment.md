# Deployment-Leitfaden · NexusTower OS (`0.6.1`)

Dieser Leitfaden fasst alle vorbereiteten Wege für den Betrieb zusammen. Geheimnisse, Zertifikate, Keystores und Ziel-Serverdaten gehören niemals in das Repository.

## 1. Vorabprüfung

Nach dem Auschecken und dem Build prüft `deploy/preflight.mjs` die Laufzeitumgebung und gesetzte Umgebungsvariablen (ohne Geheimwerte auszugeben):

```sh
npm ci
npm run check
npm run build
npm run deploy:check
```

`GET /healthz` liefert auch bei aktiviertem Login den minimalen Betriebszustand (`ok`, `mode`, `version`). `SIGTERM` und `SIGINT` beenden Timer, HTTP-Server, Datenbank und optional Redis geordnet.

## 2. Lokaler Einzelnutzer-Betrieb

```sh
cp .env.example .env
# In .env mindestens NEXUS_SESSION_SECRET (z. B. `openssl rand -hex 32`) setzen
npm start
```

Standardmäßig bindet der Server ausschließlich an `127.0.0.1:4330`. Mit `DATA_DIR` lässt sich der PGlite-Speicherort anpassen.

Für einen geschützten Betrieb mit Login-Pflicht:

```sh
NEXUS_REQUIRE_LOGIN=1 \
NEXUS_ADMIN_EMAIL=admin@example.de \
NEXUS_ADMIN_PASSWORD='<starkes-passwort>' \
node apps/api/src/seedAdmin.ts
```

## 3. Docker Compose

`compose.yml` startet standardmäßig nur Datenbank (`pgvector/pgvector:pg16`, Host-Port `127.0.0.1:5433`) und Redis (`redis:7-alpine`, Host-Port `127.0.0.1:6380`) jeweils mit Healthcheck:

```sh
export POSTGRES_PASSWORD='<starkes-passwort>'
docker compose up -d
```

Optional baut und startet das Profil `app` zusätzlich den NexusTower-Container (weiterhin lokal auf `127.0.0.1:4330` gebunden):

```sh
cp .env.example .env
# POSTGRES_PASSWORD, APP_DATABASE_URL, APP_REDIS_URL und NEXUS_SESSION_SECRET in .env setzen
docker compose --profile app up -d --build
```

Hinweis: In Containern setzt die Vorlage `NEXUS_HOST=0.0.0.0`, damit die lokale Port-Weiterleitung `127.0.0.1:4330:4330` greift. Ohne `NEXUS_REQUIRE_LOGIN=1` oder `NEXUS_TENANT_MODE=1` darf der Port niemals nach außen freigegeben werden.

## 4. Mandantenmodus (PostgreSQL + RLS + OIDC)

1. Leere PostgreSQL-Instanz mit `pgvector` bereitstellen und Migrationen anwenden (`db/migrations/001_tenant_foundation.sql` und `002_sprints_tenant.sql`, Details in [auth-tenant.md](auth-tenant.md)).
2. Eine eigene Runtime-Rolle ohne `SUPERUSER`/`BYPASSRLS` für `DATABASE_URL` verwenden.
3. Alle Pflichtvariablen setzen: `NEXUS_TENANT_MODE=1`, `NEXUS_TENANT_ID` (UUID), `DATABASE_URL`, `NEXUS_SESSION_SECRET` (mind. 32 Zeichen), `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI` und `OIDC_JWKS` (JSON-Array der gepinnten öffentlichen JWKs).
4. Optional einen lokalen Administrator mit `node apps/api/src/seedAdmin.ts` anlegen.
5. `npm run deploy:check` ausführen; bei fehlenden oder ungültigen Werten verweigert der Server den Start (Fail-Closed).

## 5. Reverse Proxy & systemd

Vorlagen liegen bereit unter:

- [`deploy/nginx.conf.example`](../deploy/nginx.conf.example) (TLS, `X-Accel-Buffering`/SSE, Sicherheitsheader)
- [`deploy/nexustower.service.example`](../deploy/nexustower.service.example) (gehärtete systemd-Unit)

Bei Betrieb hinter HTTPS muss `NEXUS_PUBLIC_ORIGIN=https://<deine-domain>` gesetzt sein, damit Host- und Origin-Prüfung sowie das `Secure`-Flag der Session-Cookies sauber greifen.

## 6. Render (kostenloser Tarif mit `*.onrender.com` & TLS)

Im Repo-Root liegt ein fertiger Blueprint ([`render.yaml`](../render.yaml)) für einen kostenlosen Webservice (`runtime: docker`, `plan: free`, Region `frankfurt`) mit verwaltetem TLS unter `https://<service>.onrender.com`, Healthcheck auf `/healthz` und einer kostenlosen PostgreSQL-16-Datenbank (`nexustower-db`, unterstützt `pgvector`, `ipAllowList: []` für rein internen Zugriff aus dem Render-Netzwerk). Die aktive Instanz läuft unter `https://nexustower-m6tf.onrender.com`.

- `RENDER_EXTERNAL_URL` wird vom Server automatisch als `https://`-Origin für Host-, Origin- und `Secure`-Cookie-Prüfung übernommen, wenn `NEXUS_PUBLIC_ORIGIN` leer ist.
- `NEXUS_SESSION_SECRET` erzeugt Render automatisch (`generateValue: true`). `NEXUS_ADMIN_EMAIL` und `NEXUS_ADMIN_PASSWORD` (mind. 12 Zeichen) werden beim ersten Deploy privat abgefragt (`sync: false`, nicht im Repo) und beim Serverstart idempotent über `seedAdminFromEnv()` angelegt.
- Bei `NEXUS_REQUIRE_LOGIN=1` liefert `GET /` (HTML) eine eingebaute Anmeldeseite (`401`), während alle `/api/tower/*`-Endpunkte strikt mit JSON-`401` geschützt bleiben.
- `maxShutdownDelaySeconds` wird im Render-Free-Tarif nicht unterstützt und ist daher in `render.yaml` bewusst nicht gesetzt.

### Wichtige Free-Tier-Grenzen bei Render

- **Ruhezustand & Laufzeit**: Free-Webservices schlafen nach 15 Minuten ohne Traffic ein (~1 Minute Kaltstart); 750 Instanzstunden/Monat inklusive, 512 MB RAM / 0,1 CPU.
- **Kein persistentes Dateisystem & kein SSH**: Lokale Dateien gehen beim Neustart verloren; SSH-Konsole und One-Off-Jobs stehen im Free-Tarif nicht bereit. Persistenz läuft deshalb über `nexustower-db`.
- **Free Postgres läuft nach 30 Tagen ab**: 1 GB Speicher (1 Free-Instanz pro Workspace), danach 14 Tage Karenzzeit vor Löschung. Für dauerhaften kostenlosen Betrieb ohne Ablauf kann die reine Offline-Demo (`dist/NexusTower.html`) alternativ als Render **Static Site** bereitgestellt werden (kein Server, keine Datenbank, kein Spin-Down).
- **Kein Docker-in-Docker & kein lokales Ollama**: F09-Container-Sandbox-Tests und lokale Modellausführung bleiben auf Render Free blockiert.

## 7. Android-Release-Build (extern signieren)

Die CI erzeugt ausschließlich kurzzeitig signierte Prüfkandidaten (`accept-source.yml`, keine Produktionssignatur). Für ein eigenes produktives Release werden außerhalb des Repos benötigt:

- JDK 17 oder 21 (`JAVA_HOME`)
- Android SDK 35 / Build Tools 35.0.0 (`ANDROID_HOME`)
- Privater Release-Keystore (`KEYSTORE`) und geschützte Passwortdatei (`PASSFILE`)

```sh
export ANDROID_HOME=/opt/android-sdk
export KEYSTORE=/sicherer/pfad/nexustower-release.p12
export PASSFILE=/sicherer/pfad/keystore.pass
export NEXUS_APK_OUTPUT=/sicherer/pfad/NexusTower-0.6.1.apk
bash apps/android/build.sh
```

## 8. Externe Angaben, die vom Betreiber noch bereitzustellen sind

| Bereich | Benötigt |
|---|---|
| Zielbetrieb | Zielserver/VM/Container-Host, Domain, TLS-Zertifikat (`NEXUS_PUBLIC_ORIGIN`) |
| Datenbank & Redis | Produktions-Passwörter, `DATABASE_URL` (eigene Nicht-Superuser-Rolle), `REDIS_URL` |
| Auth & Sitzungen | `NEXUS_SESSION_SECRET`, Admin-E-Mail/-Passwort, bei Mandantenmodus: `NEXUS_TENANT_ID` und OIDC-Zugangsdaten + gepinntes `OIDC_JWKS` |
| KI-Anbindung (optional) | Lokale Ollama-Instanz (`OLLAMA_MODEL`) oder ausdrücklich freigegebene Free-Tier-Keys (`OPENROUTER_API_KEY`, `GROQ_API_KEY`) |
| Android-Signatur | Privater Release-Keystore (`KEYSTORE`), `PASSFILE` und physische Geräteabnahme |
| Veröffentlichung | Entscheidung über GitHub Release (signierte APK) und optional GitHub Pages für `dist/NexusTower.html` |

F46 bleibt im Kernprodukt unverändert gesperrt; es erfolgt keine automatische Veröffentlichung.
