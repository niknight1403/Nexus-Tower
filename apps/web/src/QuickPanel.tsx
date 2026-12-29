import React, { useState } from "react";
import { quickCheck } from "./quickcheck.ts";
export function QuickPanel() {
  const [url, setUrl] = useState("https://github.com/niknight1403/Nexus-Tower");
  const [report, setReport] =
    useState<Awaited<ReturnType<typeof quickCheck>>>();
  const [busy, lock] = useState(false),
    [error, fail] = useState("");
  async function check() {
    lock(true);
    fail("");
    setReport(undefined);
    try {
      setReport(await quickCheck(url));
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
          setReport(undefined);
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
        Öffentliche Projekte · nur Dateinamen. KI-Patches und Tests laufen in
        der Serverversion.
      </p>
      <div role="status">
        {error}
        {report && (
          <>
            <h4>
              {report.repo} · {report.files} Dateien
            </h4>
            <small>Git-Baum {report.sha}</small>
            {report.checks.map((c) => (
              <details className="mt-2" key={c.label}>
                <summary>
                  {c.path ? "✓" : "–"} {c.label}
                </summary>
                <p>{c.path ?? "Kein passender Dateiname erkannt."}</p>
              </details>
            ))}
            <p className="mt-2">Treffer bestätigen keine bestandenen Tests.</p>
          </>
        )}
      </div>
    </section>
  );
}
