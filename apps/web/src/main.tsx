import { ProjectMemory } from "./ProjectNotes.tsx";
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
import { ImportSheet } from "./ImportSheet.tsx";
import { MissionsTab } from "./MissionsTab.tsx";
import { CloudTab } from "./CloudTab.tsx";
import {
  importGitHubProjectOffline,
  loadOfflineCloudStatus,
  listGitHubRepositoriesOffline,
} from "./offlineImport.ts";
import type {
  CloudAnalysisReport,
  CloudComputerStatus,
  ImportedProjectSnapshot,
  RepoListResponse,
} from "../../../packages/shared-types/src/mission.ts";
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
const STORAGE_PROJECT_KEY = "nexustower.importedProject.v1";

type DockTab = "Turm" | "Missionen" | "Cloud" | "Studio" | "Mehr";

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

function loadSavedOfflineProject(): ImportedProjectSnapshot | null {
  try {
    const raw = localStorage.getItem(STORAGE_PROJECT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ImportedProjectSnapshot;
    return parsed?.repo && parsed?.clusters ? parsed : null;
  } catch {
    return null;
  }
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
    [zoomedFloor, setZoomedFloor] = useState<number | null>(null),
    [dockTab, setDockTab] = useState<DockTab>("Turm"),
    [importOpen, setImportOpen] = useState(false),
    [importBusy, setImportBusy] = useState(false),
    [importError, setImportError] = useState(""),
    [repoList, setRepoList] = useState<RepoListResponse | null>(null),
    [repoListLoading, setRepoListLoading] = useState(false),
    [repoListError, setRepoListError] = useState(""),
    [project, setProject] = useState<ImportedProjectSnapshot | null>(() =>
      offline ? loadSavedOfflineProject() : null,
    ),
    [cloudStatus, setCloudStatus] = useState<CloudComputerStatus | null>(null),
    [cloudLoading, setCloudLoading] = useState(false),
    [cloudAnalyzing, setCloudAnalyzing] = useState(false),
    [codespaceBusy, setCodespaceBusy] = useState<string | null>(null),
    [cloudError, setCloudError] = useState(""),
    [offlineReport, setOfflineReport] = useState<CloudAnalysisReport | null>(null);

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
    const reqId = ++serial.current;
    checkingSet(true);
    scanFail("");
    snapshotSet(undefined);
    try {
      const result = await quickCheck(repo);
      if (reqId !== serial.current) throw Error("Projektwechsel");
      snapshotSet(result);
      return result;
    } catch (e) {
      if (reqId === serial.current) scanFail(String(e));
      throw e;
    } finally {
      if (reqId === serial.current) checkingSet(false);
    }
  }

  async function refreshCloud(targetProject?: ImportedProjectSnapshot | null) {
    const effective = targetProject !== undefined ? targetProject : project;
    setCloudLoading(true);
    setCloudError("");
    try {
      if (offline) {
        const next = await loadOfflineCloudStatus(effective, offlineReport);
        setCloudStatus(next);
        return;
      }
      const query = effective?.repo ? `?repo=${encodeURIComponent(effective.repo)}` : "";
      const res = await fetch(`${base}cloud${query}`);
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "Cloud-Status nicht erreichbar");
      setCloudStatus(data as CloudComputerStatus);
    } catch (e) {
      setCloudError(e instanceof Error ? e.message : "Cloud-Status nicht erreichbar");
    } finally {
      setCloudLoading(false);
    }
  }

  async function runCloudAnalyze() {
    setCloudAnalyzing(true);
    setCloudError("");
    try {
      if (offline) {
        const checks = [
          {
            id: "repo",
            label: "Projektkontext",
            status: project ? ("ok" as const) : ("warn" as const),
            detail: project ? `${project.repo} (${project.branch})` : "Noch kein Repo über + geladen.",
          },
          {
            id: "f46",
            label: "F46-Guard",
            status: "ok" as const,
            detail: "Release-Gate ist lokal gesperrt.",
          },
          {
            id: "mode",
            label: "Ausführung",
            status: "info" as const,
            detail: "Offline-Modus · nur Read-Only-Prüfungen.",
          },
        ];
        const report: CloudAnalysisReport = {
          repo: project?.repo ?? null,
          branch: project?.branch ?? null,
          checkedAt: new Date().toISOString(),
          mode: "read-only",
          durationMs: 1,
          checks,
        };
        setOfflineReport(report);
        const next = await loadOfflineCloudStatus(project, report);
        setCloudStatus(next);
        return;
      }
      const res = await fetch(`${base}cloud/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(project?.repo ? { repo: project.repo } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "Read-Only-Analyse fehlgeschlagen");
      await refreshCloud(project);
    } catch (e) {
      setCloudError(e instanceof Error ? e.message : "Read-Only-Analyse fehlgeschlagen");
    } finally {
      setCloudAnalyzing(false);
    }
  }

  async function createCodespace() {
    if (offline || !project?.repo) return;
    setCodespaceBusy("__create__");
    setCloudError("");
    try {
      const res = await fetch(`${base}cloud/codespaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo: project.repo, branch: project.branch }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "Codespace konnte nicht erstellt werden.");
      await refreshCloud(project);
    } catch (e) {
      setCloudError(e instanceof Error ? e.message : "Codespace konnte nicht erstellt werden.");
    } finally {
      setCodespaceBusy(null);
    }
  }

  async function controlCodespace(name: string, action: "start" | "stop") {
    if (offline) return;
    setCodespaceBusy(name);
    setCloudError("");
    try {
      const res = await fetch(`${base}cloud/codespaces/${encodeURIComponent(name)}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || `Codespace-${action} fehlgeschlagen.`);
      await refreshCloud(project);
    } catch (e) {
      setCloudError(e instanceof Error ? e.message : `Codespace-${action} fehlgeschlagen.`);
    } finally {
      setCodespaceBusy(null);
    }
  }

  async function submitImport(payload: { repo: string; branch: string; focusNote: string }) {
    setImportBusy(true);
    setImportError("");
    try {
      let nextProject: ImportedProjectSnapshot;
      if (offline) {
        nextProject = await importGitHubProjectOffline(
          payload.repo,
          payload.branch || undefined,
          payload.focusNote || undefined,
        );
        try {
          localStorage.setItem(STORAGE_PROJECT_KEY, JSON.stringify(nextProject));
        } catch {
          // ignore storage quota errors
        }
      } else {
        const res = await fetch(`${base}project/import`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            repo: payload.repo,
            branch: payload.branch || undefined,
            focusNote: payload.focusNote || undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw Error(data.error || "Repository konnte nicht geladen werden.");
        nextProject = data.project as ImportedProjectSnapshot;
      }
      setProject(nextProject);
      input(nextProject.metadata.htmlUrl);
      touched.current = true;
      setImportOpen(false);
      setDockTab("Missionen");
      void refreshCloud(nextProject);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : "Repository konnte nicht geladen werden.");
    } finally {
      setImportBusy(false);
    }
  }

  async function loadRepos(refresh = false) {
    setRepoListLoading(true);
    setRepoListError("");
    try {
      if (offline) {
        const data = await listGitHubRepositoriesOffline();
        setRepoList(data);
      } else {
        const url = `${base}project/repos${refresh ? "?refresh=1" : ""}`;
        const res = await fetch(url);
        const data = await res.json();
        if (!res.ok) throw Error(data.error || "Repositories konnten nicht geladen werden.");
        setRepoList(data as RepoListResponse);
      }
    } catch (e) {
      setRepoListError(e instanceof Error ? e.message : "Repositories konnten nicht geladen werden.");
    } finally {
      setRepoListLoading(false);
    }
  }

  useEffect(() => {
    if (!importOpen) return;
    if (!repoList && !repoListLoading) {
      void loadRepos(false);
    }
  }, [importOpen]);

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
    setDockTab("Mehr");
    select(i);
    show("Etage");
    requestAnimationFrame(() => {
      const el = document.getElementById("tower") as HTMLDetailsElement | null;
      if (el) el.open = true;
      if (window.matchMedia("(max-width: 760px)").matches) {
        document.getElementById("floor-detail")?.scrollIntoView({
          block: "start",
          behavior: "smooth",
        });
      } else {
        document
          .getElementById("b" + i)
          ?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    });
  }

  function openFloorZoom(i: number) {
    select(i);
    setZoomedFloor(i);
  }

  function sendDraftToStudio(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setZoomedFloor(null);
    setDockTab("Studio");
    requestAnimationFrame(() => {
      const studioEl = document.querySelector(".studio") as HTMLDetailsElement | null;
      if (studioEl) studioEl.open = true;
      const area = studioEl?.querySelector(
        'textarea[aria-label="DeepAgent Auftrag"]',
      ) as HTMLTextAreaElement | null;
      if (area) {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value",
        )?.set;
        setter?.call(area, trimmed);
        area.dispatchEvent(new Event("input", { bubbles: true }));
        area.focus();
      }
    });
  }

  function goDock(next: DockTab) {
    setDockTab(next);
    setZoomedFloor(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (next === "Cloud") {
      void refreshCloud();
    }
  }

  useEffect(() => {
    if (offline) return;
    fetch(`${base}project`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.project?.repo) {
          const loaded = data.project as ImportedProjectSnapshot;
          setProject(loaded);
          if (!touched.current) {
            input(loaded.metadata.htmlUrl);
            touched.current = true;
          }
        }
      })
      .catch(() => {});
  }, []);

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
        setDockTab("Mehr");
        show("Freigaben");
        requestAnimationFrame(() => {
          const el = document.getElementById("tower") as HTMLDetailsElement | null;
          if (el) el.open = true;
        });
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

  return (
    <main className="ag-shell">
      {/* Minimal Aurora-Glass Header */}
      <header className="ag-topbar">
        <div className="ag-brand">
          <svg
            width="24"
            height="28"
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
            <path
              d="M18 6v28M10 15l8 5 8-5"
              stroke="url(#agLogoGrad)"
              strokeWidth="1.7"
            />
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

      {/* ==== TAB 1: TURM (Calm, radical declutter start screen) ==== */}
      {dockTab === "Turm" && (
        <section className="ag-home-stage" aria-label="Nexus-Tower Startansicht">
          <button
            type="button"
            className="ag-project-pill"
            onClick={() => {
              setImportError("");
              setImportOpen(true);
            }}
            aria-label={
              project
                ? `Aktives Projekt ${project.repo} auf ${project.branch} wechseln`
                : "Noch kein Projekt geladen — Repo über + laden"
            }
          >
            <span
              className="ag-dot"
              style={{ background: project ? "#34d399" : "#94a3b8" }}
            />
            <span className="ag-project-pill-text">
              {project
                ? `${project.repo} · ${project.branch}`
                : "Noch kein Projekt geladen"}
            </span>
            <span className="ag-project-pill-plus">+</span>
          </button>

          <GlassTower3D
            floors={floors}
            selectedId={id}
            clusterReports={project?.clusters}
            stateOf={state}
            onSelectFloor={openFloorZoom}
            onOpenImport={() => {
              setImportError("");
              setImportOpen(true);
            }}
          />

          <p className="ag-home-hint">
            {project
              ? `${project.filesCount} Dateien auf 4 Missions-Bereiche verteilt · Bereich antippen`
              : "+ am Hochhaus antippen, um ein GitHub-Repo zu laden"}
          </p>
        </section>
      )}

      {/* ==== TAB 2: MISSIONEN (4 structured mission clusters) ==== */}
      {dockTab === "Missionen" && (
        <MissionsTab
          project={project}
          floors={floors}
          onOpenImport={() => {
            setImportError("");
            setImportOpen(true);
          }}
          onOpenFloor={openFloorZoom}
          onOpenFullTower={() => goDock("Mehr")}
        />
      )}

      {/* ==== TAB 3: CLOUD (Free Cloud Computer Hub) ==== */}
      {dockTab === "Cloud" && (
        <CloudTab
          status={cloudStatus}
          loading={cloudLoading}
          analyzing={cloudAnalyzing}
          codespaceBusy={codespaceBusy}
          error={cloudError}
          onRefresh={() => void refreshCloud()}
          onAnalyze={() => void runCloudAnalyze()}
          onCreateCodespace={() => void createCodespace()}
          onControlCodespace={(name, action) => void controlCodespace(name, action)}
          onOpenImport={() => {
            setImportError("");
            setImportOpen(true);
          }}
        />
      )}

      {/* ==== TAB 4: STUDIO (DeepAgent + QuickPanel + Runs + Sprints) ==== */}
      {dockTab === "Studio" && (
        <div className="ag-tab-stack">
          <div className="ag-section-head">
            <div>
              <small>DEEPAGENT</small>
              <h2>Studio</h2>
              <p>Aufträge, Schnellprüfung und laufende Entwicklungsläufe.</p>
            </div>
            <button
              type="button"
              className="ag-pill-action"
              onClick={() => {
                setImportError("");
                setImportOpen(true);
              }}
            >
              + Repo
            </button>
          </div>

          <QuickPanel
            url={url}
            setUrl={changeUrl}
            report={snapshot}
            busy={checking}
            error={scanError}
            check={() => void scan().catch(() => {})}
          />

          <Studio
            key={repo}
            repo={repo}
            snapshot={snapshot}
            scan={scan}
            offline={offline}
            run={r}
            maxRepairs={maxRepairs}
            defaultOpen
          />

          {!offline && <ProjectMemory key={`memory:${repo}`} repo={repo} />}
          {!offline && <RunPanel run={active} select={changeUrl} />}
          {r && !r.demo && (
            <div id="sprints-section">
              <SprintsPanel key={r.traceId} offline={offline} />
            </div>
          )}
        </div>
      )}

      {/* ==== TAB 5: MEHR (51 Floors, Demo/Autopilot, AI Engineering, Legal) ==== */}
      {dockTab === "Mehr" && (
        <div className="ag-tab-stack">
          <div className="ag-section-head">
            <div>
              <small>STEUERUNG &amp; DETAILS</small>
              <h2>Mehr</h2>
              <p>Alle 51 Etagen, Simulation, Freigaben, Logs und Rechtliches.</p>
            </div>
          </div>

          <section className="ag-glass-card">
            <div className="ag-tower-actions" style={{ marginTop: 0 }}>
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
            {(error || pending > 0) && (
              <p className="ag-action-hint">
                {error || "Neuer Lauf ersetzt die aktuelle Freigabeansicht."}
              </p>
            )}
          </section>

          {!offline && (
            <details>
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
            <section>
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
                          style={{
                            marginLeft: "auto",
                            minHeight: 34,
                            padding: "4px 11px",
                            fontSize: 12,
                          }}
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

          {/* Legal & Security Footer Card */}
          <section className="ag-glass-card ag-legal-card">
            <small>SICHERHEIT &amp; RECHTLICHES</small>
            <p>
              F46-Guard ist im Code strikt gesperrt. Keine Veröffentlichung ohne
              ausdrückliche manuelle Freigabe.
            </p>
            <div className="ag-legal-links">
              <a href="/privacy">Datenschutz</a>
              <a href="/impressum">Impressum</a>
            </div>
          </section>
        </div>
      )}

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
            analysis={project?.floors[zoomedFloor]}
            projectRepo={project?.repo}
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

      {/* + Repo Import Sheet */}
      <ImportSheet
        open={importOpen}
        defaultRepo={project?.repo ?? repo.replace("https://github.com/", "")}
        busy={importBusy}
        error={importError}
        repoList={repoList}
        repoListLoading={repoListLoading}
        repoListError={repoListError}
        onRefreshRepos={() => void loadRepos(true)}
        onClose={() => setImportOpen(false)}
        onSubmit={(payload) => void submitImport(payload)}
      />

      {/* Centered 5-Tab Bottom Navigation Dock (Desktop & Mobile) */}
      <nav className="ag-bottom-dock" aria-label="Hauptnavigation">
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Turm" && zoomedFloor === null ? " active" : ""}`}
          aria-current={dockTab === "Turm" ? "page" : undefined}
          onClick={() => goDock("Turm")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L18 6v14H6V6l6-4Z" />
            <path d="M9 10h6M9 14h6M10 20v-3h4v3" />
          </svg>
          <span>Turm</span>
        </button>
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Missionen" ? " active" : ""}`}
          aria-current={dockTab === "Missionen" ? "page" : undefined}
          onClick={() => goDock("Missionen")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="4" width="6" height="6" rx="1.5" />
            <rect x="14" y="4" width="6" height="6" rx="1.5" />
            <rect x="4" y="14" width="6" height="6" rx="1.5" />
            <rect x="14" y="14" width="6" height="6" rx="1.5" />
          </svg>
          <span>Missionen</span>
        </button>
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Cloud" ? " active" : ""}`}
          aria-current={dockTab === "Cloud" ? "page" : undefined}
          onClick={() => goDock("Cloud")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17.5 19H7a4 4 0 0 1-.8-7.9A5.5 5.5 0 0 1 17 9.5a3.5 3.5 0 0 1 .5 9.5Z" />
          </svg>
          <span>Cloud</span>
        </button>
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Studio" ? " active" : ""}`}
          aria-current={dockTab === "Studio" ? "page" : undefined}
          aria-label="Entwicklungsstudio"
          onClick={() => goDock("Studio")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4V6Z" />
          </svg>
          <span>Studio</span>
        </button>
        <button
          type="button"
          className={`ag-dock-btn${dockTab === "Mehr" ? " active" : ""}`}
          aria-current={dockTab === "Mehr" ? "page" : undefined}
          onClick={() => goDock("Mehr")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="5" cy="12" r="1.5" />
            <circle cx="12" cy="12" r="1.5" />
            <circle cx="19" cy="12" r="1.5" />
          </svg>
          <span>Mehr</span>
        </button>
      </nav>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
