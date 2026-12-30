# Android Release-Signatur, Physische Geräteabnahme & F46-Status

Stand: **`v0.6.2-signed`** (reguläres Release auf Commit `4cb4fca`, Workflow-Lauf `52654497269`). Die aktuelle APK `NexusTower-0.6.2.apk` (`de.niknight.nexustower.rel062`, `versionCode 10`, SHA-256 `8bd07774d117e7b637ffe77f4cff6a006f455be3645e9f1bf5fbd86bcfc1c5e0`) ist mit dem **eigenen privaten 4096-Bit-RSA-Keystore** signiert (`v2`/`v3`, gültig `30.12.2026` – `17.05.2054`, Zertifikat-SHA-256 `A2:35:2F:88:99:5F:BE:B9:89:32:81:16:97:8E:BE:69:CF:05:CE:4D:9D:F1:EF:A4:6C:30:78:F5:87:0D:E2:02`). Das ältere Pre-Release `v0.6.2` (`779266c`) nutzt weiterhin das CI-Testzertifikat (gültig bis **29.01.2027**).

## Automatisierte Prüfung vs. physische Geräteabnahme

- **Automatisiert erledigt:** CI-Checks (`verify`, `emulator` Android 35 SwiftShader), `apksigner verify` (`v2`/`v3`), `keytool -printcert`-Fingerprint-Abgleich, `assets/index.html == dist/NexusTower.html`, `SHA256SUMS` und Signatur-Trennung über `.github/workflows/release-apk.yml` (`production-secret`).
- **Weiterhin manuell auf echtem Smartphone offen:** Die vollständige Checkliste in Abschnitt 3 (kein Emulator-Lauf ersetzt die physische Geräteabnahme).

## 1. Privaten Release-Keystore lokal in Termux erzeugen

Der Keystore und die Passwörter dürfen **niemals** in das Git-Repository committet werden (`*.jks`, `*.keystore`, `*.p12`, `*.pass` sind in `.gitignore` gesperrt).

```bash
# In Termux (JDK/keytool installieren, falls noch nicht vorhanden: pkg install openjdk-17)
keytool -genkeypair -v -keystore release.jks -alias <alias> -keyalg RSA -keysize 4096 -validity 10000

# Base64-Export für GitHub Secret ANDROID_KEYSTORE_BASE64 (eine Zeile ohne Umbrüche)
base64 -w 0 release.jks
# Fallback (z. B. falls -w 0 nicht verfügbar ist):
base64 < release.jks | tr -d '\n'
```

**Sicherungspflicht:** `release.jks`, `<alias>`, Keystore-Passwort und Key-Passwort sofort offline/verschlüsselt in einem Passwortmanager sichern. Bei Verlust sind spätere In-Place-Updates unter derselben Signatur nicht mehr möglich.

## 2. GitHub-Secrets für `workflow_dispatch` hinterlegen

In GitHub unter *Settings → Secrets and variables → Actions* exakt diese 4 Repository-Secrets anlegen:

| Secret | Inhalt |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Einzeilige Base64-Ausgabe von `release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | Store-Passwort des Keystores |
| `ANDROID_KEY_ALIAS` | Verwendeter `<alias>` |
| `ANDROID_KEY_PASSWORD` | Key-Passwort des Alias (kann identisch zum Store-Passwort sein) |

Danach kann der Workflow `.github/workflows/release-apk.yml` manuell (`workflow_dispatch`) gestartet werden:
- `signing_mode: ci-ephemeral` → nur unverbindlicher Testkandidat (30-Tage-Testzertifikat, Ablaufwarnung aktiv).
- `signing_mode: production-secret` → bricht fail-closed ab, sobald auch nur eines der 4 Secrets fehlt; baut und prüft die produktiv signierte APK, warnt bei Restlaufzeit `< 365` Tage und verhindert jeden Fallback auf den CI-Testschlüssel.
- Der Workflow läuft mit `permissions: contents: read` und erstellt **kein** automatisches GitHub-Release.

## 3. Checkliste: Physische Smartphone-Abnahme

Auf einem echten Android-Gerät (mind. Android 8 / API 26, empfohlen Android 13–15) prüfen und kurz dokumentieren:

- [ ] **Clean Install:** Neue APK (`de.niknight.nexustower.rel062` bzw. Folgerelease) per `adb install` oder lokalem Datei-Installer installieren; App-Label `NexusTower 0.6.2` und Icon prüfen.
- [ ] **Signatur- & Upgrade-Verhalten:**
  - Parallelinstallation neben `0.5.1-preview` (`de.niknight.nexustower.preview`) und `0.6.1` (`de.niknight.nexustower.rel061`) prüfen — ältere Paket-IDs bleiben unverändert erhalten.
  - Beim **Wechsel von CI-Testzertifikat → eigenem Release-Keystore** (gleiche Paket-ID): Android lehnt ein direktes In-Place-Upgrade erwartungsgemäß ab (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`). Vorherige Test-App deinstallieren oder neue Paket-ID/Release-Reihe nutzen.
  - Mit **identischem Release-Keystore**: In-Place-Upgrade auf höhere `versionCode` ohne Datenverlust verifizieren.
- [ ] **Cold Start & UI (Aurora-Glass):** Startzeit messen, 3D-Glasturm (`GlassTower3D`), 5 Callouts, Pill-Navigation, 5-Tab-Bottom-Dock, horizontaler Überlauf (`0 px`), sowie Etagen-Zoom auf `F46` (zeigt weiterhin `Gesperrt`) testen.
- [ ] **Audio / Netzwerk / Offline:**
  - Offline-Start (Flugmodus): WebView lädt lokales `assets/index.html` ohne weiße Seite oder Absturz.
  - Online-Verbindung (WLAN & Mobilfunk): HTTPS-Login auf `https://nexustower-m6tf.onrender.com`, SSE-Status (`API VERBUNDEN`), App-Wechsel in den Hintergrund und Rückkehr prüfen.
  - Ggf. Medien-/Audio-Rückmeldungen im Browser/System prüfen (kein unerwünschter Absturz, keine blockierte Audio-Session).
- [ ] **USB-Sitzung (optional):** `node apps/android/connect.mjs` → `API VERBUNDEN` und sauberes Beenden (`Strg+C`).
- [ ] **Crash- & Runtime-Logs:** Während und nach der Prüfung `adb logcat -b crash -d` sowie `adb logcat -d | grep -iE "nexustower|chromium|FATAL|SIGSEGV"` auf Fehler prüfen.

## 4. `F46-Guard`-Status (bewusst gesperrt)

- **Aktueller Status:** **`LOCKED` (gesperrt)**. Es existiert **kein** separater Workflow `gates.yml` oder `f46-guard.yml`; die Sperre wird direkt im Kernprodukt erzwungen:
  - `apps/api/src/releaseEngine.ts` (Jede nicht beobachtete Prüfung ist `UNKNOWN` und blockiert genauso wie `FAIL`; gefundene `*.jks`/`*.keystore` im Repo setzen `SECURITY=FAIL`; Freigabe erfordert zusätzlich eine benannte `approvedBy`-Person.)
  - `packages/floor-engine/src/floors.json` (Etage `F46`, Rolle `ReleaseGateAgent`).
- **Noch fehlende manuelle Freigabekriterien vor einem echten Produktions-Release:**
  1. ~~Signatur mit eigenem privatem Release-Keystore (`production-secret`, gültig > 365 Tage)~~ — **erledigt** (`v0.6.2-signed`, gültig bis `17.05.2054`).
  2. Vollständig abgehakte physische Smartphone-Abnahme (Abschnitt 3) ohne offene Crash-Logs — **offen**.
  3. Verifizierte `BUILD`-, `TESTS`-, `SECURITY`-, `MOBILE`-, `PRIVACY`- (Routen `/privacy`, `/datenschutz`, `/impressum` vorhanden; echte `NEXUS_LEGAL_*`-Daten in Render pflegen), `ROLLBACK`- (siehe `scripts/db-backup-and-verify.sh` + DB-Runbook) und ggf. `COMMERCE`-Nachweise.
  4. Ausdrückliche menschliche Freigabe (`approvedBy`) durch den Projektinhaber — keine automatische Freigabe durch CI oder Agenten.
