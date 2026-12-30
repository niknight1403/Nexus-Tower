import React, { useState } from "react";
import type { FloorDefinition } from "../../../packages/shared-types/src/tower.ts";
import type { Run } from "../../../packages/floor-engine/src/engine.ts";
import type { FloorAnalysis } from "../../../packages/shared-types/src/mission.ts";

const STATUS_LABELS: Record<string, string> = {
  IDLE: "Ausstehend",
  RUNNING: "Aktiv",
  SUCCESS: "Abgeschlossen",
  BLOCKED: "Gesperrt",
  FAILED: "Fehler",
  QUEUED: "Wartet",
  PENDING: "Freigabe erforderlich",
  APPROVED: "Freigegeben",
  REJECTED: "Abgelehnt",
};

interface StationSpec {
  id: string;
  label: string;
  icon: "shield" | "check" | "cube" | "lock" | "node";
  x: number;
  y: number;
  done: boolean;
  locked?: boolean;
  color: string;
}

function StationIcon({ kind, color }: { kind: StationSpec["icon"]; color: string }) {
  if (kind === "shield") {
    return (
      <path
        d="M0 -10 L8 -7 V1 C8 6 4 10 0 12 C-4 10 -8 6 -8 1 V-7 Z"
        fill={`${color}26`}
        stroke={color}
        strokeWidth="1.6"
      />
    );
  }
  if (kind === "check") {
    return (
      <>
        <circle cx="0" cy="0" r="10" fill={`${color}26`} stroke={color} strokeWidth="1.6" />
        <path d="M-4 0 L-1 3.5 L5 -3.5" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </>
    );
  }
  if (kind === "cube") {
    return (
      <>
        <polygon points="0,-10 9,-5 9,5 0,10 -9,5 -9,-5" fill={`${color}24`} stroke={color} strokeWidth="1.5" />
        <polyline points="-9,-5 0,0 9,-5" fill="none" stroke={color} strokeWidth="1.2" />
        <line x1="0" y1="0" x2="0" y2="10" stroke={color} strokeWidth="1.2" />
      </>
    );
  }
  if (kind === "lock") {
    return (
      <>
        <rect x="-7" y="-2" width="14" height="11" rx="2.5" fill={`${color}2c`} stroke={color} strokeWidth="1.6" />
        <path d="M-4 -2 V-6 A4 4 0 0 1 4 -6 V-2" fill="none" stroke={color} strokeWidth="1.6" />
        <circle cx="0" cy="3.5" r="1.4" fill={color} />
      </>
    );
  }
  return (
    <>
      <circle cx="0" cy="0" r="8.5" fill={`${color}26`} stroke={color} strokeWidth="1.5" />
      <circle cx="0" cy="0" r="3" fill={color} />
    </>
  );
}

function buildStations(
  floor: FloorDefinition,
  status: string,
  run: Run | undefined,
  toolName: (t: string) => string,
): { stations: StationSpec[]; doneCount: number; summaryLabel: string } {
  const hasArtifacts = !!run?.artifacts.some((a) => a.sourceFloorId === floor.floorId);
  const testPassed = !!run?.artifacts.some(
    (a) => a.sourceFloorId === 9 && (a.content.exitCode === 0 || a.content.loopState === "PASSED"),
  );
  const isF46 = floor.floorId === 46;

  if (isF46) {
    const securityDone = !!run?.artifacts.some((a) => a.sourceFloorId === 46 && a.content.securityOk === true);
    const buildDone = !!run?.artifacts.some((a) => a.sourceFloorId === 15 || a.content.buildStatus === "PASS");
    const stations: StationSpec[] = [
      { id: "security", label: "Security", icon: "shield", x: 108, y: 170, done: securityDone, color: securityDone ? "#34d399" : "#38bdf8" },
      { id: "tests", label: "Tests", icon: "check", x: 200, y: 128, done: testPassed, color: testPassed ? "#34d399" : "#2dd4bf" },
      { id: "build", label: "Build", icon: "cube", x: 292, y: 170, done: buildDone, color: buildDone ? "#34d399" : "#60a5fa" },
      { id: "gate", label: "Freigabe", icon: "lock", x: 200, y: 232, done: false, locked: true, color: "#fb7185" },
    ];
    const doneCount = stations.filter((s) => s.done).length;
    return { stations, doneCount, summaryLabel: `${doneCount} / 4 Gates` };
  }

  const tools = floor.allowedTools.slice(0, 4);
  const coords: Array<[number, number, StationSpec["icon"]]> = [
    [108, 170, "shield"],
    [200, 128, "check"],
    [292, 170, "cube"],
    [200, 232, "node"],
  ];
  const filled = tools.length >= 4 ? tools : [...tools, floor.code];
  const stations: StationSpec[] = filled.slice(0, 4).map((tool, i) => {
    const [x, y, icon] = coords[i];
    const done = status === "SUCCESS" || status === "APPROVED" || (hasArtifacts && i < 2);
    const friendly = tool === floor.code ? "Ausgabe" : toolName(tool);
    const words = friendly.split(/\s+/);
    const rawLabel = words[0].toLowerCase() === "all" && words[1] ? words[1] : words[0];
    return {
      id: `${floor.code}-${i}`,
      label: rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1, 14),
      icon: i === 3 && floor.floorId === 50 ? "lock" : icon,
      x,
      y,
      done,
      color: done ? "#34d399" : i % 2 === 0 ? "#38bdf8" : "#2dd4bf",
    };
  });
  const doneCount = stations.filter((s) => s.done).length;
  return { stations, doneCount, summaryLabel: `${doneCount} / ${stations.length} Module` };
}

export function FloorZoomView({
  floor,
  status,
  run,
  analysis,
  projectRepo,
  workerRole,
  toolName,
  onBack,
  onSendCommand,
  onOpenDetails,
  compact = false,
}: {
  floor: FloorDefinition;
  status: string;
  run?: Run;
  analysis?: FloorAnalysis;
  projectRepo?: string;
  workerRole: string;
  toolName: (t: string) => string;
  onBack?: () => void;
  onSendCommand?: (prompt: string) => void;
  onOpenDetails?: () => void;
  compact?: boolean;
}) {
  const [command, setCommand] = useState("");
  const isF46 = floor.floorId === 46;
  const effectiveStatus = isF46
    ? "BLOCKED"
    : status !== "IDLE"
      ? status
      : analysis?.status === "READY"
        ? "SUCCESS"
        : analysis?.status === "FINDING"
          ? "PENDING"
          : "IDLE";
  const accent = isF46
    ? "#fb7185"
    : effectiveStatus === "SUCCESS" || effectiveStatus === "APPROVED"
      ? "#34d399"
      : effectiveStatus === "RUNNING"
        ? "#38bdf8"
        : effectiveStatus === "PENDING"
          ? "#fbbf24"
          : "#2dd4bf";
  const badgeText = isF46
    ? "Gesperrt"
    : analysis && status === "IDLE"
      ? analysis.status === "READY"
        ? "Bereit"
        : analysis.status === "FINDING"
          ? "Befund"
          : "Offen"
      : STATUS_LABELS[status] ?? status;
  const { stations, doneCount, summaryLabel } = buildStations(floor, effectiveStatus, run, toolName);
  const progressPct = stations.length ? Math.round((doneCount / stations.length) * 100) : 0;
  const floorEvents = (run?.events ?? []).filter((e) => e.sourceFloor === floor.floorId).slice(0, 4);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = command.trim();
    if (!text || !onSendCommand) return;
    onSendCommand(`${floor.code} (${floor.name}): ${text}`);
    setCommand("");
  }

  return (
    <div className={`ag-zoom-view${compact ? " compact" : ""}`}>
      {!compact && (
        <div className="ag-zoom-topbar">
          <button type="button" className="ag-back-pill" onClick={onBack}>
            ← Zurück zum Tower
          </button>
          <span className="ag-status-pill" style={{ ["--ag-pill-color" as string]: accent }}>
            <span className="ag-dot" style={{ background: accent, boxShadow: `0 0 8px ${accent}` }} />
            {badgeText}
          </span>
        </div>
      )}

      {!compact && (
        <div className="ag-zoom-heading">
          <h2>
            {floor.code} · {floor.name}
          </h2>
          <p>
            {floor.cluster} · Live-Inspektor
          </p>
        </div>
      )}

      {/* Large voluminous open 3D isometric cutaway floor diorama */}
      <div className="ag-diorama-wrap" aria-label={`3D-Etagenansicht ${floor.code} ${floor.name}`}>
        <svg viewBox="0 0 400 320" className="ag-diorama-svg" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id={`agFloorGlow-${floor.floorId}`} cx="50%" cy="54%" r="54%">
              <stop offset="0%" stopColor={accent} stopOpacity="0.28" />
              <stop offset="60%" stopColor="#38bdf8" stopOpacity="0.1" />
              <stop offset="100%" stopColor="#0b1020" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`agFloorSlab-${floor.floorId}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#263b5e" stopOpacity="0.92" />
              <stop offset="50%" stopColor="#142038" stopOpacity="0.96" />
              <stop offset="100%" stopColor="#0e172a" stopOpacity="0.98" />
            </linearGradient>
            <linearGradient id="agWallGlass" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.22" />
              <stop offset="55%" stopColor="#38bdf8" stopOpacity="0.1" />
              <stop offset="100%" stopColor="#0f172a" stopOpacity="0.38" />
            </linearGradient>
            <linearGradient id="agStreamLine" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.95" />
              <stop offset="100%" stopColor={accent} stopOpacity="0.95" />
            </linearGradient>
          </defs>

          {/* Radial ambient aurora behind open floor */}
          <ellipse cx="200" cy="182" rx="188" ry="118" fill={`url(#agFloorGlow-${floor.floorId})`} />

          {/* Diagonal subtle energy laser rays */}
          <g stroke={accent} strokeOpacity="0.22" strokeWidth="1">
            <line x1="20" y1="268" x2="112" y2="218" />
            <line x1="380" y1="268" x2="288" y2="218" />
            <line x1="36" y1="110" x2="96" y2="146" />
            <line x1="364" y1="110" x2="304" y2="146" />
          </g>

          {/* Lower tower stories receding below the open floor */}
          {[40, 74].map((offset, idx) => (
            <g key={offset} opacity={idx === 0 ? 0.45 : 0.22}>
              <polygon
                points={`54,${186 + offset} 200,${272 + offset} 200,${304 + offset} 54,${218 + offset}`}
                fill="rgba(14,24,45,0.72)"
                stroke="rgba(125,211,252,0.28)"
                strokeWidth="0.9"
              />
              <polygon
                points={`200,${272 + offset} 346,${186 + offset} 346,${218 + offset} 200,${304 + offset}`}
                fill="rgba(10,18,35,0.8)"
                stroke="rgba(125,211,252,0.22)"
                strokeWidth="0.9"
              />
            </g>
          ))}

          {/* Thick architectural floor slab */}
          <polygon
            points="44,186 200,276 200,294 44,204"
            fill="#141e34"
            stroke="rgba(167,139,250,0.65)"
            strokeWidth="1.2"
          />
          <polygon
            points="200,276 356,186 356,204 200,294"
            fill="#0d1527"
            stroke="rgba(45,212,191,0.65)"
            strokeWidth="1.2"
          />
          {/* Neon perimeter trim */}
          <polyline
            points="44,186 200,276 356,186"
            fill="none"
            stroke={accent}
            strokeWidth="8.5"
            strokeOpacity="0.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points="44,186 200,276 356,186"
            fill="none"
            stroke={accent}
            strokeWidth="2.8"
          />

          {/* Reflective isometric open floor deck */}
          <polygon
            points="44,186 200,96 356,186 200,276"
            fill={`url(#agFloorSlab-${floor.floorId})`}
            stroke="rgba(186,230,253,0.45)"
            strokeWidth="1.1"
          />
          {/* Subtle floor reflection grid */}
          <g stroke="rgba(125,211,252,0.12)" strokeWidth="0.8">
            <line x1="83" y1="163" x2="239" y2="253" />
            <line x1="122" y1="141" x2="278" y2="231" />
            <line x1="161" y1="118" x2="317" y2="208" />
            <line x1="161" y1="253" x2="317" y2="163" />
            <line x1="122" y1="231" x2="278" y2="141" />
            <line x1="83" y1="208" x2="239" y2="118" />
          </g>

          {/* Back left & right tall glass curtain walls with aluminum mullions */}
          <polygon
            points="52,182 200,96 200,20 52,106"
            fill="url(#agWallGlass)"
            stroke="rgba(224,242,254,0.48)"
            strokeWidth="1.4"
          />
          <polygon
            points="200,96 348,182 348,106 200,20"
            fill="url(#agWallGlass)"
            stroke="rgba(224,242,254,0.44)"
            strokeWidth="1.4"
          />
          {/* Structural mullions */}
          <g stroke="rgba(224,242,254,0.28)" strokeWidth="2.6">
            <line x1="101" y1="153" x2="101" y2="77" />
            <line x1="150" y1="124" x2="150" y2="48" />
            <line x1="250" y1="124" x2="250" y2="48" />
            <line x1="299" y1="153" x2="299" y2="77" />
          </g>
          {/* Corner glass columns */}
          <rect x="47" y="102" width="10" height="86" rx="2" fill="rgba(186,230,253,0.22)" stroke="rgba(224,242,254,0.5)" strokeWidth="1" />
          <rect x="343" y="102" width="10" height="86" rx="2" fill="rgba(186,230,253,0.18)" stroke="rgba(224,242,254,0.46)" strokeWidth="1" />

          {/* Luminous flowing data streams from back/side stations to central hub */}
          <g className="ag-data-streams" stroke="url(#agStreamLine)" strokeWidth="2.1" fill="none" strokeLinecap="round">
            <path d="M126 176 Q168 186 196 220" strokeOpacity="0.85" />
            <path d="M274 176 Q232 186 204 220" strokeOpacity="0.85" />
            <path d="M200 144 Q194 184 200 218" strokeOpacity="0.92" />
            <path d="M126 164 Q162 142 188 134" strokeOpacity="0.55" />
            <path d="M274 164 Q238 142 212 134" strokeOpacity="0.55" />
          </g>

          {/* Dynamic 3D isometric agent workstations */}
          {stations.map((s) => (
            <g key={s.id} transform={`translate(${s.x}, ${s.y})`}>
              {/* Soft deck reflection under console */}
              <ellipse cx="0" cy="20" rx="34" ry="15" fill={s.color} fillOpacity="0.16" />

              {/* Isometric workstation desk */}
              <polygon points="-28,6 0,20 28,6 0,-8" fill="#1e2f4f" stroke={s.color} strokeOpacity="0.72" strokeWidth="1.1" />
              <polygon points="-28,6 0,20 0,30 -28,16" fill="#0f1b33" stroke="rgba(148,197,255,0.34)" strokeWidth="0.9" />
              <polygon points="0,20 28,6 28,16 0,30" fill="#0b1426" stroke="rgba(148,197,255,0.26)" strokeWidth="0.9" />

              {/* Glowing desk monitors */}
              <polygon points="-13,-2 13,-2 11,-11 -11,-11" fill={`${s.color}28`} stroke={s.color} strokeWidth="0.9" />

              {/* Minimalist stylized agent figure beside station */}
              <g transform="translate(22, 10)" opacity="0.88">
                <circle cx="0" cy="-16" r="3.4" fill="#cbd5e1" />
                <path d="M-4 -11 L4 -11 L5 0 L2 10 L-2 10 L-5 0 Z" fill="#64748b" />
                <path d="M-2 -11 L2 -11 L3 0 L-3 0 Z" fill={s.color} fillOpacity="0.45" />
              </g>

              {/* Floating holographic icon above desk */}
              <g transform="translate(0, -40)">
                <circle cx="0" cy="0" r="16" fill={s.color} fillOpacity="0.16" />
                <StationIcon kind={s.icon} color={s.color} />
              </g>

              {/* Station label */}
              <text
                x="0"
                y="-16"
                textAnchor="middle"
                fill="#eef5ff"
                fontSize="10.5"
                fontWeight="650"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
              >
                {s.label}
              </text>
            </g>
          ))}
        </svg>
      </div>

      {!compact && (
        <>
          {/* Gate / Status progress card */}
          <section className="ag-glass-card ag-zoom-card">
            <div className="ag-row-between">
              <strong>Prüfstatus</strong>
              <span className="ag-muted-num">{summaryLabel}</span>
            </div>
            <div className="ag-progress-track" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
              <div className="ag-progress-fill" style={{ width: `${Math.max(progressPct, isF46 ? 12 : 8)}%` }} />
            </div>
            <div className="ag-chip-row">
              {stations.map((s) => (
                <span key={s.id} className={`ag-gate-chip${s.done ? " done" : s.locked ? " locked" : ""}`}>
                  {s.label} {s.done ? "✓" : s.locked ? "●" : "○"}
                </span>
              ))}
            </div>
          </section>

          {/* Live activity card (100% real events or honest status) */}
          <section className="ag-glass-card ag-zoom-card">
            <div className="ag-row-between">
              <strong>{analysis ? `Analyse · ${projectRepo ?? "Projekt"}` : "Live-Aktivität"}</strong>
              {analysis && <span className="ag-muted-num">{analysis.matchedCount} Treffer</span>}
            </div>
            <div className="ag-activity-list">
              {analysis ? (
                <>
                  <div className={`ag-activity-item${isF46 ? " locked" : ""}`}>
                    <span>{analysis.summary}</span>
                  </div>
                  {analysis.findings.slice(0, 3).map((item, i) => (
                    <div key={i} className="ag-activity-item">
                      <span>{item}</span>
                    </div>
                  ))}
                  {analysis.files.length > 0 && (
                    <div className="ag-chip-row">
                      {analysis.files.slice(0, 5).map((file) => (
                        <span key={file} className="tool-chip">
                          {file}
                        </span>
                      ))}
                    </div>
                  )}
                  {analysis.nextSteps.slice(0, 2).map((step, i) => (
                    <div key={`ns-${i}`} className="ag-activity-item">
                      <span>Nächster Schritt: {step}</span>
                    </div>
                  ))}
                </>
              ) : floorEvents.length > 0 ? (
                floorEvents.map((ev) => (
                  <div key={ev.eventId} className="ag-activity-item">
                    <span>{ev.message}</span>
                    <small>{ev.timestamp.slice(11, 19)} UTC</small>
                  </div>
                ))
              ) : (
                <>
                  <div className="ag-activity-item">
                    <span>
                      {floor.agentRole.replace(/([a-z])([A-Z])/g, "$1 $2")} · {workerRole}
                    </span>
                    <small>bereit</small>
                  </div>
                  <div className={`ag-activity-item${isF46 ? " locked" : ""}`}>
                    <span>
                      {isF46
                        ? "ReleaseGate · Veröffentlichung bleibt gesperrt"
                        : "Noch kein Projekt geladen — tippe + auf dem Turm"}
                    </span>
                    <small>{isF46 ? "gesperrt" : "leer"}</small>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Direct floor command bar */}
          <form className="ag-floor-command" onSubmit={submit}>
            <input
              type="text"
              value={command}
              maxLength={400}
              onChange={(e) => setCommand(e.target.value)}
              placeholder={`Befehl an ${floor.code} senden…`}
              aria-label={`Befehl an ${floor.code} senden`}
            />
            <button type="submit" className="ag-send-btn" disabled={!command.trim()} aria-label="Befehl senden">
              →
            </button>
          </form>

          {onOpenDetails && (
            <button type="button" className="ag-secondary-link" onClick={onOpenDetails}>
              Alle Werkzeuge, Logs & Prüfprotokolle von {floor.code} öffnen ↓
            </button>
          )}
        </>
      )}
    </div>
  );
}
