import React from "react";
import {
  MISSION_CLUSTERS,
  type ImportedProjectSnapshot,
} from "../../../packages/shared-types/src/mission.ts";
import type { FloorDefinition } from "../../../packages/shared-types/src/tower.ts";

export function MissionsTab({
  project,
  floors,
  onOpenImport,
  onOpenFloor,
  onOpenFullTower,
}: {
  project: ImportedProjectSnapshot | null;
  floors: FloorDefinition[];
  onOpenImport: () => void;
  onOpenFloor: (floorId: number) => void;
  onOpenFullTower: () => void;
}) {
  return (
    <div className="ag-tab-stack">
      <div className="ag-section-head">
        <div>
          <small>4 MISSIONS-BEREICHE</small>
          <h2>Missionen</h2>
          <p>
            {project
              ? `${project.repo} · ${project.branch} · ${project.filesCount} Dateien verteilt`
              : "Lade ein GitHub-Repo über +, um echte Befunde auf alle 4 Bereiche zu verteilen."}
          </p>
        </div>
        <button type="button" className="ag-pill-action" onClick={onOpenImport}>
          + Repo
        </button>
      </div>

      {!project && (
        <section className="ag-glass-card ag-empty-card">
          <h3>Noch kein Projekt geladen</h3>
          <p>
            Sobald du ein Repository über den <strong>+</strong>-Button lädst, verteilt das Hochhaus Dateibaum, README und Prüfhinweise auf alle 4 Bereiche.
          </p>
          <button type="button" className="primary" onClick={onOpenImport}>
            + Projekt in das Hochhaus laden
          </button>
        </section>
      )}

      <div className="ag-mission-grid">
        {MISSION_CLUSTERS.map((spec, idx) => {
          const report = project?.clusters.find((c) => c.id === spec.id);
          const repFloor = floors[spec.representativeFloorId];
          const featuredIds =
            spec.id === "analyze"
              ? [9, 10, 46]
              : spec.id === "develop"
                ? [0, 3, 6]
                : spec.id === "agents"
                  ? [5, 17, 50]
                  : [1, 4, 25];

          return (
            <section
              key={spec.id}
              className="ag-glass-card ag-mission-card"
              style={{ ["--ag-cluster-color" as string]: spec.accent }}
            >
              <div className="ag-row-between">
                <div className="ag-mission-title-wrap">
                  <span className="ag-mission-num">0{idx + 1}</span>
                  <div>
                    <h3>{spec.title}</h3>
                    <p>{spec.subtitle}</p>
                  </div>
                </div>
                <span className="ag-count-pill">{spec.floorIds.length} Etagen</span>
              </div>

              {report ? (
                <>
                  <div className="ag-mission-stats">
                    <span className="ag-mini-chip ok">{report.readyCount} bereit</span>
                    <span className="ag-mini-chip warn">{report.findingCount} Lücken</span>
                    {report.lockedCount > 0 && (
                      <span className="ag-mini-chip locked">{report.lockedCount} gesperrt</span>
                    )}
                  </div>
                  <div className="ag-mission-lines">
                    {report.highlights.slice(0, 2).map((line, i) => (
                      <p key={i}>{line}</p>
                    ))}
                  </div>
                  {report.keyFiles.length > 0 && (
                    <div className="ag-chip-row">
                      {report.keyFiles.slice(0, 3).map((file) => (
                        <span key={file} className="tool-chip">
                          {file}
                        </span>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p className="ag-mission-placeholder">
                  Wartet auf Projekt-Import ({repFloor?.code ?? "Etage"} · {repFloor?.name}).
                </p>
              )}

              <div className="ag-mission-actions">
                {featuredIds.map((fid) => {
                  const fl = floors[fid];
                  if (!fl) return null;
                  const locked = fid === 46;
                  return (
                    <button
                      key={fid}
                      type="button"
                      className={`ag-floor-jump${locked ? " locked" : ""}`}
                      onClick={() => onOpenFloor(fid)}
                    >
                      {fl.code}
                      {locked ? " 🔒" : ""}
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="ag-floor-open"
                  onClick={() => onOpenFloor(spec.representativeFloorId)}
                >
                  Etage öffnen →
                </button>
              </div>
            </section>
          );
        })}
      </div>

      <button type="button" className="ag-secondary-link" onClick={onOpenFullTower}>
        Alle 51 Etagen, Freigaben & Logs in „Mehr“ öffnen →
      </button>
    </div>
  );
}
