# NexusTower OS 0.6.1-rc.1

Prüfkandidat für den lokalen Einzelbetrieb auf Basis von e0f8906. Das Paket de.niknight.nexustower.rc061 mit Versionscode 8 nutzt eine eigene Testsignatur. Getrennte Daten von der Preview. Test-APKs verschiedener Prüfläufe haben unterschiedliche Schlüssel.

## Start

- Für den Einstieg dist/NexusTower.html öffnen. Öffentliche GitHub-URL eingeben und Schnellprüfung starten. Im Entwicklungsstudio „Analyse + Prompt“ auswählen und absenden. Die Schnellprüfung braucht Internet und liest Pfade, Metadaten und den passenden Actions-Status.
- Für Codeänderungen Node 24, Git, Python 3, Ollama mit lokalem Chatmodell sowie Docker oder Podman mit vorhandenem node:22-alpine bereitstellen. Auf einem isolierten Rechner im Projektordner npm ci, npm run build und npm start ausführen. Die lokale Oberfläche liegt auf http://127.0.0.1:4330. Keine öffentliche Portfreigabe. Ausschließlich vertrauenswürdige Projekte verwenden.
- Konkrete Pfade im Chat nennen, etwa „Repariere src/cart.js und ergänze tests/cart.test.js“. Nach der Vorschau F03 starten. Es werden höchstens vier vorhandene JS-/TS-Dateien gemeinsam bearbeitet. Tests in test, tests oder __tests__ dürfen nur ergänzt werden. F09 prüft das Original, einen eventuell vorhandenen npm-Build und den geänderten Stand. Tests laufen ohne Netz. Externe Projektabhängigkeiten sind im Standardimage nicht enthalten. Bei fehlenden Voraussetzungen bleibt der Nachweis offen.
- Projektverlauf im Einzelbetrieb für Pause nach dem aktuellen Schritt und Wiederaufnahme nutzen. Der Mandantenmodus unterstützt weiterhin keine globale Laufsteuerung. F46 bleibt geschlossen.
- Android-Kandidat per adb install installieren. Für USB-Betrieb genau ein autorisiertes Gerät anschließen und npm run android:connect anstelle eines zweiten Servers mit derselben Datenbank starten. Strg+C trennt die Sitzung. Zum Rückwechsel die vorhandene Preview öffnen. Vor jeder Datenbankumstellung lokale Daten separat sichern.
- Keine automatische Übernahme von Änderungen, keine Produktionssignatur, kein Merge. Bei einem Modellvorschlag immer Diff und Regressionstest prüfen. Eine erfolgreiche Inferenz allein belegt keine korrekte Lösung.

Im Server-Chat bieten „Tests ausführen“ und „Build starten“ einen einzelnen, commitgebundenen Containerlauf zur Bestätigung an. Android-Exporte nutzen die Systemdateiauswahl. In GitHub Actions wird die Modellprüfung mit lokalem Ollama und qwen2.5-coder:3b ausgeführt. Dieses Modell wird auf dem Android-Gerät nicht mitgeliefert.
