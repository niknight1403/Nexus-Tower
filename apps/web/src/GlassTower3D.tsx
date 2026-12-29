import React from "react";
import type { FloorDefinition } from "../../../packages/shared-types/src/tower.ts";

const STATUS_LABELS: Record<string, string> = {
  IDLE: "Ausstehend",
  RUNNING: "Aktiv",
  SUCCESS: "Abgeschlossen",
  BLOCKED: "Gesperrt",
  FAILED: "Fehler",
  QUEUED: "Wartet",
  PENDING: "Freigabe",
  APPROVED: "Freigegeben",
  REJECTED: "Abgelehnt",
};

const CALLOUT_CONFIG: Array<{
  floorId: number;
  side: "left" | "right";
  topPct: number;
  accent: string;
  anchorY: number;
  shortTitle?: string;
}> = [
  { floorId: 50, side: "left", topPct: 10, accent: "#a78bfa", anchorY: 112 },
  { floorId: 46, side: "right", topPct: 22, accent: "#fb7185", anchorY: 146, shortTitle: "Release-Gate" },
  { floorId: 10, side: "left", topPct: 40, accent: "#38bdf8", anchorY: 206, shortTitle: "Debugger" },
  { floorId: 9, side: "right", topPct: 55, accent: "#2dd4bf", anchorY: 242, shortTitle: "Tests" },
  { floorId: 5, side: "left", topPct: 68, accent: "#2dd4bf", anchorY: 280, shortTitle: "Schwarm" },
];

function toneFor(floorId: number, status: string, fallback: string) {
  if (floorId === 46) return "#fb7185";
  if (status === "SUCCESS" || status === "APPROVED") return "#34d399";
  if (status === "RUNNING") return "#38bdf8";
  if (status === "FAILED" || status === "BLOCKED" || status === "REJECTED") return "#fb7185";
  if (status === "PENDING") return "#fbbf24";
  return fallback;
}

function labelFor(floorId: number, status: string) {
  if (floorId === 46 && (status === "IDLE" || status === "BLOCKED")) return "Gesperrt";
  return STATUS_LABELS[status] ?? status;
}

export function GlassTower3D({
  floors,
  selectedId,
  activeCluster,
  stateOf,
  onSelectFloor,
}: {
  floors: FloorDefinition[];
  selectedId: number;
  activeCluster: string | null;
  stateOf: (id: number) => string;
  onSelectFloor: (id: number) => void;
}) {
  // Architectural tiers bottom -> top representing real clusters in the 51-floor stack
  const tiers = [
    { id: 0, code: "E", label: "Lobby", y: 318, h: 24, w: 62, c: "#38bdf8" },
    { id: 3, code: "F03", label: "Synthese", y: 292, h: 24, w: 62, c: "#2dd4bf" },
    { id: 5, code: "F05", label: "Schwarm", y: 266, h: 24, w: 62, c: "#2dd4bf" },
    { id: 9, code: "F09", label: "Tests", y: 234, h: 26, w: 58, c: "#34d399" },
    { id: 10, code: "F10", label: "Debug", y: 204, h: 26, w: 58, c: "#38bdf8" },
    { id: 22, code: "F22", label: "DevOps", y: 176, h: 24, w: 54, c: "#60a5fa" },
    { id: 38, code: "F38", label: "Sales", y: 150, h: 23, w: 50, c: "#818cf8" },
    { id: 46, code: "F46", label: "Gate", y: 122, h: 25, w: 48, c: "#fb7185" },
    { id: 50, code: "F50", label: "Apex", y: 88, h: 30, w: 45, c: "#a78bfa" },
  ];

  return (
    <div className="ag-tower-stage" role="group" aria-label="Interaktiver 3D-Glasturm">
      {/* Ambient aurora glow behind the tower */}
      <div className="ag-tower-aura" aria-hidden="true" />

      <svg
        className="ag-tower-svg"
        viewBox="0 0 360 410"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <radialGradient id="agPlatGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.48" />
            <stop offset="48%" stopColor="#2dd4bf" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#0b1020" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="agGlassLeft" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.28" />
            <stop offset="50%" stopColor="#1e3a5f" stopOpacity="0.52" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0.86" />
          </linearGradient>
          <linearGradient id="agGlassRight" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
            <stop offset="55%" stopColor="#15233d" stopOpacity="0.62" />
            <stop offset="100%" stopColor="#0a1020" stopOpacity="0.92" />
          </linearGradient>
          <linearGradient id="agRoofGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f0f9ff" stopOpacity="0.55" />
            <stop offset="55%" stopColor="#a78bfa" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#2dd4bf" stopOpacity="0.32" />
          </linearGradient>
          <linearGradient id="agRingGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.1" />
            <stop offset="28%" stopColor="#2dd4bf" stopOpacity="0.95" />
            <stop offset="68%" stopColor="#38bdf8" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.18" />
          </linearGradient>
          <linearGradient id="agBeam" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#a78bfa" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Subtle vertical light beam from crown */}
        <polygon points="154,96 206,96 226,18 134,18" fill="url(#agBeam)" opacity="0.5" />

        {/* Circular light pedestal */}
        <ellipse cx="180" cy="356" rx="134" ry="42" fill="url(#agPlatGlow)" />
        <ellipse cx="180" cy="356" rx="124" ry="35" fill="rgba(16, 28, 52, 0.72)" stroke="rgba(125, 211, 252, 0.35)" strokeWidth="1.2" />
        <ellipse cx="180" cy="353" rx="112" ry="30" fill="rgba(12, 22, 42, 0.85)" stroke="rgba(45, 212, 191, 0.45)" strokeWidth="1" />
        <ellipse cx="180" cy="348" rx="94" ry="24" fill="rgba(22, 38, 66, 0.75)" stroke="rgba(186, 230, 253, 0.48)" strokeWidth="1.1" />
        <ellipse cx="180" cy="346" rx="78" ry="18" fill="rgba(15, 27, 50, 0.9)" stroke="rgba(56, 189, 248, 0.42)" strokeWidth="0.9" />
        {/* Front isometric entrance steps */}
        <path d="M126 364 L156 378 L156 384 L126 370 Z" fill="rgba(56, 189, 248, 0.25)" stroke="rgba(186,230,253,0.4)" strokeWidth="0.7" />
        <path d="M132 360 L161 374 L156 378 L126 364 Z" fill="rgba(186, 230, 253, 0.24)" />
        <path d="M137 356 L165 370 L161 374 L132 360 Z" fill="rgba(45, 212, 191, 0.2)" />

        {/* Back arc of orbiting energy ring */}
        <path
          d="M 86 244 A 94 26 0 0 1 274 244"
          stroke="url(#agRingGrad)"
          strokeWidth="2.4"
          strokeOpacity="0.45"
          className="ag-orbit-ring"
        />

        {/* Subtle connector lines to callouts */}
        <g stroke="rgba(148, 197, 255, 0.34)" strokeWidth="1" strokeDasharray="2 3">
          {CALLOUT_CONFIG.map((c) => {
            const x1 = c.side === "left" ? 132 : 228;
            const x2 = c.side === "left" ? 96 : 264;
            return <line key={c.floorId} x1={x1} y1={c.anchorY} x2={x2} y2={c.anchorY} />;
          })}
        </g>

        {/* Glass tower tiers (bottom -> top) */}
        {tiers.map((tier) => {
          const fl = floors[tier.id];
          if (!fl) return null;
          const st = stateOf(tier.id);
          const color = toneFor(tier.id, st, tier.c);
          const isSelected = selectedId === tier.id;
          const clusterDim = activeCluster && activeCluster !== fl.cluster;
          const cx = 180;
          const dy = Math.round(tier.w * 0.31);
          const topY = tier.y;
          const botY = tier.y + tier.h;

          const topDiamond = `${cx},${topY - dy} ${cx + tier.w},${topY} ${cx},${topY + dy} ${cx - tier.w},${topY}`;
          const leftWall = `${cx - tier.w},${topY} ${cx},${topY + dy} ${cx},${botY + dy} ${cx - tier.w},${botY}`;
          const rightWall = `${cx},${topY + dy} ${cx + tier.w},${topY} ${cx + tier.w},${botY} ${cx},${botY + dy}`;
          const frontBand = `${cx - tier.w},${topY + 2} ${cx},${topY + dy + 2} ${cx + tier.w},${topY + 2}`;

          return (
            <g
              key={tier.id}
              className={`ag-tier${isSelected ? " selected" : ""}${st === "RUNNING" ? " running" : ""}`}
              style={{ opacity: clusterDim ? 0.42 : 1, cursor: "pointer" }}
              onClick={() => onSelectFloor(tier.id)}
              role="button"
              tabIndex={0}
              aria-label={`${fl.code} ${fl.name} · ${labelFor(tier.id, st)}`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectFloor(tier.id);
                }
              }}
            >
              {/* Soft inner emission */}
              <polygon
                points={leftWall}
                fill={color}
                fillOpacity={isSelected ? 0.32 : tier.id === 46 || tier.id === 50 || tier.id === 10 ? 0.19 : 0.1}
              />
              <polygon
                points={rightWall}
                fill={color}
                fillOpacity={isSelected ? 0.24 : tier.id === 46 || tier.id === 50 || tier.id === 9 ? 0.15 : 0.08}
              />

              {/* Glass panes */}
              <polygon points={leftWall} fill="url(#agGlassLeft)" stroke={isSelected ? color : "rgba(186,230,253,0.42)"} strokeWidth={isSelected ? 1.5 : 0.85} />
              <polygon points={rightWall} fill="url(#agGlassRight)" stroke={isSelected ? color : "rgba(125,211,252,0.34)"} strokeWidth={isSelected ? 1.5 : 0.85} />
              <polygon points={topDiamond} fill={tier.id === 50 ? "url(#agRoofGrad)" : "rgba(224,242,254,0.14)"} stroke={color} strokeOpacity={isSelected ? 0.95 : 0.55} strokeWidth={isSelected ? 1.4 : 0.8} />

              {/* Subtle window mullions */}
              <line x1={cx - tier.w * 0.5} y1={topY + dy * 0.5} x2={cx - tier.w * 0.5} y2={botY + dy * 0.5} stroke="rgba(224,242,254,0.22)" strokeWidth="0.7" />
              <line x1={cx + tier.w * 0.5} y1={topY + dy * 0.5} x2={cx + tier.w * 0.5} y2={botY + dy * 0.5} stroke="rgba(186,230,253,0.16)" strokeWidth="0.7" />

              {/* Luminous LED edge strip */}
              {(isSelected || tier.id === 50 || tier.id === 46) && (
                <polyline
                  points={frontBand}
                  fill="none"
                  stroke={color}
                  strokeWidth={6}
                  strokeOpacity={0.22}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              <polyline
                points={frontBand}
                fill="none"
                stroke={color}
                strokeWidth={isSelected || st === "RUNNING" || tier.id === 46 ? 2.1 : 1.15}
                strokeOpacity={isSelected ? 1 : 0.82}
              />

              {/* Entrance glass glow on lobby E */}
              {tier.id === 0 && (
                <>
                  <polygon points="154,328 172,337 172,358 154,349" fill="rgba(56,189,248,0.28)" stroke="#7dd3fc" strokeWidth="0.8" />
                  <polygon points="188,337 206,328 206,349 188,358" fill="rgba(45,212,191,0.22)" stroke="#5eead4" strokeWidth="0.8" />
                </>
              )}

              {/* Crisp floor code plate directly on key glass facades — NO duplicate codes! */}
              <text
                x={cx - tier.w * 0.52}
                y={topY + dy * 0.62 + tier.h * 0.45}
                fill="rgba(240,249,255,0.92)"
                fontSize={tier.id === 50 ? "10.5" : "8.5"}
                fontWeight="700"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
                textAnchor="middle"
                transform={`skewY(17)`}
                style={{ transformOrigin: `${cx - tier.w * 0.52}px ${topY + dy * 0.62 + tier.h * 0.45}px` }}
              >
                {tier.code}
              </text>
            </g>
          );
        })}

        {/* Front luminous arc of orbiting energy ring */}
        <path
          d="M 86 244 A 94 26 0 0 0 274 244"
          stroke="url(#agRingGrad)"
          strokeWidth="8"
          strokeOpacity="0.22"
          strokeLinecap="round"
          className="ag-orbit-ring"
        />
        <path
          d="M 86 244 A 94 26 0 0 0 274 244"
          stroke="url(#agRingGrad)"
          strokeWidth="2.8"
          className="ag-orbit-ring"
        />
        <ellipse cx="180" cy="244" rx="102" ry="30" stroke="rgba(45, 212, 191, 0.25)" strokeWidth="1" strokeDasharray="8 14" />

        {/* Subtle glowing beacon atop F50 */}
        <circle cx="180" cy="70" r="8.5" fill="#c4b5fd" fillOpacity="0.24" />
        <circle cx="180" cy="70" r="3.2" fill="#e9d5ff" />
        <line x1="180" y1="70" x2="180" y2="80" stroke="#c4b5fd" strokeWidth="1.2" />
      </svg>

      {/* Dynamic interactive frosted-glass callout badges */}
      {CALLOUT_CONFIG.map((cfg) => {
        const fl = floors[cfg.floorId];
        if (!fl) return null;
        const st = stateOf(cfg.floorId);
        const color = toneFor(cfg.floorId, st, cfg.accent);
        const stLabel = labelFor(cfg.floorId, st);
        const isSelected = selectedId === cfg.floorId;
        return (
          <button
            key={cfg.floorId}
            type="button"
            className={`ag-callout ${cfg.side}${isSelected ? " selected" : ""}`}
            style={{ top: `${cfg.topPct}%`, ["--ag-accent" as string]: color }}
            onClick={() => onSelectFloor(cfg.floorId)}
            aria-label={`${fl.code} ${fl.name} öffnen — Status ${stLabel}`}
          >
            <span className="ag-callout-title">
              <span className="ag-dot" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
              <strong>{fl.code}</strong> {cfg.shortTitle ?? fl.name}
            </span>
            <span className="ag-callout-sub">{stLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
