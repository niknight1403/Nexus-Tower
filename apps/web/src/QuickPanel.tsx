import React, { useState } from "react";
import { quickCheck } from "./quickcheck.ts";
export function QuickPanel({onPaths}:{onPaths:(p:string[]|undefined)=>void}) {
  const [url, setUrl] = useState("https://github.com/niknight1403/Nexus-Tower");
  const [report, setReport] =
    useState<Awaited<ReturnType<typeof quickCheck>>>();
  const [busy, lock] = useState(false),
    [error, fail] = useState("");
  async function check() {
    lock(true);
    fail("");
    setReport(undefined); onPaths(undefined);
    try {
      const result=await quickCheck(url); setReport(result); onPaths(result.paths);
    } catch (e) {
      fail(
        e instanceof Error && e.name === "Error"
          ? e.message
          : "GitHub nicht erreichbar. Internetverbindung prüfen.",
      );
    } finally {
      lock(false);
    }
  }
  return (
    <section className="mb-3">
      <small>E　/　GITHUB · LESEZUGRIFF</small>
      <h4>Repository prüfen</h4>
      <input
        aria-label="Öffentliche GitHub-URL"
        type="url"
        disabled={busy}
        className="w-full my-2"
        value={url}
        onChange={(e) => {
          setUrl(e.target.value);
          setReport(undefined); onPaths(undefined);
          fail("");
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
        Öffentliche Projekte · GitHub-Dateinamen, Projektinfos und Workflow zum exakten Commit.
        Keine Tokens, keine Änderungen. KI-Patches und Tests benötigen die Serverversion.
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
