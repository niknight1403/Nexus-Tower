# Impressum (Vorlage gemäß § 5 DDG) — NexusTower OS

> **Hinweis:** Diese Vorlage im öffentlichen Repository enthält bewusst **keine** persönlichen Namen, Postanschriften, Telefonnummern oder privaten E-Mail-Adressen und **keine** Platzhalter mit erfundenen Personen. Auf einer laufenden Instanz werden die Angaben über Umgebungsvariablen bereitgestellt und unter `GET /impressum` ausgeliefert.

## Angaben gemäß § 5 Digitale-Dienste-Gesetz (DDG)

- **Name / Betreiber:** `${NEXUS_LEGAL_NAME}`
- **Ladungsfähige Anschrift:** `${NEXUS_LEGAL_ADDRESS}`
- **Kontakt (E-Mail):** `${NEXUS_LEGAL_EMAIL}`
- **Telefon (optional):** `${NEXUS_LEGAL_PHONE}`

## Erforderliche Einrichtung auf dem Server

Die oben genannten Angaben werden als Environment-Variablen in der Hosting-Umgebung (z. B. Render Dashboard → Webservice → Environment) hinterlegt, **nicht** in Git committet:

| Umgebungsvariable | Zweck | Pflicht |
| --- | --- | --- |
| `NEXUS_LEGAL_NAME` | Vollständiger Name oder Unternehmensbezeichnung | Ja (für § 5 DDG) |
| `NEXUS_LEGAL_ADDRESS` | Ladungsfähige Anschrift (Straße, Nr., PLZ, Ort, Land) | Ja (für § 5 DDG) |
| `NEXUS_LEGAL_EMAIL` | Schnelle elektronische Kontaktaufnahme | Ja (für § 5 DDG) |
| `NEXUS_LEGAL_PHONE` | Telefonnummer für Rückfragen | Optional |

Solange Pflichtvariablen nicht gesetzt sind, zeigt `GET /impressum` einen ehrlichen Konfigurationshinweis mit den fehlenden Variablennamen an — ohne erfundene Angaben.

## Projektstatus & Haftungshinweis

- NexusTower OS wird als technisches Test- und Steuerungsprojekt betrieben; die Release-Freigabesicherung (`F46-Guard`) bleibt im Quellcode unverändert gesperrt.
- Die Inhalte dieser Vorlage wurden technisch auf die Anwendung abgestimmt und ersetzen keine individuelle Rechtsberatung.
- Für Inhalte verlinkter externer Websites sind ausschließlich deren jeweilige Betreiber verantwortlich.
