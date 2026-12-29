# Anmeldung, Administrator und Mandantenmodus

Stand 29.12.2026 · Version `0.6.0-preview`

Der Server kennt zwei Betriebsarten. Beide sind implementiert und geprüft.

| Modus | Aktivierung | Datenhaltung | Laufsteuerung |
|---|---|---|---|
| Einzelnutzer (Standard) | ohne weitere Variablen | PGlite unter `DATA_DIR` | aktiv (Hintergrundtakt) |
| Mandant | `NEXUS_TENANT_MODE=1` | PostgreSQL + RLS | bewusst aus, nur Anwendungs-APIs |

## Administrator-Konto

Es gibt zwei Wege zur Anmeldung, beide enden in derselben signierten Sitzung:

1. **E-Mail und Passwort** (`POST /auth/local/login`) gegen die Tabelle
   `admin_accounts`.
2. **OIDC-Authorization-Code mit PKCE** (`GET /auth/login`, Rückweg
   `/auth/callback`), nur im Mandantenmodus.

### Passwörter

- Gespeichert wird ausschließlich `scrypt$16384$8$1$<salt>$<hash>` mit
  zufälligem Salt je Konto. Der Klartext erreicht weder Datenbank noch Log noch
  Repository.
- Die Prüfung läuft in konstanter Zeit. Ein unbekanntes Konto durchläuft
  denselben Rechenweg, damit die Antwortzeit die Existenz nicht verrät.
- Fünf Fehlversuche je E-Mail und Adresse sperren die Anmeldung für 15 Minuten
  (`429 ZU_VIELE_VERSUCHE`). Erfolg setzt den Zähler zurück.
- Ein Konto lässt sich deaktivieren (`disabled`), ohne es zu löschen.

### Konto anlegen

Das Passwort wird nur über die Umgebung übergeben und nie ausgegeben:

```sh
# Einzelnutzer-Modus
DATA_DIR=/pfad/zu/tower-data \
NEXUS_ADMIN_EMAIL=chef@example.de NEXUS_ADMIN_PASSWORD='…' \
node apps/api/src/seedAdmin.ts

# Mandantenmodus: legt zusätzlich Identität und Owner-Mitgliedschaft an
NEXUS_TENANT_MODE=1 DATABASE_URL='postgresql://…' \
NEXUS_TENANT_ID=<tenant-uuid> \
NEXUS_ADMIN_EMAIL=chef@example.de NEXUS_ADMIN_PASSWORD='…' \
node apps/api/src/seedAdmin.ts
```

Im Mandantenmodus braucht das Seeding eine privilegierte Verbindung, weil
`identities` und `memberships` für die Laufzeitrolle nur lesbar sind. Das ist
Absicht: Konten werden bereitgestellt, nicht von der Anwendung erzeugt.
Ein erneutes Seeding ersetzt das Passwort und lässt die Konto-ID unverändert.

## Sitzung

- Signiertes Cookie `nexus_session=<id>.<hmac>`: `HttpOnly`, `SameSite=Lax`,
  `Secure` bei HTTPS, acht Stunden Laufzeit, höchstens 500 Sitzungen im
  Speicher (älteste fallen zuerst heraus).
- Der Schlüssel kommt aus `NEXUS_SESSION_SECRET`. Ohne gesetzten Wert erzeugt
  der Einzelnutzer-Modus ein zufälliges Geheimnis pro Start; Sitzungen enden
  dann mit dem Prozess.
- `GET /auth/me` meldet Modus, Mandant, Aussteller, Subjekt und Rolle.
  `POST /auth/logout` zerstört die Sitzung serverseitig und löscht das Cookie.
- Im Mandantenmodus ist jede Route außer `/auth/*` ohne Sitzung `401`. Im
  Einzelnutzer-Modus erzwingt `NEXUS_REQUIRE_LOGIN=1` dasselbe.

## Rollen

`owner`, `editor`, `viewer`. Lesen verlangt `viewer`, jede schreibende Methode
`editor`. Im Mandantenmodus prüft `inTenant` zusätzlich die Mitgliedschaft in
der Transaktion; eine nicht vorhandene oder zu niedrige Rolle endet mit
`TENANT_ACCESS_DENIED`, bevor SQL läuft.

## Mandantenmodus

```
NEXUS_TENANT_MODE=1
DATABASE_URL=postgresql://…            # Laufzeitrolle, NOBYPASSRLS
NEXUS_TENANT_ID=<uuid>                 # ein Mandant je Bereitstellung
NEXUS_SESSION_SECRET=<mindestens 32 Zeichen>
OIDC_ISSUER=https://…                  # bei OIDC-Anmeldung
OIDC_CLIENT_ID=…  OIDC_CLIENT_SECRET=…
OIDC_REDIRECT_URI=https://…/auth/callback
OIDC_JWKS=[{"kty":"RSA",…}]            # gepinnte Schlüssel
```

- Jede Anweisung läuft in einer eigenen Transaktion mit
  `nexus.tenant_id`/`nexus.identity_id`; RLS filtert Lesen und Schreiben.
  `tenant_id` hat als Default den Transaktionswert, sodass ein Insert ohne Scope
  scheitert statt eine verwaiste Zeile zu schreiben.
- Der Legacy-Speicher ist im Mandantenmodus geschlossen: `store.ts` öffnet keine
  Datenbank und wendet `db/schema.sql` nicht an.
- Schema und Migrationen werden **nicht** automatisch angewandt:
  `db/schema.sql`, `db/schema_sprints.sql`,
  `db/migrations/001_tenant_foundation.sql`, `db/migrations/002_sprints_tenant.sql`.
  Beide Migrationen verweigern eine nichtleere Alt-Datenbank.
- Die Laufsteuerung (`POST /api/tower/ingest`) antwortet im Mandantenmodus mit
  `503 LAUFSTEUERUNG_IM_MANDANTENMODUS_NICHT_AKTIV`. Ein Hintergrundtakt je
  Mandant ist nicht implementiert; der volle Etagenlauf läuft im
  Einzelnutzer-Modus.

## Grenzen

- OIDC-Schlüssel sind gepinnt; eine automatische JWKS-Abfrage gibt es nicht.
  Ein Schlüsselwechsel ist eine bewusste Betreiberaktion.
- `http://` als Aussteller ist nur mit `NEXUS_OIDC_ALLOW_INSECURE_LOCAL=1` und
  ausschließlich für Loopback-Adressen erlaubt. Das ist für eine lokale
  Testinstanz gedacht, nicht für den Betrieb.
- Es gibt keine Registrierung, keine Passwort-Reset-Mail und keinen
  Zwei-Faktor. Konten werden über `seedAdmin.ts` bereitgestellt.
- Der Server bleibt auf `127.0.0.1` gebunden; eine öffentliche Freigabe ist nicht
  vorgesehen.
