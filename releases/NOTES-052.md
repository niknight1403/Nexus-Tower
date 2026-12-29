# NexusTower OS 0.5.2 Preview

Dieses Update ist eine Entwicklungs- und Testversion, **kein NexusTower 1.0-Produktionsrelease**. Die schnelle öffentliche GitHub-Prüfung löst den Standardbranch zum tatsächlichen Commit auf, lädt ausschließlich dessen Git-Baum und zeigt nur CI-Läufe mit passendem Commit und Branch. Fremde grüne Preview-Läufe werden nicht als Erfolg des geprüften Stands angezeigt. Dateinamen sind keine Code- oder Release-Abnahme.

Die Mandanten-, RLS- und OIDC-Prüfgrundlage bleibt als isolierter, geprüfter Quellcode enthalten. Die vorhandene lokale Server-Anwendung nutzt sie noch nicht produktiv. Keine automatische Migration vorhandener Daten; kein öffentlich erreichbarer Mandantenserver. Der Entwicklungsstudio-, Engineering- und USB-Modus bleiben erhalten. Siehe `docs/implementation-status.md` für die offenen 1.0-Gates.

## Android

- Paket `de.niknight.nexustower.preview052`, VersionCode 7, VersionName `0.5.2-preview`. Die bisherige 0.5.1 Preview kann installiert bleiben; die Daten bleiben getrennt. Kein In-place-Update und keine Übernahme bestehender Daten.
- Das APK ist aus dem exakten freigegebenen Quellstand neu gebaut und mit einem einmaligen CI-Testschlüssel signiert. Ein zukünftiges Update derselben Paketkennung erfordert denselben Schlüssel; dieser wird nicht dauerhaft aufbewahrt. Kein Produktionsschlüssel, kein App-Store-Release. Physisches Handy nicht geprüft.
- SHA-256 und Signatur-Fingerprint: `SHA256SUMS-052` und `PROVENANCE-052.txt`. GitHub-Veröffentlichung erfolgt ausschließlich über expliziten Release-Branch nach vollständiger Source-/Browser- und Emulatorprüfung desselben Kandidaten. APK und eingebettete HTML-Datei werden verglichen.
- Offline: HTML-Ansicht und Studio. Für USB-Servermodus mit kompatiblem Rechner Node 24, Git, Python 3, Android Platform Tools und aktuelle Android System WebView verwenden. `npm ci`, `npm run build`, `npm run android:connect`. Nur vertrauenswürdigen USB-Rechner freigeben, anschließend Debugging abschalten.

Keine zusätzlichen Gebühren; externe KI-Dienste bleiben optional und nur nach ausdrücklich bestätigter kostenloser Route. Die 1.0-Pflichtgates sowie echte physische Geräteabnahme bleiben offen.
