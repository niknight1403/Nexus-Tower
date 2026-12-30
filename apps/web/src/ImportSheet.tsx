import React, { useState, useEffect } from "react";
import type { RepoListResponse, SelectableRepo } from "../../../packages/shared-types/src/mission.ts";

export function ImportSheet({
  open,
  defaultRepo,
  busy,
  error,
  repoList,
  repoListLoading,
  repoListError,
  onRefreshRepos,
  onClose,
  onSubmit,
}: {
  open: boolean;
  defaultRepo: string;
  busy: boolean;
  error: string;
  repoList: RepoListResponse | null;
  repoListLoading: boolean;
  repoListError: string;
  onRefreshRepos: () => void;
  onClose: () => void;
  onSubmit: (payload: { repo: string; branch: string; focusNote: string }) => void;
}) {
  const [repo, setRepo] = useState(defaultRepo || "niknight1403/Nexus-Tower");
  const [branch, setBranch] = useState("");
  const [focusNote, setFocusNote] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) {
      setRepo(defaultRepo || "niknight1403/Nexus-Tower");
      setQuery("");
    }
  }, [open, defaultRepo]);

  if (!open) return null;

  const allRepos = repoList?.repos ?? [];
  const needle = query.trim().toLowerCase();
  const filteredRepos = needle
    ? allRepos.filter(
        (item) =>
          item.name.toLowerCase().includes(needle) ||
          item.fullName.toLowerCase().includes(needle) ||
          (item.language ?? "").toLowerCase().includes(needle) ||
          (item.description ?? "").toLowerCase().includes(needle),
      )
    : allRepos;

  const normalizedRepo = repo.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "").toLowerCase();

  function selectRepo(item: SelectableRepo) {
    setRepo(item.fullName);
    setBranch("");
  }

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

        <form className="ag-sheet-form" onSubmit={handleSubmit}>
          <section className="ag-repo-picker" aria-label="Eigene GitHub-Repositories auswählen">
            <div className="ag-repo-picker-head">
              <span>
                Deine Repositories{" "}
                {repoList ? (
                  <em>
                    ({repoList.owner} · {allRepos.length})
                  </em>
                ) : null}
              </span>
              <button
                type="button"
                className="ag-repo-refresh"
                aria-label="Repositories aktualisieren"
                disabled={repoListLoading || busy}
                onClick={onRefreshRepos}
              >
                {repoListLoading ? "…" : "↻"}
              </button>
            </div>

            {allRepos.length > 6 && (
              <input
                type="search"
                className="ag-repo-search"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Repository filtern …"
                aria-label="Repositories filtern"
              />
            )}

            {repoListLoading && allRepos.length === 0 ? (
              <div className="ag-repo-empty">Repositories werden von GitHub geladen …</div>
            ) : repoListError && allRepos.length === 0 ? (
              <div className="ag-repo-empty ag-repo-empty-err">{repoListError}</div>
            ) : filteredRepos.length === 0 ? (
              <div className="ag-repo-empty">
                {needle
                  ? `Kein Treffer für „${query.trim()}“.`
                  : "Keine Repositories gefunden."}
              </div>
            ) : (
              <div className="ag-repo-list" role="listbox" aria-label="Verfügbare Repositories">
                {filteredRepos.map((item) => {
                  const active = normalizedRepo === item.fullName.toLowerCase();
                  return (
                    <button
                      key={item.fullName}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`ag-repo-option${active ? " active" : ""}`}
                      onClick={() => selectRepo(item)}
                    >
                      <span className="ag-repo-option-name">
                        {active ? "✓ " : ""}
                        {item.name}
                      </span>
                      <span className="ag-repo-option-meta">
                        {item.language ? item.language : "—"}
                        {item.visibility === "private" ? " · Privat" : ""}
                        {item.archived ? " · Archiv" : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <p className="ag-repo-note">
              {repoList?.tokenConfigured
                ? "Öffentliche & private Repositories geladen (GITHUB_TOKEN aktiv)."
                : "Nur öffentliche Repositories gelistet · private optional über GITHUB_TOKEN."}
            </p>
          </section>

          <label>
            <span>Oder manuell: GitHub-URL oder owner/repo</span>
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
