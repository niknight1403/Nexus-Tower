# Nexus Tower – Qualitäts- und Sicherheitsupgrade

## Was geändert wurde

- CI prüft jeden Push und Pull Request mit Typecheck, Tests und Build. Der Container-Integrationstest ist in CI Pflicht.
- F09 prüft `npm test` im Originalzustand und nach dem Patch. Der Bericht unterscheidet einen bestandenen, fehlgeschlagenen und nicht auswertbaren Ausgangstest. Bei unklarer Testumgebung wird der Patch blockiert.
- Der Scanner überspringt ungültige `package.json`-Dateien, meldet ihre Anzahl und zählt keine Symlinks als Testdateien.
- Die Codegenerierung begrenzt Quelldateien auf 250.000 Bytes und prüft den Modellkontext einschließlich Korrekturfeedback auf einige weitere Geheimnismuster. Das ist kein vollständiger Schutz.
- Der Modellrouter begrenzt Antworten vor der JSON-Verarbeitung auf 128 KiB.
- Integrationstests decken unter anderem Commitwechsel, Vorher-nachher-Prüfung und fehlende Testumgebung ab.

## Übernahme

1. Backup anlegen und dein Repository mit GitHub Desktop klonen.
2. Inhalt des entpackten Ordners `Nexus-Tower` in den geklonten Ordner kopieren und bestehende Dateien ersetzen. Den versteckten Ordner `.github` mitkopieren; `.git` im geklonten Repository nicht ersetzen.
3. Im geklonten Ordner mit Node 24, Git und Python 3 ausführen:

   ```bash
   npm ci
   npm run check
   npm test
   npm run build
   ```

4. Für die vollständigen Sandbox-Integrationstests Docker oder Podman starten und das Image vorab laden:

   ```bash
   docker pull node:22-alpine
   NEXUSTOWER_REQUIRE_SANDBOX_TEST=1 npm test
   ```

   Bei Podman entsprechend `podman pull` verwenden. Ohne Container-Laufzeit werden diese Tests lokal übersprungen; in CI nicht.
5. Änderungen in GitHub Desktop prüfen, committen und pushen. Unter **Actions → CI** den ersten Lauf kontrollieren.

## Grenzen

Das ursprüngliche Qualitätsupgrade betraf überwiegend die Serverversion. In dieser Fassung wurde das Web-Bundle in der Android-Preview ausgetauscht und mit einem temporären Testschlüssel neu signiert; der native Android-Teil wurde nicht neu gebaut. Ein bestandener Test beweist weder ausreichende Testabdeckung noch, dass eine Änderung die Ursache des Ergebnisses ist. Die Geheimniserkennung ist heuristisch. Import und Testausführung unvertrauenswürdiger Repositories bleiben riskant: Der Clone hat weiterhin keine Festplattenquote. Das Release-Gate F46 bleibt gesperrt. Das Projekt ist weiterhin nur für lokale Nutzung ohne öffentliche Portfreigabe vorgesehen.
