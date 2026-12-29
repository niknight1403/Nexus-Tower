# NexusTower OS 0.6.2 (Aurora-Glass)

Pre-Release mit dem vollständigen **Aurora-Glass-UI-Umbau** für Desktop, Mobilgeräte, animierten 3D-Etagen-Zoom und Anmeldeseite — vollständig gespeist aus echten Anwendungsdaten.

## Neuerungen in 0.6.2

- **Aurora-Glass-Designsystem** (`#0B1020`, dezente Teal-/Sky-/Violett-Akzente `#2DD4BF` / `#38BDF8` / `#8B5CF6`):
  - Abgerundete Frosted-Glass-Karten (`backdrop-filter` auf Desktop `>= 1024 px`, performante transluzente Glasflächen ohne Blur-Overhead auf Mobilgeräten/Android), schwebende Pill-Navigation über die **8 echten Cluster** (`Kern`, `Engineering`, `DevOps`, `Produkt`, `Sales`, `Markt`, `Governance`, `Apex`) plus zentralen `Tower`-Hub.
  - Großzügiges mehrspaltiges Desktop-Cockpit (`>= 1024 px`) und daumenfreundliches Mobile-Layout (`360–430 px`) mit 5-Tab-Bottom-Dock (`Tower`, `Hubs`, `Studio`, `Sprints`, `Umsatz`).
- **Interaktiver 3D-Glasturm (`GlassTower3D`)**:
  - Reine Inline-SVG-Isometrie auf leuchtender Rundplattform mit Orbit-Ring, Etagen-Fassaden ohne doppelte Codes und 5 dynamischen Callout-Badges aus dem echten `floors`- und Laufstatus.
- **Animierter 3D-Etagen-Zoom (`FloorZoomView`)**:
  - Beim Klick/Tippen auf eine Etage zoomt die Ansicht (mit `prefers-reduced-motion`-Unterstützung) in eine weit geöffnete, isometrische Cutaway-Etage mit Glasfront, Reflexionsboden, Datenströmen, echten Agenten-/Gate-Stationen, Prüfstatus-Fortschrittsbalken, Live-Aktivität und direktem Etagen-Befehlsfeld.
  - Auf `F46` (Release-Prüfung) bleiben alle Sicherheitsgates ehrlich dargestellt und die Veröffentlichung unverändert gesperrt.
- **Aurora-Glass-Anmeldeseite**:
  - `loginPage()` in `apps/api/src/server.ts` im identischen `#0B1020`-Aurora-Glass-Stil unter Beibehaltung aller Auth-, CSRF- und Rate-Limit-Mechanismen.
- **Echte Daten & Kompatibilität**:
  - Keine Platzhalter oder erfundenen Kennzahlen; alle 51 Etagen, Offline-Bundle (`dist/NexusTower.html`), API-/SSE-Funktionen, Android-Wrapper und bestehenden DOM-/ARIA-Testverträge bleiben vollständig erhalten.
- **Versionierung**:
  - Einheitliche Anhebung auf `0.6.2` (`package.json`, Web-UI, `SprintsPanel`, `.env.example`, `docs/deployment.md`, Android-Paket `de.niknight.nexustower.rel062`, `versionCode 10` und CI-Abnahme-Workflow).

## Build- und Prüfhinweise

- Android-Kandidat: Paket `de.niknight.nexustower.rel062`, `versionCode 10`, `versionName 0.6.2`, Label `NexusTower 0.6.2`. Parallel installierbar neben `0.5.1-preview` (`de.niknight.nexustower.preview`) und `0.6.1` (`de.niknight.nexustower.rel061`).
- Offline-Bundle: `dist/NexusTower.html` wird im CI-Lauf zweimal deterministisch erzeugt und per SHA-256 abgeglichen.
- Prüfsummen und Herkunft: `SHA256SUMS-062` und `PROVENANCE-062.txt` in den GitHub-Release-Assets.

## Ehrliche Grenzen (Pre-Release)

- **Keine Produktionssignatur**: Die beigefügte APK wurde in GitHub Actions mit einem kurzlebigen CI-Testschlüssel (`CN=NexusTower CI test only`, 30 Tage gültig) signiert. Für produktive Installationen/Updates wird ein eigener privater Release-Keystore außerhalb des Repositories benötigt.
- **Keine physische Geräteabnahme**: Android-Tests liefen im CI-Emulator; eine Prüfung auf einem physischen Android-Endgerät steht aus.
- **F46 bleibt gesperrt**: Es erfolgt keine automatische Veröffentlichung.
- **Render Free Tier**: Das Live-Deployment unter `https://nexustower-m6tf.onrender.com` läuft auf `plan: free` (Ruhezustand nach 15 Minuten Inaktivität, kein Docker-in-Docker/Ollama, Free-PostgreSQL-Instanz läuft nach 30 Tagen ab — aktuell bis 28.01.2027).
