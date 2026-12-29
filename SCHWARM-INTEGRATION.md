# F05 – Agentenschwarm mit OmniMesh, Free Route Hunter und Werkzeug-Schmiede

## Funktionsumfang

F05 ergänzt den vorhandenen regelbasierten Vorschlagsprozess um einen **separat manuell gestarteten**, begrenzten Multi-Agenten-Ablauf. Er nutzt die tatsächlich dokumentierten Endpunkte `GET /v1/mesh/capabilities` und `POST /v1/mesh/execute` des Free Route Hunter, dessen OmniMesh-Integration die Kaskade ausführt. Drei sequenzielle Rollen (Strategie, Entwicklung, Sicherheit) bekommen denselben ausdrücklich als öffentlich bestätigten Auftrag. Die Antworten sind unabhängige, ungeprüfte Entwürfe; es gibt keine gegenseitige Verifikation, keine allgemeine künstliche Intelligenz, keine Werkzeugshell, kein autonomes Schreiben, keinen Merge und kein Release. F46 bleibt gesperrt.

Die Schmiede wird lokal für `inventory` und `json-check` ausgeführt. Optional darf der Nutzer **ausschließlich** die Anzahl erkannter Manifeste und Prüfscripts sowie den JSON-Status freigeben. Diese Aggregate werden dann mit dem Auftrag an die gewählte Cloud-Route gesendet; Dateinamen, Scriptnamen und Inhalte werden nicht automatisch übernommen. Vertrauliche Werte gehören nicht in den Auftrag. Standardmäßig ist die Übertragung der Schmiede-Aggregate aus. Die Aktionen erzeugen keine Tower-Checkpoints oder Artefakte und verändern den bestehenden F05-/F50-Freigabeprozess nicht.

## Start und Sicherheit

1. Den Free Route Hunter getrennt installieren und auf **demselben Rechner** betreiben. Die Integration setzt eine Version mit `/v1/mesh/*` voraus (dokumentierter Vertrag aus Free Route Hunter 2.5.0). Auf Router-Seite `ROUTER_OMNIMESH_ENABLED=true` setzen, einen eigenen langen `MASTER_ROUTER_KEY` und zugelassene, ausdrücklich kostenfreie Anbieter einrichten. Empfehlenswert: `ROUTER_STRICT_FREE_ONLY=true` und `ROUTER_ENABLE_PREPAID=false`. Prüfe selbst Anbieterbedingungen, Datenschutz, Abrechnung und Kontingente. Starte keine unbekannten Provider oder bezahlten Fallbacks.
2. Beim Start des Nexus-Tower-Servers folgende **serverseitige** Umgebungsvariablen konfigurieren:

   ```bash
   export NEXUS_SWARM_ENABLED=1
   export FREE_ROUTE_HUNTER_BASE_URL=http://127.0.0.1:8787
   # FREE_ROUTE_HUNTER_API_KEY sicher aus deinem Secret-Manager beziehen;
   # sein Wert muss dem MASTER_ROUTER_KEY des Gateways entsprechen.
   export NEXUS_SMITHY_ENABLED=1
   export NEXUS_SMITHY_PROJECT=/absoluter/pfad/zu/deinem/lokalen/projekt
   npm start
   ```

3. Nur lokal `http://127.0.0.1:4330` öffnen. Unter F05 einen **öffentlichen** Auftrag eingeben, die Datenfreigabe bestätigen und zunächst „Routenplan prüfen“ auswählen. Das ist ein Dry-Run ohne Provider-Inferenz. Erst „Schwarm ausdrücklich starten“ führt externe Modellaufrufe aus. Kein unbegrenzter kostenloser Betrieb ist garantiert. Der lokale Gateway-Key wird nicht im Browser gespeichert oder an den Modellanbieter gesendet.

Die Gateway-Adresse ist absichtlich auf `http://127.0.0.1` begrenzt; Redirects, andere Hosts und freie Endpunktwahl sind nicht zugelassen. Alle Anfragen tragen `X-Route-Hunter-Free-Only: 1`. F05 sendet den zusätzlichen Public-Only-Header nicht; Anbieter, die ihn voraussetzen, bleiben damit ausgeschlossen. Der Gateway-Operator muss seine Einrichtung und die Free-Tier-Ansprüche prüfen. Fähigkeiten und Planungsantworten sind keine Inferenznachweise. Der Zeitrahmen ist begrenzt, es gibt maximal drei Rollen und serverseitig einen laufenden Schwarmauftrag. Jeder Kaskadenaufruf kann mehrere Routen versuchen. Ungültige Antworten und Fehler blockieren den Lauf, ohne automatische Wiederholung durch Nexus Tower.

Die Schmiede ist nur nach `NEXUS_SMITHY_ENABLED=1` verfügbar; das Ziel ist ausschließlich durch den Administrator per `NEXUS_SMITHY_PROJECT` festgelegt, nie per Web-Request. Die beiden Upstream-Dateien werden vor der Ausführung anhand von SHA-256 kontrolliert. Der Child-Prozess bekommt eine bereinigte Umgebung ohne Gateway-Key, ein Zeitlimit und begrenzte Ausgabe; `git-check`, Shell-Aufträge und automatische Downloads sind nicht freigegeben. Dies ist **keine OS-Sandbox**; prüfe die lokale Projektquelle, Berechtigungen und Umgebung vor der Nutzung. JSON- und Inventurprüfungen ersetzen keine Build-, Sicherheits- oder Testabnahme.

Die APK zeigt F05 und dessen Status, enthält aber **keine Verbindung zur Serverversion**; die Funktionalität steht in der lokalen Server-Weboberfläche zur Verfügung. Die APK ist eine aus der vorhandenen Preview mit neuem Web-Bundle erzeugte Test-APK, kein nativer Neu-Build. Sie ist mit dem temporären Preview-Schlüssel signiert und wurde nicht auf einem Android-Gerät geprüft.

## Lokale und echte Gateway-Tests

`node --test tests/swarm.ts` prüft u. a. lokale HTTP-Antworten, Fehlersperren, Datenminimierung und die echte vendorte Schmiede. Für den optionalen Vertragstest einen getrennten Checkout von Free Route Hunter in einem vertrauenswürdigen Verzeichnis bereitstellen:

```bash
FRH_SOURCE_DIR=/absoluter/pfad/zu/Free-Route-hunter node --test tests/swarm-frh.ts
```

Der Test startet den echten Free-Route-Hunter-HTTP-Server und OmniMesh mit einem deterministischen Fixture-Provider; dabei findet keine echte externe Modellinferenz statt. Ohne `FRH_SOURCE_DIR` wird dieser Test übersprungen. Vollständige Projektprüfung in geeigneter Umgebung: `npm ci`, `npm run check`, `npm test`, `npm run build`; Git, Python, Docker/Podman und das Testimage sind dafür nötig. Danach separat echten Router, autorisierte kostenlose Anbieter, Android-Gerät und Freigabeprozess prüfen. Fehlende Nachweise nicht als erfolgreich ausgeben.
