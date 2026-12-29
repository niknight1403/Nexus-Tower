import {Research} from "./Research.tsx";
import {quickCheck} from "./quickcheck.ts";
import type {Snapshot} from "./report.ts";
import {RunPanel} from "./RunPanel.tsx";
import {Studio} from "./Studio.tsx";
import {audit,signals} from "../../../packages/floor-engine/src/audit.ts";
import { SwarmPanel } from "./SwarmPanel.tsx";
import { QuickPanel } from "./QuickPanel.tsx";
import { SprintsPanel } from "./SprintsPanel.tsx";
import {
  loadRevenue,
  bookRevenue,
  type RevenueSummary,
} from "./revenue.ts";
import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  floors,
  start,
  step,
  vote,
  log,
  type Run,
} from "../../../packages/floor-engine/src/engine.ts";
const offline = document.documentElement.hasAttribute("data-offline");
const base = "/api/tower/";
const labels: Record<string, string> = {
  IDLE: "Ausstehend",
  RUNNING: "Aktiv",
  SUCCESS: "Abgeschlossen",
  BLOCKED: "Blockiert",
  FAILED: "Fehler",
  QUEUED: "Wartet",
  PENDING: "Freigabe erforderlich",
  APPROVED: "Freigegeben",
  REJECTED: "Abgelehnt",
};
const availableWorkers = new Set([0, 1, 2, 3, 4, 5, 9, 10, 23, 31, 38, 46, 49, 50]);
function role(id:number){
 if(id===46)return "Gesperrt";
 if(id===50||id===5)return "Entscheidung";
 if([0,3,9,10].includes(id))return "Worker vorhanden";
 if([23,31,38,49].includes(id))return "Entwurf";
 return offline?"Pfadprüfung":"Fachprüfung";
}
const capabilityNames: Record<string, string> = {
  git_clone: "Repository klonen",
  github_api: "GitHub-API lesen",
  fs_tree: "Dateibaum lesen",
  sbom_scan: "Abhängigkeiten prüfen",
  repo_read: "Repository lesen",
  web_search: "Webrecherche",
  artifact_write: "Artefakte erstellen",
  static_analysis: "Statische Analyse",
  patch_apply: "Patch bearbeiten",
  sandbox_exec: "Sandbox-Tests",
  git_pr: "Pull-Request vorbereiten",
  artifact_read: "Artefakte lesen",
  telemetry_read: "Telemetrie lesen",
  proposal_write: "Vorschläge erstellen",
  tests_read: "Testergebnisse lesen",
  security_read: "Sicherheitsbefunde lesen",
  gate_decide: "Release-Gate prüfen",
  pipeline_delegate: "Pipeline delegieren",
  omnimesh_free_routes: "OmniMesh über Free Route Hunter",
  toolsmith_inventory: "Werkzeug-Schmiede (lesend)",
};
function toolName(tool: string) {
  return capabilityNames[tool] ?? tool.replaceAll("_", " ");
}
function StatusBadge({ status }: { status: string }) {
  const label = labels[status] ?? status;
  return (
    <span className={`status-badge ${status}`} aria-label={`Status: ${label}`}>
      <svg
        className={`status-icon${status === "RUNNING" ? " spin" : ""}`}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {status === "RUNNING" ? (
          <><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" /></>
        ) : status === "SUCCESS" || status === "APPROVED" ? (
          <><circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" /></>
        ) : status === "FAILED" || status === "BLOCKED" || status === "REJECTED" ? (
          <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></>
        ) : status === "PENDING" ? (
          <><circle cx="12" cy="12" r="9" /><path d="M12 8v5m0 3h.01" /></>
        ) : status === "QUEUED" ? (
          <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>
        ) : (
          <circle cx="12" cy="12" r="8" />
        )}
      </svg>
      {label}
    </span>
  );
}
function App() {
  const [snapshot,snapshotSet]=useState<Snapshot>(), [checking,checkingSet]=useState(false),[scanError,scanFail]=useState("");
  const paths=snapshot?.paths, serial=React.useRef(0), touched=React.useRef(false);
  const [active, set] = useState<Run>(),
    [id, select] = useState(50),
    [tab, show] = useState("Etage"),
    [maxRepairs, setRepairs] = useState(2),
    [goal, setGoal] = useState(""),
    [url, input] = useState("https://github.com/niknight1403/Nexus-Tower"),
    [auto, toggle] = useState(false),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [online, connect] = useState(false),
    [rev, setRev] = useState<RevenueSummary>(),
    [revError, setRevError] = useState(""),
    [revMessage, setRevMessage] = useState(""),
    [revBusy, setRevBusy] = useState(false),
    [txId, setTxId] = useState(""),
    [amount, setAmount] = useState(""),
    [provider, setProvider] = useState("manual");
  const repo=url.trim().replace(/\/$/,"").replace(/\.git$/,"");
  const r=active?.demo || active?.githubUrl.toLowerCase()===repo.toLowerCase() ? active : undefined;
  function changeUrl(value:string) {
    touched.current=true;
    serial.current++;input(value);snapshotSet(undefined);scanFail("");checkingSet(false);
    setGoal("");setRev(undefined);setRevMessage("");setRevError("");fail("");toggle(false);show("Etage");select(50);
    if(active?.demo) set(undefined);
  }
  async function scan() {
    const id=++serial.current;
    checkingSet(true);scanFail("");snapshotSet(undefined);
    try {
      const result=await quickCheck(repo);
      if(id!==serial.current)throw Error("Projektwechsel");
      snapshotSet(result);return result;
    } catch(e){
      if(id===serial.current)scanFail(String(e));throw e
    } finally { if(id===serial.current)checkingSet(false) }
  }
  const f = floors[id],
    events = r?.events ?? [],
    dec = r?.decision;
  function state(i: number) {
    return (
      events.find((e) => e.sourceFloor === i)?.status ??
      (r?.queue.some((n) => n === i) ? "QUEUED" : "IDLE")
    );
  }
  const pending = dec
    ? dec.status === "PENDING"
      ? 1
      : 0
    : (r?.proposals.filter((p) => p.status === "PENDING").length ?? 0);
  function jump(i: number) {
    (document.getElementById("tower") as HTMLDetailsElement).open=true;
    select(i);
    show("Etage");
    if (window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() =>
        document.getElementById("floor-detail")?.scrollIntoView({
          block: "start",
          behavior: "smooth",
        }),
      );
    } else {
      document
        .getElementById("b" + i)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }
  useEffect(() => {
    if (offline) return;
    const es = new EventSource(base + "events/stream");
    es.onmessage = (e) => {
      connect(true);
      const next:Run|undefined=JSON.parse(e.data)??undefined;
      if(next && !next.demo && !touched.current){input(next.githubUrl);touched.current=true}
      set(next);
    };
    es.onerror = () => connect(false);
    return () => es.close();
  }, []);
  useEffect(() => {
    if (tab !== "Umsatz" || offline || !r || r.demo) return;
    void refreshRevenue();
  }, [tab, r?.projectId, r?.decision?.status]);
  async function refreshRevenue() {
    const version=serial.current;
    try {
      const summary=await loadRevenue();
      if(serial.current!==version)return;
      setRev(summary);
      setRevError("");
    } catch (e) {
      setRev(undefined);
      setRevError(
        e instanceof Error ? e.message : "Umsatzübersicht nicht verfügbar",
      );
    }
  }
  async function book() {
    const cents = Math.round(Number(amount.replace(",", ".")) * 100);
    if (!Number.isFinite(cents) || cents <= 0) {
      setRevError("Bitte einen positiven Betrag in Euro eingeben.");
      return;
    }
    setRevBusy(true);
    setRevError("");
    setRevMessage("");
    try {
      const res = await bookRevenue({
        externalTxId: txId.trim(),
        amountCents: cents,
        provider,
      });
      setRevMessage(
        (res.created ? "Buchung gespeichert: " : "Buchung bestand bereits: ") +
          res.revenue.externalTxId +
          " · " +
          (res.revenue.amountCents / 100).toFixed(2) +
          " " +
          res.revenue.currency,
      );
      setTxId("");
      setAmount("");
      await refreshRevenue();
    } catch (e) {
      setRevError(e instanceof Error ? e.message : "Buchung fehlgeschlagen");
    } finally {
      setRevBusy(false);
    }
  }
  async function action(demo: boolean, key?: string, approve = false) {
    lock(true);
    fail("");
    try {
      if (!key) {show("Freigaben");(document.getElementById("tower") as HTMLDetailsElement).open=true;}
      if (!offline) {
        const res = await fetch(
          base +
            (key ? (dec ? "apex/" : "swarm/") + key + "/decision" : "ingest"),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              key
                ? { status: approve ? "APPROVED" : "REJECTED" }
                : {
                    maxRepairs,
                    goal,
                    githubUrl: repo,
                    expectedSha:snapshot?.commitSha,
                    autopilot: auto,
                    demo,
                  },
            ),
          },
        );
        if (!res.ok) throw Error((await res.json()).error);
        return;
      }
      const next = key ? structuredClone(r!) : start("", true, auto);
      if (key) vote(next, key, approve);
      set(structuredClone(next));
      while (next.queue.length) {
        log(next, next.queue[0], "RUNNING", "Bearbeitung");
        set(structuredClone(next));
        await new Promise((ok) => setTimeout(ok, 390));
        await step(next);
        set(structuredClone(next));
      }
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  const running = busy || !!active?.queue.length;
  const artifact = r?.artifacts.findLast((a) => a.sourceFloorId === id);
  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <header className="flex items-center gap-3">
        <svg
          width="37"
          height="42"
          viewBox="0 0 36 42"
          fill="none"
          stroke="#00F2FE"
          strokeWidth="2"
        >
          <path d="M2 32V11L17 2v37L2 32M8 28V15l3-2v17M22 5l12 7v20l-12 6V12l6 4v13" />
        </svg>
        <h1>
          NexusTower <em>OS</em>
        </h1>
        <small className="ml-auto">
          {offline
            ? "0.6.1 RC · LOKAL"
            : online
              ? "● API VERBUNDEN"
              : "○ VERBINDE"}
        </small>
      </header>
      <section className="hero my-5">
        <div>
          <small>
            PROJEKT　/　{r?.demo ? "DEMO" : r ? "GITHUB" : "E — 50"}
          </small>
          <h2>{r?.demo ? "Atelier Lichtwerk" : repo.split("/").pop() || "Projekt auswählen"}</h2>
          <p>
            {r
              ? (r.autopilot ? "Autopilot" : "Manuelle Freigabe") +
                " · " +
                r.artifacts.length +
                " Artefakte"
              : snapshot ? snapshot.metadata.defaultBranch+" · "+snapshot.sha : "51 Etagen · 8 Bereiche"}
          </p>
        </div>
        <svg className="spire" viewBox="0 0 260 155" aria-hidden="true">
          {floors.map((_, j) => {
            let y = 136 - j * 2.35,
              w = 73 - Math.floor(j / 13) * 10;
            return (
              <path
                key={j}
                d={`M130 ${y - 15}l${w} 16 -${w} 16 -${w} -16Z`}
                fill="#091421"
                stroke={j === id || j === 50 ? "#ff007f" : "#00f2fe"}
                strokeWidth={j === id ? 3 : 0.6}
                opacity={j === id ? 1 : 0.76}
              />
            );
          })}
        </svg>
      </section>
      <QuickPanel url={url} setUrl={changeUrl} report={snapshot} busy={checking} error={scanError} check={()=>void scan().catch(()=>{})}/>
      <Studio key={repo} repo={repo} snapshot={snapshot} scan={scan} offline={offline} run={r} maxRepairs={maxRepairs}/>
      {!offline && <RunPanel run={active} select={changeUrl}/>}
      {r && !r.demo && <SprintsPanel key={r.traceId} offline={offline}/>}
      {!offline && (
        <details className="mb-3">
          <summary>AI Engineering · Entwicklungsauftrag</summary>
          <input
            className="w-full my-2"
            maxLength={500}
            aria-label="Entwicklungsauftrag"
            placeholder="z. B. Warenkorb in cart.ts gegen leere Einträge absichern"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
          <label>
            Loop Engineering · Korrekturen{" "}
            <select
              style={{ display: "inline-block" }}
              value={maxRepairs}
              onChange={(e) => setRepairs(Number(e.target.value))}
            >
              {[0, 1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? "Aus" : n}
                </option>
              ))}
            </select>
          </label>
          <p>
            Ohne Auftrag sucht F03 nach offenen Code-Markierungen. Nur lokales
            Modell. Keine Zugangsdaten eingeben.
          </p>
        </details>
      )}
      {r && !r.demo && (
        <section className="mb-3">
          <small>AI ENGINEERING · {r.traceId?.slice(0,8)}</small>
          <p>Commit {String(r.artifacts[0]?.content.sha??"ausstehend")} · {r.events[0]?.message}</p>
          {r.artifacts.filter(a=>a.sourceFloorId===9).map(a=><details key={a.id}>
           <summary>Prüfprotokoll · {String(a.content.loopState??"offen")}</summary>
           <p>Ausgangstest {String(a.content.baselineStatus??"offen")} · Build {String(a.content.buildStatus??"offen")} · Exitcode {String(a.content.exitCode??"offen")}</p>
           <pre>{a.content.job?JSON.stringify(a.content.job,null,2):String(a.content.diff??"")}</pre>
           <a download={"Pruefung-"+r.traceId+".json"} href={"data:text/plain;charset=utf-8,"+encodeURIComponent(JSON.stringify({repo:r.githubUrl,traceId:r.traceId,artifact:a},null,2))}>Protokoll herunterladen ↓</a>
          </details>)}
          <h4>{r.goal || "Automatische Codeanalyse"}</h4>
          <p>
            Loop Engineering ·{" "}
            {r.artifacts.filter((a) => a.sourceFloorId === 10).length} /{" "}
            {r.maxRepairs ?? 2} Korrekturen
          </p>
          {r.artifacts
            .filter((a) => a.content.loopState)
            .map((a) => (
              <div key={a.id} className="my-2 text-sm">
                <small>
                  F{String(a.sourceFloorId).padStart(2, "0")} · Runde{" "}
                  {Number(a.content.round) + 1}
                </small>{" "}
                {String(a.content.message)}
                {a.sourceFloorId === 9 &&
                  typeof a.content.diff === "string" && (
                    <a
                      className="block text-cyan-300"
                      href={
                        "data:text/plain;charset=utf-8," +
                        encodeURIComponent(a.content.diff)
                      }
                      download={
                        "Runde-" + (Number(a.content.round) + 1) + ".patch"
                      }
                    >
                      Patch herunterladen ↓
                    </a>
                  )}
              </div>
            ))}
          <div className="flex flex-wrap gap-2">
            {[2, 3, 9, 10].map((i) => (
              <button key={i} onClick={() => jump(i)}>
                {floors[i].code} · {labels[state(i)]}
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="flex gap-2 flex-wrap mb-3">
        {!offline && (
          <>
            <button
              className="primary"
              disabled={running || !url}
              onClick={() => action(false)}
            >
              Entwicklung starten ↗
            </button>
          </>
        )}
        <button
          className={offline ? "primary" : ""}
          disabled={running}
          onClick={() => action(true)}
        >
          ▷ Demo starten
        </button>
        <button
          disabled={running}
          aria-pressed={auto}
          onClick={() => toggle(!auto)}
        >
          Autopilot {auto ? "● Ein" : "○ Aus"}
        </button>
      </div>
      <p className="mb-4">
        {error ||
          (pending
            ? "Neuer Lauf ersetzt die aktuelle Freigabeansicht."
            : "Autopilot gilt ab dem nächsten Lauf und erstellt nur interne Entwürfe.")}
      </p>
      <details id="tower"><summary>Agenten-Tower · 51 Etagen, Freigaben und Logs</summary>
      <div className="layout">
        <aside>
          <div className="flex gap-1 mb-2">
            <button onClick={() => jump(50)}>↑ 50</button>
            <button onClick={() => jump(0)}>↓ E</button>
            <select
              aria-label="Bereich"
              value={f.cluster}
              onChange={(e) => jump(+e.target.selectedOptions[0].dataset.i!)}
            >
              {[50, 49, 45, 38, 30, 22, 15, 5].map((i) => (
                <option key={i} data-i={i}>
                  {floors[i].cluster}
                </option>
              ))}
            </select>
          </div>
          <div className="shaft" aria-label="Interaktiver Etagenturm">
            {[...floors].reverse().map((x) => {
              const current = state(x.floorId);
              return (
                <button
                  className={`floor-card ${current}${id === x.floorId ? " selected" : ""}`}
                  id={"b" + x.floorId}
                  key={x.code}
                  aria-pressed={id === x.floorId}
                  aria-label={`${x.code} ${x.name}, Agent ${x.agentRole}, Status ${labels[current]}`}
                  onClick={() => jump(x.floorId)}
                >
                  <span className="floor-topline">
                    <em>{x.code}</em>
                    <StatusBadge status={current} />
                  </span>
                  <strong className="floor-name">{x.name}</strong>
                  <span className="floor-agent">{x.agentRole.replace(/([a-z])([A-Z])/g, "$1 $2")}</span>
                  <span className="floor-tools">
                    {x.allowedTools.slice(0, 3).map((tool) => (
                      <span className="tool-chip" key={tool}>{toolName(tool)}</span>
                    ))}
                    {x.allowedTools.length > 3 && (
                      <span className="tool-chip more-tools">+{x.allowedTools.length - 3}</span>
                    )}
                  </span>
                  <span className={`worker-state${availableWorkers.has(x.floorId) ? " available" : " unavailable"}`}>
                    {role(x.floorId)}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
        <article id="floor-detail">
          <nav>
            {["Etage", "Freigaben", "Logs", "Umsatz"].map((t) => (
              <button key={t} aria-pressed={tab === t} onClick={() => show(t)}>
                {t}
                {t === "Freigaben" && pending ? " " + pending : ""}
              </button>
            ))}
          </nav>
          <div className="body">
            {tab === "Etage" ? (
              <>
                <small>
                  {f.code}　/　{f.cluster.toUpperCase()}
                </small>
                <h3>{f.name}</h3>
                <p>{f.agentRole.replace(/([a-z])([A-Z])/g, "$1 $2")}</p>
                <div className="floor-detail-status">
                  <StatusBadge status={state(id)} />
                  <span>ROI-Gewicht {f.roiWeight}</span>
                </div>
                <section className="agent-detail">
                  <div className="detail-heading">
                    <span className="agent-orb" aria-hidden="true">✦</span>
                    <div>
                      <small>AGENT DIESER ETAGE</small>
                      <h4>{f.agentRole.replace(/([a-z])([A-Z])/g, "$1 $2")}</h4>
                    </div>
                  </div>
                  <p className="capability-title">Zugeordnete Fähigkeiten</p>
                  <div className="capability-list">
                    {f.allowedTools.map((tool) => (
                      <span className="tool-chip" key={tool}>{toolName(tool)}</span>
                    ))}
                  </div>
                  <p className={`worker-note${availableWorkers.has(id) ? " available" : " unavailable"}`}>
                    {role(id)+" · "+(id===46?"Veröffentlichung bleibt gesperrt.":offline?"Offline stehen Demo und Pfadprüfung bereit.":"Eine zugewiesene Rolle ist noch kein Ausführungsbeleg.")}
                  </p>
                </section>
                <Research key={repo+id} id={id} offline={offline}/>
                {signals[id] && <pre>{JSON.stringify(audit(id,offline?paths:r?.artifacts.find(a=>a.sourceFloorId===0)?.content),null,2)}</pre>}
                {id === 5 && <SwarmPanel key={repo} offline={offline} />}
                {id === 50 && (
                  <section>
                    {dec?.rationale ||
                      "Apex bewertet freigegebene Vorschläge und delegiert die nächste Analyse."}
                    <p>{dec?.snapshot.length ?? 0} berücksichtigte Artefakte</p>
                  </section>
                )}
                <p className="mt-4">Werkzeugrechte</p>
                {f.allowedTools.map((t) => (
                  <code key={t}>{t}</code>
                ))}
                {typeof artifact?.content.diff === "string" && (
                  <a
                    className="block my-3 text-cyan-300"
                    download={f.code + ".patch"}
                    href={
                      "data:text/plain;charset=utf-8," +
                      encodeURIComponent(artifact.content.diff)
                    }
                  >
                    Patch zur Prüfung herunterladen ↓
                  </a>
                )}
                {artifact && (
                  <details>
                    <summary>Artefakt anzeigen</summary>
                    <pre>{JSON.stringify(artifact.content, null, 2)}</pre>
                  </details>
                )}
              </>
            ) : tab === "Freigaben" ? (
              <>
                {!r
                  ? "Starte einen Lauf für Vorschläge."
                  : r.queue.length
                    ? "Pipeline läuft …"
                    : events[0]?.message}
                {[...(dec ? [dec] : []), ...(r?.proposals ?? [])].map((x) => (
                  <section key={x.id}>
                    <small>{"title" in x ? "F05 · SWARM" : "F50 · APEX"}</small>
                    <div className="my-2"><StatusBadge status={x.status} /></div>
                    {"title" in x ? (
                      <>
                        <h4>{x.title}</h4>
                        {x.summary}
                        <p>
                          Schätzung · Nutzen {x.expectedRoiScore} / Aufwand{" "}
                          {x.effortScore} / Sicherheit {x.confidence * 100}%
                        </p>
                      </>
                    ) : (
                      <>
                        <h4>{x.rationale}</h4>
                        {x.targetFloors.join(" → ")}
                      </>
                    )}
                    {x.status === "PENDING" && (
                      <div className="flex gap-2 mt-3 flex-wrap">
                        <button
                          disabled={running}
                          className="primary"
                          onClick={() => action(true, x.id, true)}
                        >
                          Freigeben
                        </button>
                        <button
                          disabled={running}
                          onClick={() => action(true, x.id)}
                        >
                          Ablehnen
                        </button>
                      </div>
                    )}
                  </section>
                ))}
              </>
            ) : tab === "Umsatz" ? (
              <>
                <small>F50 · APEX-ATTRIBUTION</small>
                <h4>Umsatz-Ledger</h4>
                {offline ? (
                  "Im Offline-Betrieb ohne Server nicht verfügbar."
                ) : (
                  <>
                    {revError && <p role="alert">{revError}</p>}
                    {revMessage && <p role="status">{revMessage}</p>}
                    {!r ? (
                      "Starte einen Lauf, um Umsatz dem freigegebenen Apex-Beschluss zuzuordnen."
                    ) : !dec || dec.status !== "APPROVED" ? (
                      "Umsatzbuchungen sind erst nach freigegebenem Apex-Beschluss (F50) möglich."
                    ) : (
                      <section>
                        <p>
                          Buchungen werden dem Projekt und dem freigegebenen
                          Apex-Beschluss zugeordnet (Etage F50, Snapshot mit{" "}
                          {dec.snapshot.length} Artefakten).
                        </p>
                        <label>
                          Transaktions-ID
                          <input
                            aria-label="Transaktions-ID"
                            value={txId}
                            maxLength={120}
                            placeholder="z. B. stripe-tx-123"
                            onChange={(e) => setTxId(e.target.value)}
                          />
                        </label>
                        <label>
                          Betrag in Euro
                          <input
                            aria-label="Betrag in Euro"
                            inputMode="decimal"
                            value={amount}
                            placeholder="99.00"
                            onChange={(e) => setAmount(e.target.value)}
                          />
                        </label>
                        <label>
                          Anbieter
                          <select
                            aria-label="Anbieter"
                            value={provider}
                            onChange={(e) => setProvider(e.target.value)}
                          >
                            <option value="manual">Manuell</option>
                            <option value="stripe">Stripe</option>
                            <option value="digistore24">Digistore24</option>
                            <option value="invoice">Rechnung</option>
                          </select>
                        </label>
                        <button
                          className="primary"
                          disabled={revBusy || !txId.trim() || !amount.trim()}
                          onClick={() => book()}
                        >
                          Umsatz buchen
                        </button>
                      </section>
                    )}
                    {rev && (
                      <section>
                        <small>ZUSAMMENFASSUNG</small>
                        {!rev.totals.length ? (
                          <p>Noch keine Umsatzbuchungen für dieses Projekt.</p>
                        ) : (
                          rev.totals.map((t) => (
                            <p key={t.currency}>
                              <strong>
                                {(t.amountCents / 100).toFixed(2)} {t.currency}
                              </strong>{" "}
                              · {t.count}{" "}
                              {t.count === 1 ? "Buchung" : "Buchungen"}
                            </p>
                          ))
                        )}
                        {rev.recent.map((x) => (
                          <div key={x.externalTxId} className="my-2 text-sm">
                            <small>
                              {x.occurredAt.slice(0, 16).replace("T", " ")} UTC
                              · {x.provider} · F{x.attributedFloorId}
                            </small>{" "}
                            {(x.amountCents / 100).toFixed(2)} {x.currency} ·{" "}
                            {x.externalTxId}
                          </div>
                        ))}
                      </section>
                    )}
                  </>
                )}
              </>
            ) : !events.length ? (
              "Noch keine Ereignisse."
            ) : null}
            {tab !== "Freigaben" &&
              tab !== "Umsatz" &&
              events
                .filter((e) => tab === "Logs" || e.sourceFloor === id)
                .map((e) => (
                  <section key={e.eventId}>
                    <small>
                      {e.timestamp.slice(11, 19)} UTC ·{" "}
                      {floors[e.sourceFloor].code} · {labels[e.status]}
                    </small>
                    <div>{e.message}</div>
                  </section>
                ))}
          </div>
        </article>
      </div>
      </details>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
