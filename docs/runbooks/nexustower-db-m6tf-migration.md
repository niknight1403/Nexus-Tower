# Runbook: Backup & Migration `nexustower-db-m6tf`

- **Auslöser / Termin:** Kostenlose Render-PostgreSQL-16-Instanz `nexustower-db-m6tf` (`dpg-dcq35pcipgvc73cs0pa0-a`, Region `frankfurt`, `plan: free`) läuft am **28.01.2027** ab (danach 14 Tage Karenzzeit vor endgültiger Löschung).
- **Empfohlener Runbook-Check / Erinnerung:** **Dienstag, 26.01.2027, 09:00 Uhr MEZ** (48 Stunden Puffer vor Ablauf).
- **Hinweis zur Alt-DB:** Die bereits abgelaufene Datenbank `autonomagent-vision-db` bleibt unberührt, bis der Betreiber sie ausdrücklich freigibt oder löscht.
- **Sicherheit:** Keine echten Connection-Strings, Dumps oder Passwörter in Git einchecken (`backups/`, `*.dump` und `*.dump.sha256` stehen in `.gitignore`).

## Voraussetzungen

- Lokale Shell mit `pg_dump`, `pg_dumpall`, `pg_restore`, `psql`, `sha256sum` (PostgreSQL Client Tools ≥ 16).
- `NEXUSTOWER_SOURCE_DATABASE_URL`: Externe/temporär freigegebene Verbindungs-URL der Quell-DB `nexustower-db-m6tf` (Achtung: aktuell ist `ipAllowList: []` gesetzt — nur für das Wartungsfenster die eigene IP freigeben und danach wieder entfernen!).
- `NEXUSTOWER_TARGET_DATABASE_URL`: Verbindungs-URL der Ziel-DB (z. B. Neon, Hetzner-Postgres oder neue PostgreSQL-16-Instanz mit `pgvector`).
- Hinweis: Die URLs ausschließlich als Umgebungsvariablen in der Shell setzen (`read -rs`), niemals in Dateien im Repository speichern.

## 1. Backup, Restore-Test & Row-Count-Gegenprobe

Empfohlen über das wiederverwendbare Skript `scripts/db-backup-and-verify.sh` (erzwingt `umask 077`, lehnt Pfade außerhalb des gitignorierten Ordners `backups/` ab und loggt niemals Verbindungs-URLs oder Passwörter):

```bash
# Vorabprüfung ohne DB-Zugriff:
bash scripts/db-backup-and-verify.sh --dry-run
bash scripts/db-backup-and-verify.sh --self-test

# Wartungsfenster (URLs per read -rs setzen, niemals in Dateien speichern):
bash scripts/db-backup-and-verify.sh --backup --restore-verify --encrypt
```

Manuelle Einzelbefehle (entsprechen dem Skript-Ablauf):

```bash
mkdir -p backups
TS="$(date -u +%Y%m%dT%H%M%SZ)"

# 1. Konsistentes Backup (Custom-Format + Globals/Roles falls erlaubt)
pg_dump "$NEXUSTOWER_SOURCE_DATABASE_URL" --format=custom --no-owner --no-acl -f "backups/nexustower-db-m6tf_${TS}.dump"
pg_dumpall "$NEXUSTOWER_SOURCE_DATABASE_URL" --roles-only --no-role-passwords -f "backups/nexustower-db-m6tf_roles_${TS}.sql" || true
sha256sum "backups/nexustower-db-m6tf_${TS}.dump" > "backups/nexustower-db-m6tf_${TS}.dump.sha256"

# 2. Restore-Test auf Ziel-DB (z. B. Neon/Hetzner-Postgres)
pg_restore --dbname="$NEXUSTOWER_TARGET_DATABASE_URL" --clean --if-exists --no-owner --no-acl "backups/nexustower-db-m6tf_${TS}.dump"

# 3. Migrations- & Row-Count-Gegenprobe
psql "$NEXUSTOWER_SOURCE_DATABASE_URL" -c "\dt" -c "SELECT table_name, (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int AS row_estimate FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name;"
```

Gegenprobe auf der Ziel-DB identisch ausführen und Tabellenzahlen sowie Schema vergleichen:

```bash
psql "$NEXUSTOWER_TARGET_DATABASE_URL" -c "\dt" -c "SELECT table_name, (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int AS row_estimate FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name;"
```

Falls Mandantenmodus (`NEXUS_TENANT_MODE=1`) genutzt wird, zusätzlich sicherstellen, dass `pgvector` installiert ist und die Migrationen `db/migrations/001_tenant_foundation.sql` sowie `db/migrations/002_sprints_tenant.sql` auf der Ziel-DB angewendet wurden.

## 2. Cutover auf die Ziel-DB

1. **Umgebungsvariablen umstellen:** Im Render-Webservice `nexustower-m6tf` (`srv-dcq36f4ipgvc73cs2r40`) bzw. beim Ziel-Hoster `DATABASE_URL` auf die neue Ziel-DB aktualisieren (ggf. auch `render.yaml` synchronisieren, falls dauerhaft umgezogen wird). Bei Render-Blueprints mit `autoSync` keine Klartext-URL ins Repo committen (`sync: false` oder Secret-Dashboard).
2. **Neu starten / Deploy abwarten:** Auf Status `live` warten.
3. **Smoke-Check fahren:**
   - `curl -fsS https://nexustower-m6tf.onrender.com/healthz` → erwartet `200`, `{"ok":true,...,"version":"0.6.2"}` (bzw. aktuelle Version).
   - Unauthentifizierter Zugriff auf `/api/tower/state` → erwartet `401`.
   - Admin-Login (`POST /auth/local/login`) → erwartet `200` und `nexus_session` (`HttpOnly; Secure; SameSite=Lax`).
   - Authentifizierter Aufruf `/api/tower/capabilities`, `/api/tower/state` und SSE `/api/tower/events/stream` → erwartet `200`.
4. **IP-Allowlist zurücksetzen:** Temporär freigegebene IP auf der alten Quell-DB wieder entfernen (`ipAllowList: []`).
5. **Backup extern & verschlüsselt ablegen (nicht in Git!):**
   ```bash
   gpg --symmetric --cipher-algo AES256 "backups/nexustower-db-m6tf_${TS}.dump"
   # Alternativ: age -p -o "backups/nexustower-db-m6tf_${TS}.dump.age" "backups/nexustower-db-m6tf_${TS}.dump"
   sha256sum -c "backups/nexustower-db-m6tf_${TS}.dump.sha256"
   ```
   Die verschlüsselte Datei samt `.sha256` außerhalb des Repos sichern (z. B. privater Cloud-Speicher / verschlüsseltes Laufwerk) und anschließend den unverschlüsselten Dump lokal löschen.

## 3. Rollback

- Solange die Quell-DB vor dem **28.01.2027** noch aktiv ist, kann `DATABASE_URL` jederzeit auf `nexustower-db-m6tf` zurückgestellt und der Webservice neu gestartet werden.
- Nach dem **28.01.2027** dient das verschlüsselte `*.dump`-Archiv zur Wiederherstellung auf einer beliebigen PostgreSQL-16-Instanz.
