import React from "react";

import type { Snapshot } from "./report.ts";
export function QuickPanel({url,setUrl,report,check,busy,error}:{
url:string;setUrl:(v:string)=>void;report?:Snapshot;check:()=>void;busy:boolean;error:string;
}) {
  return (
    <section className="mb-3 project">
      <small>01　/　GITHUB · LESEZUGRIFF</small>
      <h4>Repository prüfen</h4>
      <input autoComplete="off" autoCapitalize="off" spellCheck={false}
        aria-label="Öffentliche GitHub-URL"
        type="url"
        className="w-full my-2"
        value={url}
        onChange={(e) => {
          setUrl(e.target.value);

        }}
      />
      <button
        className="primary w-full"
        disabled={busy || !url}
        onClick={check}
      >
        {busy ? "Dateibaum laden …" : "Schnellprüfung starten ↗"}
      </button>
      <p className="mt-2">
        Öffentliche Projekte · Liest Dateinamen und CI über GitHub.
      </p>
      <div role="status">
        {error}
        {report && (
          <>
            <h4>
              {report.repo} · {report.files} Dateien
            </h4>
            <small>Commit {report.sha} · Baum {report.treeSha.slice(0, 8)}</small>
            {report.metadata ? (
              <div className="mt-2">
                <p>Standard-Branch: {report.metadata.defaultBranch ?? "unbekannt"} · Sprache: {report.metadata.language ?? "nicht angegeben"}</p>
                {report.metadata.description && <p>{report.metadata.description}</p>}
                {report.metadata.archived && <p>Hinweis: Das Repository ist archiviert.</p>}
              </div>
            ) : <p>Projektinfos nicht verfügbar.</p>}
            <p className="mt-2">
              CI zum geprüften Commit: {report.workflow.state === "available"
                ? `${report.workflow.status}${report.workflow.conclusion ? ` · ${report.workflow.conclusion}` : ""}${report.workflow.branch ? ` · ${report.workflow.branch}` : ""}`
                : report.workflow.state === "empty" ? "kein passender Lauf gefunden" : "nicht verfügbar"}.
            </p>
            {report.checks.map((c) => (
              <details className="mt-2" key={c.label}>
                <summary>
                  {c.path ? "✓" : "–"} {c.label}
                </summary>
                <p>{c.path ?? "Kein passender Dateiname erkannt."}</p>
              </details>
            ))}
            <p className="mt-2">Dateinamen bestätigen keine bestandenen Tests. Ein Workflow-Lauf ist keine vollständige Codeprüfung.</p>
          </>
        )}
      </div>
    </section>
  );
}
