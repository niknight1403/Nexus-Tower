# NexusTower OS 0.6.0 Preview · Sprints 2–10

Dieses Update ist eine Entwicklungs- und Testversion, **kein NexusTower
1.0-Produktionsrelease**. Die Sprints 2 bis 10 sind als funktionsfähige Module
umgesetzt und an die Etagen-Registry angeschlossen. Details, API und Grenzen:
[`docs/sprints-2-10.md`](../docs/sprints-2-10.md).

## Was neu ist

- **Sprint 2 DeepAgent**: Projektsitzung mit Aufgabenplan aus den gescannten
  Belegen, beleggebundene Antworten, Aufgabenabschluss. Kein Plan ohne Beleg.
- **Sprint 3 Integrator**: Integrationsregister, signierte Webhooks
  (HMAC-SHA256, konstante Vergleichszeit), Doppel-Erkennung über den
  Ereignis-Digest, Statuswechsel ACTIVE/PAUSED/REVOKED. Gespeichert wird nur
  der abgeleitete Signaturschlüssel.
- **Sprint 4 Agentenschwarm**: Rollenpipeline Strategie, Entwicklung,
  Sicherheit, Prüfung mit Budget 1–4, Übereinstimmungsquote und
  Widerspruchsliste. Entwürfe bleiben ungeprüft.
- **Sprint 5 OmniMesh**: Katalog aus der Konfiguration, Routenplan strikt
  kostenfrei mit Ablehnungsgründen, Ausführungsprotokoll. Ohne Route gesperrt.
- **Sprint 6 AI Engineering**: Auftragsschlange mit Entwurfsversionen,
  Syntax- und Geheimnisprüfung, eindeutiger Freigabe-Gate.
- **Sprint 7 Loop Engineering**: Rundenprotokoll mit Korrekturbudget und
  Stoppgründen (`NO_PATCH`, `DUPLICATE`, `LIMIT`, `UNVERIFIED`).
- **Sprint 8 Build Factory**: feste Schritte `CHECK`, `TEST`, `BUILD` in
  bereinigter Umgebung ohne Tokens, Artefakt-Prüfsummen, kein Netz.
- **Sprint 9 Mobile Studio**: Manifestprüfung, Vorprüfung für JDK, SDK und
  Keystore außerhalb des Repositories, APK-Prüfsumme, Gerätesitzungen.
- **Sprint 10 Release Engine**: sieben Prüfungen (Bau, Tests, Sicherheit, Mobil,
  Recht, Rückweg, Zahlweg), Gate `OPEN`/`LOCKED`/`APPROVED`, Manifest-Prüfsumme
  und Herkunftsangabe. `UNKNOWN` blockiert wie `FAIL`.
- **Anmeldung und Administrator**: Passwort-Login mit scrypt-Hash und
  Sperrfenster, signierte Sitzung, Rollen `owner`/`editor`/`viewer`,
  OIDC-Authorization-Code mit PKCE und gepinnten Schlüsseln, Mandantenmodus mit
  RLS. Siehe `docs/auth-tenant.md`.
- **Dashboard**: neues Panel „Sprints 2–10“ mit Plan, Schwarm, Engineering-
  Auftrag und Release-Prüfung.
- 42 Etagen berichten jetzt belegbasiert statt über eine reine
  Dateinamensprüfung. F03, F09 und F10 bleiben beim echten Patch-Worker.

## Prüfungen

```
npm run check                 bestanden
npm test                      144 Tests, 141 bestanden, 0 fehlgeschlagen, 3 übersprungen
npm run build                 bestanden
```

Die drei übersprungenen Tests brauchen eine Container-Laufzeit (`node:22-alpine`).
Der Free-Route-Hunter-Vertragstest läuft mit gesetztem `FRH_SOURCE_DIR` und
bestand gegen den echten Upstream-Server. Unverändert offen bleibt die physische
Geräteabnahme; OIDC-Login und Mandantenschaltung sind implementiert und geprüft.

Keine externen Modellaufrufe, keine bezahlten Dienste, keine
Veröffentlichung. Die Android-Preview bleibt bei 0.5.2; dieses Update ändert
Web-Bundle und Server.
