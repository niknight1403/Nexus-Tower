import {localGuide} from "../../api/src/knowledge.ts";
import React, { useState, useEffect } from "react";
import { fresh, understand } from "./context.ts";
import { generatePolicy } from "../../../tests/projects/dateiagent/plugin.ts";
declare const TEST_PROJECT: boolean;
import { quickCheck } from "./quickcheck.ts";
import { SwarmPanel } from "./SwarmPanel.tsx";
import type { Run } from "../../../packages/floor-engine/src/engine.ts";
export function Studio({
  offline,
  run,
  onPaths,
}: {
  offline: boolean;
  run?: Run;
  onPaths: (p: string[]) => void;
}) {
  const [task, setTask] = useState(""),
    [repo, setRepo] = useState("https://github.com/niknight1403/Nexus-Tower"),
    [log, setLog] = useState<string[]>([]),
    [busy, lock] = useState(false),
    [code, source] = useState(""),
    [mesh, open] = useState(false),
    [caps, status] = useState<{server?:boolean;mesh?:boolean;smithy?:boolean;localModel?:string}>({}),
    [goal, plan] = useState("");
  const [ctx, remember] = useState(fresh),
    [prompt, edit] = useState("");
  function reset() {
    remember(fresh());
    edit("");
    source("");
    setLog([]);
    plan("");
    open(false);
    setTask("");
  }
  async function answer(text: string) {
    lock(true);
    try {
      const response = await api("studio/answer", { prompt: text });
      add(response.model + " · " + response.content);
    } catch {
      add(
        "Lokales Modell nicht erreichbar. Der ausgearbeitete Prompt bleibt zur Bearbeitung verfügbar.",
      );
    } finally {
      lock(false);
    }
  }
  const add = (line: string) => setLog((old) => [...old.slice(-29), line]);
  async function api(path: string, body?: object) {
    const r = await fetch("/api/tower/" + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(path === "studio/answer" ? 100000 : 30000),
    });
    const value = await r.json();
    if (!r.ok) throw Error(value.error || "Dienst nicht verfügbar");
    return value;
  }
  useEffect(() => {
    if (offline) return;
    const refresh = () =>
      api("capabilities")
        .then(status)
        .catch(() => status({}));
    void refresh();
    const t = setInterval(refresh, 20000);
    return () => clearInterval(t);
  }, []);
  async function send() {
    const q = task.trim();
    if (!q || busy) return;
    lock(true);
    setTask("");
    const result = understand(ctx, q, repo);
    if (ctx.turns.length && result.context.turns[0] !== ctx.turns[0])
      setLog([]);
    add("Du · " + q);
    plan("");
    open(false);
    if (!result.question) source("");
    remember(result.context);
    edit(result.prompt);
    if (result.ask) {
      add(result.ask);
      lock(false);
      return;
    }
    const steps = result.steps;
    add(
      "Integrator · " +
        (steps.join(" → ") || "Prompt erstellt. Keine Werkzeuge ausgeführt."),
    );
    if (result.question && !offline) {
      await answer(result.prompt);
      return;
    }
    if (result.question && offline)
      add(
        localGuide(result.prompt) ?? "Für freie Antworten ist das lokale Sprachmodell auf dem Server erforderlich.",
      );
    for (const k of steps)
      try {
        if (TEST_PROJECT && k === "files") {
          if (steps.includes("engineer")) {
            source(generatePolicy(result.spec || "nur lesen"));
            add(
              "FilePolicy.java erzeugt. Sortierung und Löschschutz hängen vom Auftrag ab. Kompilierung ausstehend.",
            );
          } else
            add(
              "Isoliertes Testprojekt · Keine Gerätezugriffe.",
            );
        }
        if (k === "github") {
          const r = await quickCheck(repo);
          onPaths(r.paths);
          add(
            r.repo +
              " · " +
              "Commit " + r.sha +
              " · " +
              r.files +
              " Dateien · " +
              r.checks
                .filter((c) => c.path)
                .map((c) => c.label)
                .join(", "),
          );
        }
        if (k === "smithy") {
          if (offline) add("Schmiede benötigt den lokalen Server.");
          else
            for (const tool of ["inventory", "json-check"])
              add(
                tool +
                  " · " +
                  JSON.stringify(await api("swarm/smithy", { tool })).slice(
                    0,
                    1200,
                  ),
              );
        }
        if (k === "mesh") {
          open(true);
          add("F05 · Externe Aufträge separat freigeben.");
        }
        if (k === "engineer" && (!TEST_PROJECT || !steps.includes("files"))) {
          if (result.context.local)
            add("Lokaler Auftrag · kein GitHub-Import.");
          else if (offline)
            add("Für Git-Patches Server mit lokalem Modell starten.");
          else {
            plan(result.prompt);
            add(
              "F03 → F09 → F10 · Auftrag zur Prüfung bereit. Start ersetzt den aktiven Projektkontext.",
            );
          }
        }
        if (k === "test")
          add(
            "Tests · " +
              (run?.artifacts.findLast(
                (a) =>
                  a.sourceFloorId === 9 && !run.demo && run.githubUrl === repo,
              )?.content.message ||
                "Kein F09-Ergebnis für dieses Repository.") +
              " Java separat prüfen.",
          );
        if (k === "build")
          add(
            "Android-Build extern · Android SDK 35 und Signaturschlüssel erforderlich. Kein Build im Browser.",
          );
        if (k === "publish") add("F46 · Veröffentlichung gesperrt.");
      } catch (e) {
        add(k + " · " + String(e));
      }
    lock(false);
  }
  return (
    <details className="studio mb-3">
      <summary>DeepAgent · Entwicklungsstudio</summary>
      <p>
        Integrator ·{" "}
        {offline ? "lokal" : caps.server ? "Server verbunden" : "Server prüfen"}{" "}
        · {caps.smithy ? "Schmiede konfiguriert" : "Schmiede inaktiv"} ·{" "}
        {caps.mesh ? "Mesh konfiguriert" : "Mesh inaktiv"}
        {!offline && (" · " + (caps.localModel ? "Ollama · "+caps.localModel : "Lokales Handbuch · kein Modell erkannt"))}
      </p>
      {offline && <details><summary>Server per USB verbinden</summary>
        <p>Auf dem Entwicklungsrechner im Projektordner nach npm ci und npm run build mit einem autorisierten Android-Gerät <code>npm run android:connect</code> starten. Das Studio öffnet sich in einer neuen Sitzung. Entwürfe vorher sichern.</p>
      </details>}
      <input
        aria-label="Studio Repository"
        value={repo}
        disabled={busy}
        onChange={(e) => {
          reset();
          setRepo(e.target.value);
        }}
      />
      <div className="flex flex-wrap gap-2">
        {[
          TEST_PROJECT ? "Entwickle DateiAgent mit Sortierung, Tipps und Duplikate löschen" : "Erstelle einen Testplan für dieses Projekt",
          "GitHub prüfen",
          "Schmiede Inventur",
          "Schwarm",
        ].map((s) => (
          <button key={s} onClick={() => setTask(s)}>
            {s}
          </button>
        ))}
      </div>
      <button disabled={busy} onClick={reset}>
        Neuer Chat
      </button>
      <div
        role="log"
        ref={(el) => {
          if (el) el.scrollTop = el.scrollHeight;
        }}
      >
        {log.map((l, i) => (
          <p key={i}>{l}</p>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          aria-label="DeepAgent Auftrag"
          maxLength={500}
          placeholder="Auftrag ohne Zugangsdaten …"
          value={task}
          onChange={(e) => setTask(e.target.value)}
        />
        <button disabled={busy || !task.trim()}>Auftrag senden</button>
      </form>
      {prompt && (
        <section>
          <label>
            Entwicklungsauftrag · bearbeitbar
            <textarea
              className="w-full"
              rows={8}
              value={prompt}
              maxLength={3500}
              disabled={busy}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {!offline && (
            <button
              disabled={busy || !prompt.trim()}
              onClick={() => answer(prompt)}
            >
              Mit lokalem Ollama beantworten
            </button>
          )}
        </section>
      )}
      {goal && (
        <button
          disabled={busy || !prompt.trim() || prompt.length > 3500}
          onClick={async () => {
            lock(true);
            try {
              await api("ingest", {
                githubUrl: repo,
                goal: prompt,
                maxRepairs: 2,
                demo: false,
                autopilot: false,
              });
              plan("");
              add("Projektlauf gestartet.");
            } catch (e) {
              add(String(e));
            } finally {
              lock(false);
            }
          }}
        >
          F03 mit diesem Auftrag starten
        </button>
      )}
      {run && !run.demo && (
        <p>
          Live · {run.githubUrl} · {run.events[0]?.message}
        </p>
      )}
      {TEST_PROJECT && code && (
        <details>
          <summary>FilePolicy.java · Quellcode</summary>
          <pre>{code}</pre>
          <a
            download="FilePolicy.java"
            href={"data:text/plain;charset=utf-8," + encodeURIComponent(code)}
          >
            Java herunterladen
          </a>
        </details>
      )}
      {mesh && <SwarmPanel offline={offline} />}
    </details>
  );
}
