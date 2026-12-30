import React, { useState, useEffect } from "react";

export function ImportSheet({
  open,
  defaultRepo,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  defaultRepo: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (payload: { repo: string; branch: string; focusNote: string }) => void;
}) {
  const [repo, setRepo] = useState(defaultRepo || "niknight1403/Nexus-Tower");
  const [branch, setBranch] = useState("");
  const [focusNote, setFocusNote] = useState("");

  useEffect(() => {
    if (open) {
      setRepo(defaultRepo || "niknight1403/Nexus-Tower");
    }
  }, [open, defaultRepo]);

  if (!open) return null;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!repo.trim() || busy) return;
    onSubmit({
      repo: repo.trim(),
      branch: branch.trim(),
      focusNote: focusNote.trim(),
    });
  }

  return (
    <div
      className="ag-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Projekt in das Hochhaus laden"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) onClose();
      }}
    >
      <div className="ag-sheet">
        <div className="ag-sheet-handle" aria-hidden="true" />
        <div className="ag-row-between">
          <div>
            <small>PROJEKT LADEN</small>
            <h3>Repo ins Hochhaus laden</h3>
          </div>
          <button
            type="button"
            className="ag-icon-close"
            aria-label="Schließen"
            disabled={busy}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <p className="ag-sheet-intro">
          Lädt Metadaten, Dateibaum und README real von GitHub und verteilt sie auf alle 4 Missions-Bereiche (F46 bleibt gesperrt).
        </p>

        <div className="ag-suggest-row">
          <button
            type="button"
            className="ag-suggest-chip"
            onClick={() => setRepo("niknight1403/Nexus-Tower")}
          >
            + niknight1403/Nexus-Tower
          </button>
          {defaultRepo &&
            defaultRepo.replace("https://github.com/", "").toLowerCase() !== "niknight1403/nexus-tower" && (
              <button
                type="button"
                className="ag-suggest-chip"
                onClick={() => setRepo(defaultRepo.replace("https://github.com/", ""))}
              >
                + {defaultRepo.replace("https://github.com/", "")}
              </button>
            )}
        </div>

        <form className="ag-sheet-form" onSubmit={handleSubmit}>
          <label>
            <span>GitHub-URL oder owner/repo</span>
            <input
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              required
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="niknight1403/Nexus-Tower"
              aria-label="GitHub-URL oder owner/repo"
            />
          </label>

          <label>
            <span>Branch (optional)</span>
            <input
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="Standard-Branch verwenden"
              aria-label="Branch (optional)"
            />
          </label>

          <label>
            <span>Fokus-Notiz (optional)</span>
            <input
              type="text"
              maxLength={400}
              value={focusNote}
              onChange={(e) => setFocusNote(e.target.value)}
              placeholder="z. B. UX vereinfachen, Tests stärken"
              aria-label="Fokus-Notiz (optional)"
            />
          </label>

          {error && (
            <div className="ag-sheet-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="primary ag-sheet-submit" disabled={busy || !repo.trim()}>
            {busy ? "Lädt & verteilt auf Etagen …" : "Ins Hochhaus laden & verteilen"}
          </button>
        </form>
      </div>
    </div>
  );
}
