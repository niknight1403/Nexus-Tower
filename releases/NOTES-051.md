# NexusTower OS 0.5.1 Preview

Die neue APK nutzt die Paketkennung de.niknight.nexustower.preview und einen neuen Testschlüssel. Sie kann neben 0.5.0 installiert werden. Die Daten der alten Installation bleiben getrennt. Es handelt sich um eine Testversion.

## Entwicklungsstudio auf dem Android-Gerät

1. APK installieren. Offline stehen Promptaufbereitung, Schnellprüfung und lokale Hilfe bereit. Für bekannte Fragen zu F05, F09 und Dateivergleichen ist kein Sprachmodell nötig.
2. Für den Servermodus auf einem vertrauenswürdigen Rechner mit Node 24, Git, Python 3 und Android Platform Tools den Quellstand v0.5.1-preview entpacken. Im Projektordner npm ci und npm run build ausführen. Andere Tower-Server mit derselben Datenbank vorher beenden.
3. Ein Android-Gerät per USB verbinden und USB-Debugging nur für diesen Rechner erlauben. Die Sitzung mit npm run android:connect starten. Die App startet neu. Offene Eingaben vorher sichern. Oben erscheint „API VERBUNDEN“. Strg+C beendet die Sitzung. USB-Debugging anschließend wieder deaktivieren.

Der USB-Modus verwendet ADB-Reverse auf Port 4331 und ein neues Sitzungsgeheimnis pro Start. Nur Loopback ist für unverschlüsseltes HTTP freigegeben. Keine LAN-Freigabe. Die App braucht keine Speicherrechte. Ein physisches Gerät benötigt eine aktuelle Android System WebView.

## Agenten und Tests

- Das Studio schlägt ein lokal installiertes Chatmodell vor und verwendet es automatisch. OLLAMA_MODEL hat Vorrang. Ein explizit gewähltes, fehlendes Modell wird nicht ersetzt. Modellantworten bleiben Entwürfe. Bestimmte unbelegte Erfolgsmeldungen und ungültige Quellenverweise werden zurückgehalten. Teststatus wird anhand konkreter F09-Ergebnisse ermittelt.
- Die 37 ergänzenden Etagen prüfen beim Serverimport statische Hinweise in bis zu 2.000 geeigneten Dateien und 4 MiB. Treffer enthalten Pfade und Zeilennummern. Die Schnellprüfung nutzt nur Dateipfade. Für Inhaltsprüfungen alte Projekte neu importieren. Die Hinweise bestätigen weder fachliche Korrektheit noch eine externe Dienstfreigabe.
- F05 nutzt bei gesonderter Konfiguration OmniMesh, Free Route Hunter und die Werkzeug-Schmiede. Details in SCHWARM-INTEGRATION.md. Das Gateway wird mit einem lokalen Testanbieter geprüft. Keine automatische Installation fremder Plugins, keine eigenständige Veröffentlichung von Nutzerprojekten. Webrecherche nutzt öffentliche Wikipedia-Quellen.
- Der DateiAgent bleibt ein isoliertes Testprojekt unter tests/projects/dateiagent und ist kein Bestandteil der APK.
