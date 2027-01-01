import React from "react";
import type { CloudComputerStatus } from "../../../packages/shared-types/src/mission.ts";

function conclusionLabel(status: string, conclusion: string | null) {
  if (conclusion === "success") return "Grün";
  if (conclusion === "failure") return "Fehler";
  if (conclusion === "cancelled") return "Abgebrochen";
  if (status === "in_progress" || status === "queued") return "Läuft";
  return conclusion ?? status;
}

function conclusionTone(status: string, conclusion: string | null) {
  if (conclusion === "success") return "ok";
  if (conclusion === "failure" || conclusion === "cancelled") return "locked";
  if (status === "in_progress" || status === "queued") return "info";
  return "warn";
}

function codespaceStateLabel(state: string) {
  const s = state.toLowerCase();
  if (s === "available") return "Läuft";
  if (s === "starting" || s === "queued" || s === "rebuilding") return "Startet";
  if (s === "shutdown" || s === "stopped") return "Gestoppt";
  if (s === "shuttingdown") return "Stoppt";
  return state;
}

function codespaceStateTone(state: string) {
  const s = state.toLowerCase();
  if (s === "available") return "ok";
  if (s === "starting" || s === "queued" || s === "rebuilding" || s === "shuttingdown") return "info";
  return "muted";
}

export function CloudTab({
  status,
  loading,
  analyzing,
  codespaceBusy,
  error,
  onRefresh,
  onAnalyze,
  onCreateCodespace,
  onControlCodespace,
  onOpenImport,
}: {
  status: CloudComputerStatus | null;
  loading: boolean;
  analyzing: boolean;
  codespaceBusy: string | null;
  error: string;
  onRefresh: () => void;
  onAnalyze: () => void;
  onCreateCodespace: () => void;
  onControlCodespace: (name: string, action: "start" | "stop") => void;
  onOpenImport: () => void;
}) {
  const cs = status?.codespaces;
  const ac = status?.actions;
  const wk = status?.analysisWorker;
  const sb = status?.sandboxAdapter;

  return (
    <div className="ag-tab-stack">
      <div className="ag-section-head">
        <div>
          <small>KOSTENLOS · MIT NETZWERK</small>
          <h2>Cloud-Computer</h2>
          <p>
            {status?.repo
              ? `Verbunden mit ${status.repo}${status.branch ? ` (${status.branch})` : ""}`
              : "Lade ein GitHub-Repo über +, um Codespaces und CI-Läufe direkt zu verbinden."}
          </p>
        </div>
        <button type="button" className="ag-pill-action" disabled={loading} onClick={onRefresh}>
          {loading ? "…" : "Aktualisieren"}
        </button>
      </div>

      {error && (
        <div className="ag-sheet-error" role="alert">
          {error}
        </div>
      )}

      {/* 1. GitHub Codespaces */}
      <section className="ag-glass-card ag-cloud-card">
        <div className="ag-row-between">
          <div>
            <small>FULL VM · TERMINAL & NETZWERK</small>
            <h3>GitHub Codespaces</h3>
          </div>
          <span
            className={`ag-mini-chip ${
              cs?.connected ? "ok" : cs?.status === "live" ? "info" : "warn"
            }`}
          >
            {cs?.connected
              ? "Verbunden"
              : cs?.status === "live"
                ? "Bereit · Token für Fernsteuerung"
                : "Repo nötig"}
          </span>
        </div>
        <p>
          {cs?.quotaSummary ?? "Kontingent und Kosten vor dem Start bei GitHub prüfen."}
        </p>
        <p className="ag-cloud-note">
          {cs?.note ??
            "Direktlink funktioniert sofort im Browser. Für Fernsteuerung (Start/Stop/Neu anlegen) auf Render GITHUB_TOKEN mit minimalen Rechten setzen: Codespaces (Read & write), Metadata (Read), optional Contents & Actions (Read)."}
        </p>

        {cs?.connected && cs.items.length > 0 && (
          <div className="ag-runs-list" aria-label="Vorhandene GitHub Codespaces">
            {cs.items.map((item) => {
              const running = item.state.toLowerCase() === "available";
              const itemBusy = codespaceBusy === item.name;
              return (
                <div key={item.name} className="ag-cs-row">
                  <div className="ag-run-main">
                    <strong>{item.displayName}</strong>
                    <small>
                      {item.repository ?? "Repository offen"}
                      {item.machine ? ` · ${item.machine}` : ""}
                    </small>
                  </div>
                  <div className="ag-cs-controls">
                    <span className={`ag-mini-chip ${codespaceStateTone(item.state)}`}>
                      {codespaceStateLabel(item.state)}
                    </span>
                    {item.webUrl && (
                      <a
                        className="ag-cs-btn"
                        href={item.webUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Öffnen ↗
                      </a>
                    )}
                    <button
                      type="button"
                      className="ag-cs-btn"
                      disabled={(!running && !cs?.startAllowed) || itemBusy || codespaceBusy !== null}
                      onClick={() => onControlCodespace(item.name, running ? "stop" : "start")}
                    >
                      {itemBusy ? "…" : running ? "Stop" : "Start"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="ag-cloud-actions">
          {cs?.connected && status?.repo && (
            <button
              type="button"
              className="primary"
              disabled={!cs?.startAllowed || codespaceBusy !== null}
              onClick={onCreateCodespace}
            >
              {codespaceBusy === "__create__"
                ? "Startet Codespace …"
                : "Neuen 2-Core-Codespace starten"}
            </button>
          )}
          {cs?.launchUrl && !cs.startAllowed ? <p>Start gesperrt. Der Betreiber muss das Kostenlimit prüfen und den Start freigeben.</p> : cs?.launchUrl ? (
            <a
              className={cs.connected ? "ag-link-secondary" : "ag-link-primary"}
              href={cs.launchUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              In Codespaces öffnen ↗
            </a>
          ) : (
            <button type="button" className="primary" onClick={onOpenImport}>
              + Repo laden für Codespaces
            </button>
          )}
        </div>
      </section>

      {/* 2. GitHub Actions Cloud-Runner */}
      <section className="ag-glass-card ag-cloud-card">
        <div className="ag-row-between">
          <div>
            <small>CLOUD-RUNNER · ÖFFENTLICH FREI</small>
            <h3>GitHub Actions</h3>
          </div>
          <span
            className={`ag-mini-chip ${
              ac?.status === "live" ? "ok" : ac?.status === "unavailable" ? "locked" : "warn"
            }`}
          >
            {ac?.status === "live"
              ? "Live"
              : ac?.status === "empty"
                ? "Keine Läufe"
                : ac?.status === "unavailable"
                  ? "Limit / Fehler"
                  : "Repo nötig"}
          </span>
        </div>
        <p className="ag-cloud-note">
          {ac?.note ?? "Liest echte letzte Workflow-Läufe des geladenen öffentlichen Repos."}
        </p>

        {ac?.runs && ac.runs.length > 0 && (
          <div className="ag-runs-list">
            {ac.runs.map((run) => (
              <a
                key={run.id}
                href={run.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ag-run-row"
              >
                <div className="ag-run-main">
                  <strong>{run.name}</strong>
                  <small>
                    {run.branch} · {run.sha} · {run.event}
                  </small>
                </div>
                <span className={`ag-mini-chip ${conclusionTone(run.status, run.conclusion)}`}>
                  {conclusionLabel(run.status, run.conclusion)}
                </span>
              </a>
            ))}
          </div>
        )}

        {ac?.runsUrl && (
          <div className="ag-cloud-actions">
            <a className="ag-link-secondary" href={ac.runsUrl} target="_blank" rel="noopener noreferrer">
              Alle Läufe auf GitHub ↗
            </a>
          </div>
        )}
      </section>

      {/* 3. Read-only Network Analysis Worker */}
      <section className="ag-glass-card ag-cloud-card">
        <div className="ag-row-between">
          <div>
            <small>READ-ONLY · KEINE PUBLIC-SHELL</small>
            <h3>Netzwerk-Analyse-Worker</h3>
          </div>
          <span className="ag-mini-chip ok">Live · sicher</span>
        </div>
        <p className="ag-cloud-note">
          {wk?.note ?? "Führt sichere Read-Only-Prüfungen auf dem geladenen Repo durch (kein offenes Shell-RCE)."}
        </p>
        <div className="ag-cloud-actions">
          <button type="button" className="primary" disabled={analyzing} onClick={onAnalyze}>
            {analyzing ? "Prüft …" : "Read-Only-Check starten"}
          </button>
        </div>

        {wk?.lastReport && (
          <div className="ag-checks-list">
            <small>
              Letzter Lauf · {wk.lastReport.durationMs} ms · {wk.lastReport.checkedAt.slice(11, 19)} UTC
            </small>
            {wk.lastReport.checks.map((c) => (
              <div key={c.id} className="ag-check-row">
                <div>
                  <strong>{c.label}</strong>
                  <span>{c.detail}</span>
                </div>
                <span className={`ag-mini-chip ${c.status === "ok" ? "ok" : c.status === "warn" ? "warn" : "info"}`}>
                  {c.status === "ok" ? "OK" : c.status === "warn" ? "Hinweis" : "Info"}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. Optional Remote Sandbox Adapter */}
      <section className="ag-glass-card ag-cloud-card">
        <div className="ag-row-between">
          <div>
            <small>E2B · FREESTYLE · DAYTONA</small>
            <h3>Remote-Sandbox-Adapter</h3>
          </div>
          <span className={`ag-mini-chip ${sb?.status === "configured" ? "ok" : "muted"}`}>
            {sb?.label ?? "Optional · nicht konfiguriert"}
          </span>
        </div>
        <p className="ag-cloud-note">
          {sb?.note ?? "Optional per API-Key (NEXUS_SANDBOX_PROVIDER / NEXUS_SANDBOX_API_KEY) anbindbar."}
        </p>
      </section>
    </div>
  );
}
