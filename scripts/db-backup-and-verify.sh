#!/usr/bin/env bash
set -euo pipefail
umask 077

# Wiederverwendbares Backup-, Restore-Verify- und Verschlüsselungsskript für PostgreSQL 16
# (z. B. Render-Instanz nexustower-db-m6tf, Ablauf 28.01.2027, ipAllowList bleibt []).
#
# Sicherheitsregeln:
# - Liest Verbindungs-URLs ausschließlich aus Umgebungsvariablen:
#     NEXUSTOWER_SOURCE_DATABASE_URL
#     NEXUSTOWER_TARGET_DATABASE_URL (nur für --restore-verify)
# - Gibt niemals Verbindungs-URLs, Passwörter oder Dump-Inhalte in Logs aus.
# - Akzeptiert Ausgabepfade ausschließlich innerhalb des gitignorierten backups/-Ordners.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ALLOWED_DIR="$REPO_ROOT/backups"

DO_BACKUP=0
DO_RESTORE_VERIFY=0
DO_ENCRYPT=0
DO_DRY_RUN=0
DO_SELF_TEST=0
DUMP_FILE=""
OUT_DIR="$ALLOWED_DIR"
ENCRYPT_TOOL="auto"

usage() {
  cat <<'EOF'
Verwendung:
  scripts/db-backup-and-verify.sh [OPTIONEN]

Optionen:
  --backup             Erzeugt Custom-Format-Dump, Rollen-Export (falls erlaubt) und SHA-256-Prüfsumme.
  --restore-verify     Stellt den Dump in NEXUSTOWER_TARGET_DATABASE_URL wieder her und vergleicht
                       Tabellenliste sowie exakte count(*)-Zeilenzahlen zwischen Quelle und Ziel.
  --encrypt            Verschlüsselt den Dump mit gpg (AES-256) oder age und erstellt eine .sha256-Datei.
  --encrypt-tool NAME  auto | gpg | age (Standard: auto)
  --dump-file PFAD     Bestehende Dump-Datei (muss innerhalb von backups/ liegen).
  --out-dir PFAD       Zielverzeichnis innerhalb von backups/ (Standard: <repo>/backups).
  --dry-run            Prüft Parameter, Pfade und benötigte Tools ohne DB-Zugriff oder Dateien zu schreiben.
  --self-test          Führt lokale Schutz-, Pfad-, Env- und (falls gpg vorhanden) Verschlüsselungs-Tests aus.
  -h, --help           Zeigt diese Hilfe an.

Umgebungsvariablen:
  NEXUSTOWER_SOURCE_DATABASE_URL   Quell-DB-URL (für --backup und Tabellenvergleich bei --restore-verify)
  NEXUSTOWER_TARGET_DATABASE_URL   Ziel-DB-URL (für --restore-verify)
EOF
}

die() {
  echo "ERROR: $*" >&2
  exit 1
}

resolve_path() {
  python3 - "$1" <<'PY'
import os, sys
print(os.path.realpath(os.path.abspath(sys.argv[1])))
PY
}

assert_in_backups_dir() {
  local target_raw="$1"
  local label="$2"
  local target allowed
  allowed="$(resolve_path "$ALLOWED_DIR")"
  target="$(resolve_path "$target_raw")"
  if [[ "$target" != "$allowed" && "$target" != "$allowed/"* ]]; then
    die "$label liegt außerhalb des gitignorierten Verzeichnisses backups/ (abgelehnt): $target_raw"
  fi
  if command -v git >/dev/null 2>&1 && git -C "$REPO_ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    local rel
    rel="$(python3 -c 'import os,sys; print(os.path.relpath(sys.argv[1], sys.argv[2]))' "$target" "$(resolve_path "$REPO_ROOT")")"
    if ! git -C "$REPO_ROOT" check-ignore -q -- "$rel" && ! git -C "$REPO_ROOT" check-ignore -q -- "backups/"; then
      die "$label ist nicht durch .gitignore geschützt: $rel"
    fi
  fi
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Benötigtes Werkzeug nicht gefunden: $1"
}

validate_env_url() {
  local var_name="$1"
  local val="${!var_name:-}"
  if [[ -z "$val" ]]; then
    die "Umgebungsvariable $var_name ist nicht gesetzt (URL niemals als CLI-Argument übergeben)."
  fi
  case "$val" in
    postgres://*|postgresql://*) ;;
    *) die "Umgebungsvariable $var_name muss mit postgres:// oder postgresql:// beginnen." ;;
  esac
}

table_counts() {
  local var_name="$1"
  local url="${!var_name}"
  psql "$url" -v ON_ERROR_STOP=1 -At -F '|' -c "
    SELECT table_name,
           (xpath('/row/cnt/text()',
                  query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, ''))
           )[1]::text::bigint AS row_count
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name;
  "
}

pick_encrypt_tool() {
  case "$ENCRYPT_TOOL" in
    auto)
      if command -v gpg >/dev/null 2>&1; then
        echo "gpg"
      elif command -v age >/dev/null 2>&1; then
        echo "age"
      else
        die "Weder gpg noch age gefunden (für --encrypt erforderlich)."
      fi
      ;;
    gpg|age)
      require_cmd "$ENCRYPT_TOOL"
      echo "$ENCRYPT_TOOL"
      ;;
    *)
      die "Ungültiges --encrypt-tool: $ENCRYPT_TOOL (erlaubt: auto, gpg, age)"
      ;;
  esac
}

run_self_test() {
  echo "=== Self-Test: scripts/db-backup-and-verify.sh ==="
  local tmp_bad="/tmp/nexustower-outside-backups-test.dump"
  if (assert_in_backups_dir "$tmp_bad" "test-pfad") >/dev/null 2>&1; then
    die "Self-Test fehlgeschlagen: Pfad außerhalb backups/ wurde nicht abgelehnt."
  fi
  echo "OK: Pfad außerhalb backups/ wird abgelehnt."

  assert_in_backups_dir "$ALLOWED_DIR/selftest.dump" "test-pfad-innen"
  echo "OK: Pfad innerhalb des gitignorierten backups/-Verzeichnisses akzeptiert."

  local fake_secret="postgresql://user:supersecret@example.invalid:5432/db"
  local err_out
  err_out="$(env -u NEXUSTOWER_SOURCE_DATABASE_URL bash "$0" --backup 2>&1 || true)"
  if [[ "$err_out" != *"NEXUSTOWER_SOURCE_DATABASE_URL"* ]]; then
    die "Self-Test fehlgeschlagen: fehlende Env-Var nicht sauber gemeldet."
  fi
  if [[ "$err_out" == *"$fake_secret"* ]]; then
    die "Self-Test fehlgeschlagen: Secret-Leak entdeckt."
  fi
  echo "OK: Fehlende Env-Var wird sauber und ohne URL-Ausgabe abgelehnt."

  local bad_out
  bad_out="$(NEXUSTOWER_SOURCE_DATABASE_URL="https://invalid.example/secretvalue" bash "$0" --backup 2>&1 || true)"
  if [[ "$bad_out" == *"secretvalue"* ]]; then
    die "Self-Test fehlgeschlagen: ungültige URL wurde im Fehlertext ausgegeben."
  fi
  echo "OK: Ungültiges URL-Schema wird ohne URL-Ausgabe abgelehnt."

  for c in pg_dump pg_dumpall pg_restore psql sha256sum; do
    if command -v "$c" >/dev/null 2>&1; then
      echo "OK: Tool verfügbar: $c"
    else
      echo "WARN: Tool fehlt: $c"
    fi
  done

  if command -v gpg >/dev/null 2>&1; then
    local test_dir pass_file plain_file enc_file dec_file
    test_dir="$(mktemp -d "$ALLOWED_DIR/.selftest.XXXXXX")"
    trap 'rm -rf "$test_dir"' RETURN
    pass_file="$test_dir/pass"
    plain_file="$test_dir/sample.dump"
    enc_file="$test_dir/sample.dump.gpg"
    dec_file="$test_dir/sample.dec.dump"
    printf 'selftest-%s' "$(date +%s)" > "$pass_file"
    printf 'nexustower-selftest-payload\n' > "$plain_file"
    sha256sum "$plain_file" > "$plain_file.sha256"
    gpg --batch --yes --pinentry-mode loopback --passphrase-file "$pass_file" \
      --symmetric --cipher-algo AES256 -o "$enc_file" "$plain_file"
    gpg --batch --yes --pinentry-mode loopback --passphrase-file "$pass_file" \
      --decrypt -o "$dec_file" "$enc_file"
    cmp "$plain_file" "$dec_file"
    sha256sum -c "$plain_file.sha256" >/dev/null
    rm -rf "$test_dir"
    trap - RETURN
    echo "OK: GPG-AES256-Verschlüsselungs- und Entschlüsselungs-Roundtrip samt SHA-256 erfolgreich."
  else
    echo "WARN: gpg nicht verfügbar — Verschlüsselungs-Roundtrip übersprungen."
  fi

  if [[ -d "$ALLOWED_DIR" ]]; then
    rmdir "$ALLOWED_DIR" 2>/dev/null || true
  fi
  echo "SELF-TEST BESTANDEN"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup) DO_BACKUP=1; shift ;;
    --restore-verify) DO_RESTORE_VERIFY=1; shift ;;
    --encrypt) DO_ENCRYPT=1; shift ;;
    --encrypt-tool) [[ $# -ge 2 ]] || die "--encrypt-tool benötigt ein Argument"; ENCRYPT_TOOL="$2"; shift 2 ;;
    --dump-file) [[ $# -ge 2 ]] || die "--dump-file benötigt einen Pfad"; DUMP_FILE="$2"; shift 2 ;;
    --out-dir) [[ $# -ge 2 ]] || die "--out-dir benötigt ein Verzeichnis"; OUT_DIR="$2"; shift 2 ;;
    --dry-run) DO_DRY_RUN=1; shift ;;
    --self-test) DO_SELF_TEST=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unbekannte Option: $1 (siehe --help)" ;;
  esac
done

if (( DO_SELF_TEST == 1 )); then
  run_self_test
  exit 0
fi

if (( DO_BACKUP == 0 && DO_RESTORE_VERIFY == 0 && DO_ENCRYPT == 0 )); then
  if (( DO_DRY_RUN == 1 )); then
    DO_BACKUP=1
    DO_RESTORE_VERIFY=1
    DO_ENCRYPT=1
  else
    usage
    exit 2
  fi
fi

assert_in_backups_dir "$OUT_DIR" "--out-dir"
if [[ -n "$DUMP_FILE" ]]; then
  assert_in_backups_dir "$DUMP_FILE" "--dump-file"
fi

if (( DO_DRY_RUN == 1 )); then
  echo "=== DRY-RUN: scripts/db-backup-and-verify.sh ==="
  echo "OUT_DIR=$OUT_DIR (innerhalb gitignoriertem backups/)"
  [[ -n "$DUMP_FILE" ]] && echo "DUMP_FILE=$DUMP_FILE"
  echo "MODI: backup=$DO_BACKUP restore_verify=$DO_RESTORE_VERIFY encrypt=$DO_ENCRYPT encrypt_tool=$ENCRYPT_TOOL"
  for c in pg_dump pg_dumpall pg_restore psql sha256sum; do
    if command -v "$c" >/dev/null 2>&1; then
      echo "TOOL $c=OK"
    else
      echo "TOOL $c=MISSING"
    fi
  done
  if (( DO_ENCRYPT == 1 )); then
    echo "TOOL encrypt=$(pick_encrypt_tool)"
  fi
  echo "ENV NEXUSTOWER_SOURCE_DATABASE_URL=$([[ -n "${NEXUSTOWER_SOURCE_DATABASE_URL:-}" ]] && echo set || echo unset)"
  echo "ENV NEXUSTOWER_TARGET_DATABASE_URL=$([[ -n "${NEXUSTOWER_TARGET_DATABASE_URL:-}" ]] && echo set || echo unset)"
  echo "HINWEIS: Keine DB-Verbindung hergestellt und keine Dateien geschrieben."
  exit 0
fi

mkdir -p "$OUT_DIR"
TS="$(date -u +%Y%m%dT%H%M%SZ)"

if (( DO_BACKUP == 1 )); then
  require_cmd pg_dump
  require_cmd pg_dumpall
  require_cmd sha256sum
  validate_env_url NEXUSTOWER_SOURCE_DATABASE_URL
  DUMP_FILE="$OUT_DIR/nexustower-db-m6tf_${TS}.dump"
  ROLES_FILE="$OUT_DIR/nexustower-db-m6tf_roles_${TS}.sql"
  echo "Starte konsistentes Backup -> $DUMP_FILE"
  pg_dump "$NEXUSTOWER_SOURCE_DATABASE_URL" --format=custom --no-owner --no-acl -f "$DUMP_FILE"
  if ! pg_dumpall "$NEXUSTOWER_SOURCE_DATABASE_URL" --roles-only --no-role-passwords -f "$ROLES_FILE"; then
    echo "WARN: Rollen-Export nicht erlaubt oder fehlgeschlagen (bei Managed-DBs oft üblich)."
    rm -f "$ROLES_FILE"
  fi
  (cd "$(dirname "$DUMP_FILE")" && sha256sum "$(basename "$DUMP_FILE")" > "$(basename "$DUMP_FILE").sha256")
  DUMP_SIZE="$(stat -c '%s' "$DUMP_FILE")"
  echo "OK: Backup erstellt ($DUMP_SIZE Bytes) + Prüfsumme $DUMP_FILE.sha256"
fi

if [[ -z "$DUMP_FILE" ]]; then
  DUMP_FILE="$(ls -1t "$OUT_DIR"/*.dump 2>/dev/null | head -n1 || true)"
fi
[[ -n "$DUMP_FILE" && -f "$DUMP_FILE" ]] || die "Keine Dump-Datei gefunden (erst --backup ausführen oder --dump-file angeben)."
assert_in_backups_dir "$DUMP_FILE" "Dump-Datei"

if (( DO_RESTORE_VERIFY == 1 )); then
  require_cmd pg_restore
  require_cmd psql
  require_cmd sha256sum
  validate_env_url NEXUSTOWER_SOURCE_DATABASE_URL
  validate_env_url NEXUSTOWER_TARGET_DATABASE_URL
  if [[ -f "$DUMP_FILE.sha256" ]]; then
    (cd "$(dirname "$DUMP_FILE")" && sha256sum -c "$(basename "$DUMP_FILE").sha256")
  fi
  echo "Starte Restore-Test auf Ziel-DB (URL wird nicht geloggt) ..."
  pg_restore --dbname="$NEXUSTOWER_TARGET_DATABASE_URL" --clean --if-exists --no-owner --no-acl "$DUMP_FILE"
  SRC_COUNTS="$(table_counts NEXUSTOWER_SOURCE_DATABASE_URL)"
  DST_COUNTS="$(table_counts NEXUSTOWER_TARGET_DATABASE_URL)"
  echo "=== Tabellenvergleich (Tabelle|Zeilen) ==="
  diff_tmp="$(mktemp "$OUT_DIR/.verify.XXXXXX")"
  trap 'rm -f "$diff_tmp"' EXIT
  if ! diff -u <(printf '%s\n' "$SRC_COUNTS") <(printf '%s\n' "$DST_COUNTS") > "$diff_tmp"; then
    echo "Abweichung zwischen Quell- und Ziel-DB:"
    cat "$diff_tmp"
    die "Restore-Verify fehlgeschlagen: Tabellenliste oder Zeilenzahlen stimmen nicht überein."
  fi
  rm -f "$diff_tmp"
  trap - EXIT
  TABLE_TOTAL="$(printf '%s\n' "$SRC_COUNTS" | sed '/^$/d' | wc -l)"
  echo "OK: Restore-Verify bestanden ($TABLE_TOTAL Tabellen exakt identisch)."
fi

if (( DO_ENCRYPT == 1 )); then
  require_cmd sha256sum
  TOOL="$(pick_encrypt_tool)"
  if [[ "$TOOL" == "gpg" ]]; then
    ENC_FILE="${DUMP_FILE}.gpg"
    echo "Verschlüssele Dump mit GPG (AES-256) -> $ENC_FILE"
    gpg --symmetric --cipher-algo AES256 -o "$ENC_FILE" "$DUMP_FILE"
  else
    ENC_FILE="${DUMP_FILE}.age"
    echo "Verschlüssele Dump mit age -> $ENC_FILE"
    age -p -o "$ENC_FILE" "$DUMP_FILE"
  fi
  (cd "$(dirname "$ENC_FILE")" && sha256sum "$(basename "$ENC_FILE")" > "$(basename "$ENC_FILE").sha256")
  echo "OK: Verschlüsseltes Backup erstellt: $ENC_FILE (+ .sha256)"
  echo "HINWEIS: Nach externer Sicherung den unverschlüsselten Dump lokal entfernen: rm -f \"$DUMP_FILE\""
fi
