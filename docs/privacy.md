# Datenschutzerklärung (DSGVO-Vorlage) — NexusTower OS

> **Hinweis:** Diese Datei im öffentlichen Repository enthält bewusst **keine** personenbezogenen Kontaktdaten. Auf einer laufenden Instanz werden die Angaben der verantwortlichen Stelle über die Umgebungsvariablen `NEXUS_LEGAL_NAME`, `NEXUS_LEGAL_ADDRESS`, `NEXUS_LEGAL_EMAIL` und optional `NEXUS_LEGAL_PHONE` bereitgestellt und unter `GET /privacy` (Alias `GET /datenschutz`) angezeigt.

## 1. Verantwortliche Stelle

- Name / Betreiber: `${NEXUS_LEGAL_NAME}`
- Ladungsfähige Anschrift: `${NEXUS_LEGAL_ADDRESS}`
- E-Mail: `${NEXUS_LEGAL_EMAIL}`
- Telefon (optional): `${NEXUS_LEGAL_PHONE}`

## 2. Tatsächlich verarbeitete Daten und Zweck

NexusTower OS verarbeitet nur Daten, die für Anmeldung, Betrieb und Nachvollziehbarkeit von Läufen technisch erforderlich sind:

1. **Kontodaten & Rollen:** E-Mail-Adresse (im lokalen Admin-Modus) bzw. verifizierte OIDC-Identität (`issuer`, `subject`) und Rolle (`owner`, `editor`, `viewer`) in der Datenbanktabelle `admin_accounts` / Mitgliedschaftstabellen.
2. **Passwort-Speicherung:** Passwörter werden niemals im Klartext abgelegt, sondern ausschließlich als zufällig gesalzener **`scrypt`-Hash** (`N=16384`, `r=8`, `p=1`, Schlüssellänge 64 Bytes, vgl. `apps/api/src/localAuth.ts`).
3. **Sitzungs-Cookie (`nexus_session`):** Technisch notwendiges, HMAC-SHA-256-signiertes Sitzungs-Cookie (`HttpOnly; Path=/; SameSite=Lax; Max-Age=28800`, über HTTPS zusätzlich `Secure`). Es speichert keine Tracking-Profile und endet spätestens nach 8 Stunden, bei `POST /auth/logout` oder einem Server-Neustart.
4. **Missbrauchsschutz (Login-Throttling):** Fehlgeschlagene Anmeldeversuche werden temporär im Arbeitsspeicher gezählt (Sperrfenster nach 5 Fehlversuchen für 15 Minuten).
5. **Anwendungs- und Laufdaten:** Checkpoints, Ereignisprotokolle, Outbox-Einträge und konfigurierte Projektdaten in PostgreSQL (lokal alternativ PGlite).
6. **Technische Verbindungslogs:** Beim Aufruf der gehosteten Web-Instanz verarbeitet der Hosting-Anbieter technische Zugriffsdaten (z. B. IP-Adresse, Zeitstempel, HTTP-Statuscode) zur Auslieferung, Stabilität und Abwehr von Störungen.

## 3. Cookies, Tracking und mobile App

- Es werden **keine** Werbe-Tracker, **keine** Analyse-/Marketing-Cookies und **keine** externen Tracking- oder Font-CDNs auf den Anmelde- und Rechtsseiten eingesetzt.
- Die Android-App (`de.niknight.nexustower.rel062`) setzt `android:allowBackup="false"` und `android:usesCleartextTraffic="false"` (keine automatische Cloud-Sicherung der App-Daten, kein unverschlüsselter HTTP-Verkehr).

## 4. Hosting und Rechtsgrundlagen

- **Hosting-Standort:** Render (Webservice und PostgreSQL-16-Datenbank in der Region **Frankfurt**, TLS-Verschlüsselung).
- **Rechtsgrundlagen:** Art. 6 Abs. 1 lit. b DSGVO (Bereitstellung der angeforderten Funktion/Anmeldung) und Art. 6 Abs. 1 lit. f DSGVO (technische Sicherheit, Missbrauchsschutz und Betrieb).
- **Kostenlose Datenbank-Instanz:** Die aktuell genutzte Free-Tier-PostgreSQL-Instanz `nexustower-db-m6tf` ist zeitlich befristet (Ablauf `28.01.2027`). Das Backup- und Migrationsverfahren ist unter `docs/runbooks/nexustower-db-m6tf-migration.md` dokumentiert.

## 5. Speicherdauer

- Sitzungs-Cookies (`nexus_session`): bis zu 8 Stunden bzw. bis zur Abmeldung.
- Konten, Checkpoints und Projektdaten: bis zur Löschung durch die verantwortliche Stelle.
- Lokale Backups: werden gemäß Runbook ausschließlich verschlüsselt und außerhalb von Git gespeichert.

## 6. Rechte der betroffenen Personen

Betroffene Personen haben nach der DSGVO insbesondere das Recht auf:

- **Auskunft** (Art. 15 DSGVO)
- **Berichtigung** (Art. 16 DSGVO)
- **Löschung** (Art. 17 DSGVO)
- **Einschränkung der Verarbeitung** (Art. 18 DSGVO)
- **Datenübertragbarkeit** (Art. 20 DSGVO)
- **Widerspruch** (Art. 21 DSGVO)
- **Beschwerde bei einer Datenschutz-Aufsichtsbehörde** (Art. 77 DSGVO)

Anfragen sind an die über `NEXUS_LEGAL_EMAIL` bzw. `NEXUS_LEGAL_ADDRESS` hinterlegte Stelle zu richten.

## 7. Öffentliche Bereitstellung prüfen

Vor einer breiten öffentlichen Nutzung muss der Betreiber die 4 Umgebungsvariablen (`NEXUS_LEGAL_NAME`, `NEXUS_LEGAL_ADDRESS`, `NEXUS_LEGAL_EMAIL`, optional `NEXUS_LEGAL_PHONE`) in der Laufzeitumgebung (z. B. Render Dashboard) setzen und diesen Text bei Bedarf rechtlich gegenprüfen.
