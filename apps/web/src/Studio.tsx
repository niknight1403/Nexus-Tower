import {localGuide} from "../../api/src/knowledge.ts";
import React, { useState, useEffect } from "react";
import { fresh, understand } from "./context.ts";
import { generatePolicy } from "../../../tests/projects/dateiagent/plugin.ts";
declare const TEST_PROJECT: boolean;
import {projectReport,type Snapshot} from "./report.ts";
import { SwarmPanel } from "./SwarmPanel.tsx";
import type { Run } from "../../../packages/floor-engine/src/engine.ts";
export function Studio({
  offline,
  run,
  repo,scan,snapshot,maxRepairs,
  defaultOpen = false,
}: {
  offline: boolean;
  run?: Run;
  repo:string; scan:()=>Promise<Snapshot>;snapshot?:Snapshot;maxRepairs:number;
  defaultOpen?: boolean;
}) {
  const [task, setTask] = useState(""),

    [log, setLog] = useState<string[]>([]),
    [busy, lock] = useState(false),
    [code, source] = useState(""),
    [mesh, open] = useState(false),
    [caps, status] = useState<{server?:boolean;mesh?:boolean;smithy?:boolean;localModel?:string}>({}),
    [inventory,setInventory]=useState<{tool:string;state:string;permission:string}[]>([]),
    [op,setOp]=useState<"BUILD"|"TEST">(),
    [goal, plan] = useState("");
  const [ctx, remember] = useState(fresh),
    [prompt, edit] = useState("");
  function reset() {
    remember(fresh());
    edit("");
    source("");
    setLog([]);
    setOp(undefined);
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
    setOp(undefined);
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
    if (result.report) {
      try {
        const data = steps.includes("github") ? await scan() : snapshot;
        if(!data) throw Error("Keine lokalen Projektdaten. Für die Analyse zuerst ein öffentliches Repository prüfen.");
        const output=projectReport(data,result.context.turns.join(" · "),result.context.intent!);
        add("Analyse · "+output.summary);
        edit(output.prompt);
        add(result.context.intent==="Testplan"?"Testplan erstellt. Keine Tests ausgeführt.":"Nur Lesezugriff · Der Prompt ist zum Kopieren bereit.");
      } catch(e){add(String(e))}
      finally {lock(false)}
      return;
    }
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
    if(!result.question&&!result.context.readOnly&&!result.context.local&&!result.context.files&&
      (result.context.intent==="Test"&&steps.includes("test")||result.context.intent==="Build"&&steps.includes("build")&&!/apk|android/i.test(q))){
      if(offline){add("Für die Ausführung wird der lokale Server mit Testcontainer benötigt.");lock(false);return}
      try{
        const data=await scan();
        const test=result.context.intent==="Test";
        setOp(test?"TEST":"BUILD");plan(data.commitSha);
        edit((test?"npm test":"npm run build")+" · "+repo+" @ "+data.commitSha);
        add("Prüfe den Commit und bestätige den isolierten Lauf. Keine Codeänderung.");
      }catch(e){add(String(e))}finally{lock(false)}
      return;
    }
    let evidence=snapshot;
    if (!offline && !result.context.local && !result.context.files && steps.includes("engineer")) {
      try { evidence=await scan() }
      catch(e){add("Entwicklung angehalten · "+String(e));lock(false);return}
    }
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
          const r = steps.includes("engineer") && evidence ? evidence : await scan();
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
            if(!evidence) {add("Zuerst Repository prüfen.");continue}
            const enriched=result.prompt+"\n\nGeprüfter Ausgangscommit "+evidence.commitSha+" · "+evidence.files+" Dateien";
            edit(enriched);
            plan(evidence.commitSha);
            add(
              "F03 → F09 → F10 · Auftrag zur Prüfung bereit. Start ersetzt den aktiven Projektkontext.",
            );
          }
        }
        if (k === "test" && !offline && !steps.includes("engineer")) await answer("Projekt "+repo+"\n\nAuftrag im Gesprächsverlauf\n• Sind die Tests bestanden?\n\nVorrangige Vorgaben · Nur lesen.");
        if (k === "test" && offline)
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
    <details className="studio mb-3" open={defaultOpen || undefined}>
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
      <p className="project-id">{repo.replace("https://github.com/","")} · {snapshot?.sha ?? "ohne Schnellprüfung"}</p>
      <div className="flex flex-wrap gap-2">
        {[
          TEST_PROJECT ? "Entwickle DateiAgent mit Sortierung, Tipps und Duplikate löschen" : "Erstelle einen Testplan für dieses Projekt",
          "Analysiere mein Projekt und erstelle einen Prompt",
          "GitHub prüfen",
          "Schmiede Inventur",
          "Schwarm",
        ].map((s) => (
          <button key={s} onClick={() => setTask(s)}>
            {s.startsWith("Analysiere") ? "Analyse + Prompt" : s}
          </button>
        ))}
      </div>
      {!offline&&<details className="my-2"><summary>Werkzeuge und Rechte</summary>
      <p>Kontrolliert die lokalen Dienste, das Testimage und die konfigurierte Schmiede. Keine Modellanfrage.</p>
      <button disabled={busy} onClick={async()=>{lock(true);setInventory([]);try{setInventory(await api("tools/check",{}))}catch(e){add(String(e))}finally{lock(false)}}}>Verfügbarkeit prüfen</button>
      {inventory.map(t=><p key={t.tool}><b>{t.tool}</b> · {t.state}<br/>{t.permission}</p>)}</details>}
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
      <form className="compose"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea rows={3}
          aria-label="DeepAgent Auftrag"
          maxLength={500}
          placeholder="Auftrag ohne Zugangsdaten …"
          value={task}
          onChange={(e) => setTask(e.target.value)}
        />
        <button className="primary" disabled={busy || !task.trim()}>{busy?"Prüfe …":"Auftrag senden"}</button>
      </form>
      {prompt && (
        <section>
          <label>
            {op?"Isolierter Prüflauf":(ctx.intent==="Testplan"?"Testplan":goal?"Entwicklungsauftrag":"Prompt")+" · bearbeitbar"}
            <textarea
              className="w-full"
              rows={8}
              readOnly={!!op}
              value={prompt}
              maxLength={3500}
              disabled={busy}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button onClick={async()=>{try{await navigator.clipboard.writeText(prompt);add("In Zwischenablage kopiert.")}catch{add("Bitte im Textfeld markieren und kopieren.")}}}>Kopieren</button>
            <a className="export" download={"NexusTower-"+(snapshot?.sha??"Entwurf")+".md"} href={"data:text/markdown;charset=utf-8,"+encodeURIComponent(prompt)}>Markdown ↓</a>
          </div>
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
          disabled={busy || !prompt.trim() || prompt.length > 3500 || goal!==snapshot?.commitSha}
          onClick={async () => {
            lock(true);
            try {
              await api("ingest", {
                githubUrl: repo,
                operation: op,
                goal: prompt,
                expectedSha:goal,
                maxRepairs,
                demo: false,
                autopilot: false,
              });
              setOp(undefined);
              plan("");
              add("Projektlauf gestartet.");
            } catch (e) {
              add(String(e));
            } finally {
              lock(false);
            }
          }}
        >
          {op==="TEST"?"Tests im Container starten":op==="BUILD"?"Build im Container starten":"F03 mit diesem Auftrag starten"}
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
