import { Research } from "./Research.tsx";
import { quickCheck } from "./quickcheck.ts";
import type { Snapshot } from "./report.ts";
import { RunPanel } from "./RunPanel.tsx";
import { Studio } from "./Studio.tsx";
import { audit, signals } from "../../../packages/floor-engine/src/audit.ts";
import { SwarmPanel } from "./SwarmPanel.tsx";
import { QuickPanel } from "./QuickPanel.tsx";
import { SprintsPanel } from "./SprintsPanel.tsx";
import { GlassTower3D } from "./GlassTower3D.tsx";
import { FloorZoomView } from "./FloorZoomView.tsx";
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
const CLUSTERS = [
  { name: "Kern", floorId: 5 },
  { name: "Engineering", floorId: 10 },
  { name: "DevOps", floorId: 22 },
  { name: "Produkt", floorId: 30 },
  { name: "Sales", floorId: 38 },
  { name: "Markt", floorId: 45 },
  { name: "Governance", floorId: 46 },
  { name: "Apex", floorId: 50 },
];

function role(id: number) {
  if (id === 46) return "Gesperrt";
  if (id === 50 || id === 5) return "Entscheidung";
  if ([0, 3, 9, 10].includes(id)) return "Worker vorhanden";
  if ([23, 31, 38, 49].includes(id)) return "Entwurf";
  return offline ? "Pfadprüfung" : "Fachprüfung";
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
          <>
            <path d="M20 12a8 8 0 1 1-2.34-5.66" />
            <path d="M20 4v5h-5" />
          </>
        ) : status === "SUCCESS" || status === "APPROVED" ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="m8 12 2.5 2.5L16 9" />
          </>
        ) : status === "FAILED" || status === "BLOCKED" || status === "REJECTED" ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="m9 9 6 6m0-6-6 6" />
          </>
        ) : status === "PENDING" ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v5m0 3h.01" />
          </>
        ) : status === "QUEUED" ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </>
        ) : (
          <circle cx="12" cy="12" r="8" />
        )}
      </svg>
      {label}
    </span>
  );
}

function App() {
  const [snapshot, snapshotSet] = useState<Snapshot>(),
    [checking, checkingSet] = useState(false),
    [scanError, scanFail] = useState("");
  const paths = snapshot?.paths,
    serial = React.useRef(0),
    touched = React.useRef(false);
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
    [provider, setProvider] = useState("manual"),
    [activeCluster, setActiveCluster] = useState<string | null>(null),
    [zoomedFloor, setZoomedFloor] = useState<number | null>(null),
    [dockTab, setDockTab] = useState<"Tower" | "Hubs" | "Studio" | "Sprints" | "Umsatz">("Tower"),
    [quickDraft, setQuickDraft] = useState("");

  const repo = url.trim().replace(/\/$/, "").replace(/\.git$/, "");
  const r =
    active?.demo || active?.githubUrl.toLowerCase() === repo.toLowerCase()
      ? active
      : undefined;

  function changeUrl(value: string) {
    touched.current = true;
    serial.current++;
    input(value);
    snapshotSet(undefined);
    scanFail("");
    checkingSet(false);
    setGoal("");
    setRev(undefined);
    setRevMessage("");
    setRevError("");
    fail("");
    toggle(false);
    show("Etage");
    select(50);
    if (active?.demo) set(undefined);
  }

  async function scan() {
    const id = ++serial.current;
    checkingSet(true);
    scanFail("");
    snapshotSet(undefined);
    try {
      const result = await quickCheck(repo);
      if (id !== serial.current) throw Error("Projektwechsel");
      snapshotSet(result);
      return result;
    } catch (e) {
      if (id === serial.current) scanFail(String(e));
      throw e;
    } finally {
      if (id === serial.current) checkingSet(false);
    }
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
    const el = document.getElementById("tower") as HTMLDetailsElement | null;
    if (el) el.open = true;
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

  function openFloorZoom(i: number) {
    select(i);
    setZoomedFloor(i);
  }

  function handleClusterPill(clusterName: string | null, floorId?: number) {
    setActiveCluster(clusterName);
    setDockTab(clusterName ? "Hubs" : "Tower");
    if (clusterName === null) {
      setZoomedFloor(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (floorId !== undefined) {
      select(floorId);
      const el = document.getElementById("tower") as HTMLDetailsElement | null;
      if (el) el.open = true;
      requestAnimationFrame(() =>
        document.getElementById("b" + floorId)?.scrollIntoView({ block: "center", behavior: "smooth" }),
      );
    }
  }

  function sendDraftToStudio(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setZoomedFloor(null);
    setDockTab("Studio");
    const studioEl = document.querySelector(".studio") as HTMLDetailsElement | null;
    if (studioEl) studioEl.open = true;
    requestAnimationFrame(() => {
      const area = studioEl?.querySelector('textarea[aria-label="DeepAgent Auftrag"]') as HTMLTextAreaElement | null;
      if (area) {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        setter?.call(area, trimmed);
        area.dispatchEvent(new Event("input", { bubbles: true }));
        area.focus();
      }
      studioEl?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  }

  function goDock(next: "Tower" | "Hubs" | "Studio" | "Sprints" | "Umsatz") {
    setDockTab(next);
    setZoomedFloor(null);
    if (next === "Tower") {
      setActiveCluster(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (next === "Hubs") {
      const el = document.getElementById("tower") as HTMLDetailsElement | null;
      if (el) el.open = true;
      el?.scrollIntoView({ block: "start", behavior: "smooth" });
    } else if (next === "Studio") {
      const studioEl = document.querySelector(".studio") as HTMLDetailsElement | null;
      if (studioEl) studioEl.open = true;
      studioEl?.scrollIntoView({ block: "start", behavior: "smooth" });
    } else if (next === "Sprints") {
      const spEl = document.getElementById("sprints-section");
      if (spEl) spEl.scrollIntoView({ block: "start", behavior: "smooth" });
      else {
        const el = document.getElementById("tower") as HTMLDetailsElement | null;
        if (el) el.open = true;
        show("Etage");
        select(10);
      }
    } else if (next === "Umsatz") {
      const el = document.getElementById("tower") as HTMLDetailsElement | null;
      if (el) el.open = true;
      show("Umsatz");
      requestAnimationFrame(() =>
        document.getElementById("floor-detail")?.scrollIntoView({ block: "start", behavior: "smooth" }),
      );
    }
  }

  useEffect(() => {
    if (offline) return;
    const es = new EventSource(base + "events/stream");
    es.onmessage = (e) => {
      connect(true);
      const next: Run | undefined = JSON.parse(e.data) ?? undefined;
      if (next && !next.demo && !touched.current) {
        input(next.githubUrl);
        touched.current = true;
      }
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
    const version = serial.current;
    try {
      const summary = await loadRevenue();
      if (serial.current !== version) return;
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
      if (!key) {
        show("Freigaben");
        const el = document.getElementById("tower") as HTMLDetailsElement | null;
        if (el) el.open = true;
      }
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
                    expectedSha: snapshot?.commitSha,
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
  const repairUsed = r?.artifacts.filter((a) => a.sourceFloorId === 10).length ?? 0;
  const revTotalEur = rev?.totals.find((t) => t.currency === "EUR");
  const revDisplay = revTotalEur
    ? `${(revTotalEur.amountCents / 100).toLocaleString("de-DE", { maximumFractionDigits: 0 })} €`
    : offline
      ? "—"
      : "0 €";
  const projectLabel = r?.demo
    ? "Atelier Lichtwerk"
    : repo.split("/").pop() || "Nexus-Tower";

  return (
    <main className="ag-shell">
      {/* Top Aurora-Glass Header */}
      <header className="ag-topbar">
        <div className="ag-brand">
          <svg
            width="26"
            height="30"
            viewBox="0 0 36 42"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="agLogoGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#a78bfa" />
                <stop offset="50%" stopColor="#38bdf8" />
                <stop offset="100%" stopColor="#2dd4bf" />
              </linearGradient>
            </defs>
            <path
              d="M18 2L31 12v18L18 40 5 30V12L18 2Z"
              fill="rgba(56,189,248,0.12)"
              stroke="url(#agLogoGrad)"
              strokeWidth="2.2"
            />
            <path d="M18 6v28M10 15l8 5 8-5" stroke="url(#agLogoGrad)" strokeWidth="1.7" />
          </svg>
          <h1>
            NexusTower <em>OS</em>
          </h1>
          <span className="ag-ver">0.6.2</span>
        </div>
        <small className={`ag-live-pill${offline ? " offline" : ""}`}>
          {offline
            ? "0.6.2 · LOKAL"
            : online
              ? "● API VERBUNDEN"
              : "○ VERBINDE"}
        </small>
      </header>

      {/* Floating Pill Nav: Dedicated Tower Hub + 8 Real Clusters */}
      <nav className="ag-pill-nav" aria-label="Tower und Bereiche">
        <button
          type="button"
          className={`ag-pill${activeCluster === null ? " active" : ""}`}
          aria-pressed={activeCluster === null}
          onClick={() => handleClusterPill(null)}
        >
          Tower
        </button>
        {CLUSTERS.map((c) => (
          <button
            type="button"
            key={c.name}
            className={`ag-pill${activeCluster === c.name ? " active" : ""}`}
            aria-pressed={activeCluster === c.name}
            onClick={() => handleClusterPill(c.name, c.floorId)}
          >
            {c.name}
          </button>
        ))}
      </nav>

      {/* Aurora-Glass Cockpit Grid */}
      <div className="ag-cockpit-grid">
        {/* LEFT: Prominent 3D Glass Tower Hub Card */}
        <section className="ag-tower-card" aria-label="Nexus-Tower 3D Hub">
          <div className="ag-tower-card-head">
            <div>
              <h2>{projectLabel}</h2>
              <p>
                {floors.length} Etagen · {CLUSTERS.length} Bereiche
                {snapshot ? ` · ${snapshot.sha}` : ""}
              </p>
            </div>
            <span className="ag-branch-chip">
              {r?.demo ? "DEMO" : snapshot?.metadata?.defaultBranch ?? "main"}
            </span>
          </div>

          <GlassTower3D
            floors={floors}
            selectedId={id}
            activeCluster={activeCluster}
            stateOf={state}
            onSelectFloor={openFloorZoom}
          />

          <div className="ag-tower-actions">
            {!offline && (
              <button
                className="primary"
                disabled={running || !url}
                onClick={() => action(false)}
              >
                Entwicklung starten ↗
              </button>
            )}
            <button
              className={offline ? "primary" : ""}
              disabled={running}
              onClick={() => action(true)}
            >
              ▷ Demo starten
            </button>
            <button
              className="ag-autopilot-btn"
              disabled={running}
              aria-pressed={auto}
              onClick={() => toggle(!auto)}
            >
              Autopilot {auto ? "● Ein" : "○ Aus"}
            </button>
          </div>
          <p className="ag-action-hint">
            {error ||
              (pending
                ? "Neuer Lauf ersetzt die aktuelle Freigabeansicht."
                : "Etage auf dem Glasturm antippen für die 3D-Innenansicht.")}
          </p>
        </section>

        {/* RIGHT: Honest KPIs + Active Floor Snapshot + Quick DeepAgent Studio */}
        <div className="ag-right-stack">
          <div className="ag-kpi-strip" aria-label="Kennzahlen">
            <div className="ag-kpi-item">
              <strong>{floors.length}</strong>
              <span>Etagen</span>
            </div>
            <div className="ag-kpi-item">
              <strong>{availableWorkers.size}</strong>
              <span>Worker</span>
            </div>
            <div className="ag-kpi-item">
              <strong>
                {repairUsed}/{r?.maxRepairs ?? maxRepairs}
              </strong>
              <span>Loops</span>
            </div>
            <div className="ag-kpi-item">
              <strong>{revDisplay}</strong>
              <span>Umsatz</span>
            </div>
          </div>

          <section className="ag-active-card">
            <div className="ag-active-top">
              <div>
                <small>
                  {f.code} · {f.cluster.toUpperCase()}
                </small>
                <div className="ag-active-title">
                  {f.code} · {f.name}
                </div>
                <p className="ag-active-sub">
                  {f.agentRole.replace(/([a-z])([A-Z])/g, "$1 $2")} ·{" "}
                  {labels[state(id)] ?? state(id)}
                </p>
              </div>
              <button type="button" onClick={() => openFloorZoom(id)}>
                3D öffnen
              </button>
            </div>

            {/* Desktop compact live 3D cutaway preview */}
            <div className="ag-desktop-preview">
              <FloorZoomView
                floor={f}
                status={state(id)}
                run={r}
                workerRole={role(id)}
                toolName={toolName}
                compact
              />
              <div className="ag-desktop-preview-meta">
                <StatusBadge status={state(id)} />
                <p>{f.systemPrompt}</p>
                <div className="capability-list">
                  {f.allowedTools.slice(0, 4).map((t) => (
                    <span className="tool-chip" key={t}>
                      {toolName(t)}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Quick DeepAgent Studio launcher */}
            <form
              className="ag-quick-studio-input"
              onSubmit={(e) => {
                e.preventDefault();
                sendDraftToStudio(quickDraft);
                setQuickDraft("");
              }}
            >
              <input
                type="text"
                maxLength={400}
                value={quickDraft}
                onChange={(e) => setQuickDraft(e.target.value)}
                placeholder="Auftrag an DeepAgent …"
                aria-label="Schnellauftrag an DeepAgent"
              />
              <button
                type="submit"
                className="ag-send-btn"
                disabled={!quickDraft.trim()}
                aria-label="In Studio öffnen"
              >
                →
              </button>
            </form>
          </section>

          <QuickPanel
            url={url}
            setUrl={changeUrl}
            report={snapshot}
            busy={checking}
            error={scanError}
            check={() => void scan().catch(() => {})}
          />
        </div>
      </div>

      {/* DeepAgent Studio & Server History */}
      <Studio
        key={repo}
        repo={repo}
        snapshot={snapshot}
        scan={scan}
        offline={offline}
        run={r}
        maxRepairs={maxRepairs}
      />
      {!offline && <RunPanel run={active} select={changeUrl} />}
      {r && !r.demo && (
        <div id="sprints-section">
          <SprintsPanel key={r.traceId} offline={offline} />
        </div>
      )}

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
          <small>AI ENGINEERING · {r.traceId?.slice(0, 8)}</small>
          <p>
            Commit {String(r.artifacts[0]?.content.sha ?? "ausstehend")} ·{" "}
            {r.events[0]?.message}
          </p>
          {r.artifacts
            .filter((a) => a.sourceFloorId === 9)
            .map((a) => (
              <details key={a.id}>
                <summary>
                  Prüfprotokoll · {String(a.content.loopState ?? "offen")}
                </summary>
                <p>
                  Ausgangstest {String(a.content.baselineStatus ?? "offen")} ·
                  Build {String(a.content.buildStatus ?? "offen")} · Exitcode{" "}
                  {String(a.content.exitCode ?? "offen")}
                </p>
                <pre>
                  {a.content.job
                    ? JSON.stringify(a.content.job, null, 2)
                    : String(a.content.diff ?? "")}
                </pre>
                <a
                  download={"Pruefung-" + r.traceId + ".json"}
                  href={
                    "data:text/plain;charset=utf-8," +
                    encodeURIComponent(
                      JSON.stringify(
                        { repo: r.githubUrl, traceId: r.traceId, artifact: a },
                        null,
                        2,
                      ),
                    )
                  }
                >
                  Protokoll herunterladen ↓
                </a>
              </details>
            ))}
          <h4>{r.goal || "Automatische Codeanalyse"}</h4>
          <p>
            Loop Engineering · {repairUsed} / {r.maxRepairs ?? 2} Korrekturen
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

      {/* Full 51-Floor Agent Tower Shaft & Detail Inspector */}
      <details id="tower">
        <summary>Agenten-Tower · 51 Etagen, Freigaben und Logs</summary>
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
                    <span className="floor-agent">
                      {x.agentRole.replace(/([a-z])([A-Z])/g, "$1 $2")}
                    </span>
                    <span className="floor-tools">
                      {x.allowedTools.slice(0, 3).map((tool) => (
                        <span className="tool-chip" key={tool}>
                          {toolName(tool)}
                        </span>
                      ))}
                      {x.allowedTools.length > 3 && (
                        <span className="tool-chip more-tools">
                          +{x.allowedTools.length - 3}
                        </span>
                      )}
                    </span>
                    <span
                      className={`worker-state${availableWorkers.has(x.floorId) ? " available" : " unavailable"}`}
                    >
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
                    <button
                      type="button"
                      onClick={() => openFloorZoom(id)}
                      style={{ marginLeft: "auto", minHeight: 34, padding: "4px 11px", fontSize: 12 }}
                    >
                      3D-Ansicht
                    </button>
                  </div>
                  <section className="agent-detail">
                    <div className="detail-heading">
                      <span className="agent-orb" aria-hidden="true">
                        ✦
                      </span>
                      <div>
                        <small>AGENT DIESER ETAGE</small>
                        <h4>{f.agentRole.replace(/([a-z])([A-Z])/g, "$1 $2")}</h4>
                      </div>
                    </div>
                    <p className="capability-title">Zugeordnete Fähigkeiten</p>
                    <div className="capability-list">
                      {f.allowedTools.map((tool) => (
                        <span className="tool-chip" key={tool}>
                          {toolName(tool)}
                        </span>
                      ))}
                    </div>
                    <p
                      className={`worker-note${availableWorkers.has(id) ? " available" : " unavailable"}`}
                    >
                      {role(id) +
                        " · " +
                        (id === 46
                          ? "Veröffentlichung bleibt gesperrt."
                          : offline
                            ? "Offline stehen Demo und Pfadprüfung bereit."
                            : "Eine zugewiesene Rolle ist noch kein Ausführungsbeleg.")}
                    </p>
                  </section>
                  <Research key={repo + id} id={id} offline={offline} />
                  {signals[id] && (
                    <pre>
                      {JSON.stringify(
                        audit(
                          id,
                          offline
                            ? paths
                            : r?.artifacts.find((a) => a.sourceFloorId === 0)
                                ?.content,
                        ),
                        null,
                        2,
                      )}
                    </pre>
                  )}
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
                      <div className="my-2">
                        <StatusBadge status={x.status} />
                      </div>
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

      {/* Animated Full-Screen 3D Floor Zoom Overlay */}
      {zoomedFloor !== null && floors[zoomedFloor] && (
        <div
          className="ag-zoom-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${floors[zoomedFloor].code} ${floors[zoomedFloor].name} Live-Inspektor`}
          onKeyDown={(e) => {
            if (e.key === "Escape") setZoomedFloor(null);
          }}
        >
          <FloorZoomView
            floor={floors[zoomedFloor]}
            status={state(zoomedFloor)}
            run={r}
            workerRole={role(zoomedFloor)}
            toolName={toolName}
            onBack={() => setZoomedFloor(null)}
            onSendCommand={sendDraftToStudio}
            onOpenDetails={() => {
              const target = zoomedFloor;
              setZoomedFloor(null);
              jump(target);
            }}
          />
        </div>
      )}

      {/* Mobile 5-Tab Bottom Navigation Dock */}
      <nav className="ag-bottom-dock" aria-label="Schnellnavigation">
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Tower" && zoomedFloor === null ? " active" : ""}`}
          onClick={() => goDock("Tower")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L18 6v14H6V6l6-4Z" />
            <path d="M9 10h6M9 14h6M10 20v-3h4v3" />
          </svg>
          <span>Tower</span>
        </button>
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Hubs" ? " active" : ""}`}
          onClick={() => goDock("Hubs")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="4" width="6" height="6" rx="1.5" />
            <rect x="14" y="4" width="6" height="6" rx="1.5" />
            <rect x="4" y="14" width="6" height="6" rx="1.5" />
            <rect x="14" y="14" width="6" height="6" rx="1.5" />
          </svg>
          <span>Hubs</span>
        </button>
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Studio" ? " active" : ""}`}
          onClick={() => goDock("Studio")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4V6Z" />
          </svg>
          <span>Studio</span>
        </button>
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Sprints" ? " active" : ""}`}
          onClick={() => goDock("Sprints")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="6" cy="6" r="2.5" />
            <circle cx="18" cy="6" r="2.5" />
            <circle cx="12" cy="18" r="2.5" />
            <path d="M8.5 7.5 11 16M15.5 7.5 13 16M8.5 6h7" />
          </svg>
          <span>Sprints</span>
        </button>
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Umsatz" ? " active" : ""}`}
          onClick={() => goDock("Umsatz")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 19h16M7 15v-4M12 15V7M17 15v-6" />
          </svg>
          <span>Umsatz</span>
        </button>
      </nav>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
