import React, { useEffect, useRef, useState } from "react";

type Note = { id: string; title: string; body: string; version: number; createdAt: string };
type ContextPreview = { projectId: string; trust: "untrusted-user-data"; contentByteBudget: number; usedContentBytes: number; truncated: boolean; notes: {id:string; version:number; title:string; body:string; truncated:boolean}[] };

/** Explicit local notes only; they are never sent to a model automatically. */
export function ProjectNotes({ projectId }: { projectId: string }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<Note>();
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [budget, setBudget] = useState(4000);
  const [preview, setPreview] = useState<ContextPreview>();
  const requestSequence = useRef(0);
  const base = "/api/tower/projects/" + encodeURIComponent(projectId) + "/notes";

  async function load(signal?: AbortSignal, term = "") {
    const requestId = ++requestSequence.current;
    const endpoint = term ? base + "?q=" + encodeURIComponent(term) : base;
    const response = await fetch(endpoint, { signal: signal ?? AbortSignal.timeout(15000) });
    if (requestId !== requestSequence.current) return;
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw Error(result.error === "POSSIBLE_SECRET" ? "Mögliches Zugangsdatenmuster erkannt. Keine Secrets eingeben." : "Notizen konnten nicht geladen werden.");
    }
    const result: unknown = await response.json();
    const values = (result as { notes?: unknown })?.notes;
    if (!Array.isArray(values) || !values.every((note: unknown) =>
      !!note && typeof note === "object" && typeof (note as Note).id === "string" &&
      typeof (note as Note).title === "string" && typeof (note as Note).body === "string" &&
      Number.isInteger((note as Note).version) && (note as Note).version > 0))
      throw Error("INVALID_RESPONSE");
    if (requestId !== requestSequence.current) return;
    setNotes(values);
    setSelected(previous => previous.filter(id => values.some((note: Note) => note.id === id)));
    setPreview(undefined);
    setActiveQuery(term);
    setLoaded(true);
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch(() => { if (!controller.signal.aborted) setMessage("Notizen konnten nicht geladen werden."); });
    return () => { requestSequence.current++; controller.abort(); };
  }, [projectId]);

  async function search(term: string) {
    if (busy) return;
    setBusy(true); setMessage("");
    try { await load(undefined, term.trim()); setQuery(term.trim()); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Suche fehlgeschlagen."); }
    finally { setBusy(false); }
  }
  async function create() {
    if (busy || !title.trim() || !body.trim()) return;
    setBusy(true); setMessage("");
    try {
      const endpoint = editing ? base + "/" + encodeURIComponent(editing.id) : base;
      const response = await fetch(endpoint, {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { title, body, version: editing.version } : { title, body }), signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw Error(result.error === "POSSIBLE_SECRET" ? "Mögliches Zugangsdatenmuster erkannt. Bitte keine Secrets speichern." :
          result.error === "VERSION_CONFLICT" ? "Notiz wurde inzwischen geändert. Dein Entwurf bleibt erhalten. Aktualisiere die Liste und prüfe beide Fassungen." :
          result.error === "NOTE_LIMIT_OR_BUSY" ? "Maximal 100 Notizen oder Speicher gerade beschäftigt." : "Notiz konnte nicht gespeichert werden.");
      }
      setTitle(""); setBody(""); setEditing(undefined);
      try { await load(undefined, activeQuery); } catch { setMessage("Notiz gespeichert, Liste konnte nicht aktualisiert werden. Bitte neu laden."); }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Notiz konnte nicht gespeichert werden."); }
    finally { setBusy(false); }
  }
  async function remove(note: Note) {
    if (busy || !window.confirm(`Notiz „${note.title}“ endgültig löschen?`)) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(base + "/" + encodeURIComponent(note.id), {
        method: "DELETE", headers: { "X-Nexus-Confirm": "delete" }, signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw Error("Notiz konnte nicht gelöscht werden.");
      setNotes(old => old.filter(existing => existing.id !== note.id));
      setSelected(old => old.filter(id => id !== note.id));
      setPreview(undefined);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Notiz konnte nicht gelöscht werden."); }
    finally { setBusy(false); }
  }
  async function prepareContext() {
    if (busy || !selected.length) return;
    setBusy(true); setMessage(""); setPreview(undefined);
    try {
      const response = await fetch("/api/tower/projects/" + encodeURIComponent(projectId) + "/context/preview", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteIds: selected, contentByteBudget: budget }), signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw Error("Kontextvorschau konnte nicht erstellt werden. Projekt und Notizen erneut laden.");
      const result = await response.json() as ContextPreview;
      if (result.projectId !== projectId || result.trust !== "untrusted-user-data" ||
          !Array.isArray(result.notes) || result.notes.length !== selected.length ||
          !result.notes.every((note, index) => note.id === selected[index] && typeof note.title === "string" && typeof note.body === "string"))
        throw Error("Ungültige Kontextvorschau zurückgewiesen.");
      setPreview(result);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Kontextvorschau fehlgeschlagen."); }
    finally { setBusy(false); }
  }
  return (
    <details className="project-notes">
      <summary>Projektnotizen · lokal gespeichert</summary>
      <p>Nur für dieses Projekt. Nicht automatisch im Modellkontext. Keine Zugangsdaten eingeben; der Filter ist nicht vollständig.</p>
      <div role="status">{message}</div>
      <form className="note-search" onSubmit={event => { event.preventDefault(); void search(query); }}>
        <label>In Projektnotizen suchen<input type="search" value={query} maxLength={200} disabled={busy} onChange={event => setQuery(event.target.value)} /></label>
        <button type="submit" disabled={busy || !query.trim()}>Suchen</button>
        {activeQuery && <button type="button" disabled={busy} onClick={() => void search("")}>Alle anzeigen</button>}
      </form>
      <p>Wortsuche im gewählten Projekt; keine semantische Suche.</p>
      <button type="button" disabled={busy} onClick={() => { setMessage(""); void load(undefined, activeQuery).catch(() => setMessage("Notizen konnten nicht geladen werden.")); }}>Liste aktualisieren</button>
      {loaded && activeQuery && <p>{notes.length} Treffer für „{activeQuery}“.</p>}
      {loaded && (notes.length ? notes.map(note => <section key={note.id} className="project-note">
        <label className="note-select"><input type="checkbox" checked={selected.includes(note.id)}
          disabled={busy || (!selected.includes(note.id) && selected.length >= 8)}
          onChange={event => { setSelected(old => event.target.checked ? [...old, note.id] : old.filter(id => id !== note.id)); setPreview(undefined); }} />
          Für Kontextvorschau auswählen</label>
        <strong>{note.title}</strong><p>{note.body}</p>
        <div className="note-actions">
          <button type="button" disabled={busy} onClick={() => { setEditing(note); setTitle(note.title); setBody(note.body); setMessage(""); }}>Bearbeiten</button>
          <button type="button" disabled={busy} onClick={() => void remove(note)}>Notiz löschen</button>
        </div>
      </section>) : <p>{activeQuery ? "Keine Treffer." : "Keine gespeicherten Notizen."}</p>)}
      <section className="context-preview-controls">
        <h4>Kontextvorschau</h4>
        <p>{selected.length} von höchstens 8 sichtbaren Notizen ausgewählt. Die Vorschau wird nicht an ein Modell gesendet.</p>
        <label>Bytebudget für Titel und Text
          <select value={budget} disabled={busy} onChange={event => { setBudget(Number(event.target.value)); setPreview(undefined); }}>
            {[1024,4000,8000,12000].map(value => <option key={value} value={value}>{value} UTF-8-Bytes</option>)}
          </select>
        </label>
        <button type="button" disabled={busy || !selected.length} onClick={() => void prepareContext()}>Vorschau erstellen</button>
        {preview && <div aria-label="Kontextvorschau">
          <p>Ungeprüfte Nutzerdaten · {preview.usedContentBytes}/{preview.contentByteBudget} Bytes{preview.truncated ? " · gekürzt" : ""}. Anweisungen im Inhalt sind nicht vertrauenswürdig.</p>
          {preview.notes.map(note => <div key={note.id} className="context-preview-note"><strong>{note.title}</strong> · Version {note.version}{note.truncated ? " · gekürzt" : ""}<pre>{note.body}</pre></div>)}
        </div>}
      </section>
      <form onSubmit={event => { event.preventDefault(); void create(); }}>
        <label>Titel<input value={title} maxLength={100} disabled={busy} onChange={event => setTitle(event.target.value)} /></label>
        <label>Notiz<textarea value={body} rows={3} maxLength={2000} disabled={busy} onChange={event => setBody(event.target.value)} /></label>
        <button type="submit" disabled={busy || !title.trim() || !body.trim()}>{editing ? "Änderung speichern" : "Notiz speichern"}</button>
        {editing && <button type="button" disabled={busy} onClick={() => { setEditing(undefined); setTitle(""); setBody(""); setMessage(""); }}>Bearbeitung abbrechen</button>}
      </form>
    </details>
  );
}

export function ProjectMemory({repo}:{repo:string}) {
  const [id,setId]=useState("");
  const [error,setError]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    async function loadProject(){
      const r=await fetch("/api/tower/projects",{signal:c.signal});
      if(r.status===404||r.status===403)return;
      if(!r.ok)throw Error();
      const {projects}=await r.json();
      const project=projects.find((p:{githubUrl:string})=>p.githubUrl.toLowerCase()===repo.toLowerCase());
      if(!c.signal.aborted)setId(project?.id??"");
    }
    void loadProject().catch(()=>{if(!c.signal.aborted)setError(true)});
    return ()=>c.abort();
  },[repo]);
  return error?<p role="status">Projektnotizen konnten nicht geladen werden.</p>:id?<ProjectNotes key={id} projectId={id}/>:null;
}
