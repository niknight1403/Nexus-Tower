import React, { useState } from "react";
type Role = {role: string; output: string; routes: string[]};
type SwarmResult = {dryRun: boolean; roles: Role[]; note: string};
export function SwarmPanel({offline}: {offline: boolean}) {
  const [prompt, setPrompt] = useState("");
  const [consent, setConsent] = useState(false);
  const [includeSmithy, setIncludeSmithy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<SwarmResult>();
  const [smithy, setSmithy] = useState<unknown>();
  async function post(path: string, body: object) {
    const response = await fetch("/api/tower/swarm/" + path, {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(body)});
    const value = await response.json();
    if (!response.ok) throw Error(typeof value.error === "string" ? value.error : "INTEGRATION_UNAVAILABLE");
    return value;
  }
  async function swarm(dryRun: boolean) {
    setBusy(true); setMessage(""); setResult(undefined);
    try { setResult(await post("execute", {prompt, publicConsent: consent, dryRun, includeSmithy})); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Schwarm nicht erreichbar"); }
    finally { setBusy(false); }
  }
  async function inspect(tool: string) {
    setBusy(true); setMessage(""); setSmithy(undefined);
    try { setSmithy(await post("smithy", {tool})); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Schmiede nicht verfügbar"); }
    finally { setBusy(false); }
  }
  return <section className="my-3">
    <h4>F05 · Agentenschwarm</h4>
    <p>Drei begrenzte Rollen über OmniMesh und Free Route Hunter. Kein Nachweis allgemeiner künstlicher Intelligenz; keine automatische Änderung oder Freigabe.</p>
    {offline ? <p>Für den Schwarm und die Werkzeug-Schmiede ist die separat konfigurierte Serverversion nötig. Diese APK ist kein Server-Client.</p> : <>
      <label htmlFor="swarm-prompt">Öffentlicher Auftrag</label>
      <textarea id="swarm-prompt" className="w-full my-2" style={{minHeight: "110px", padding: "10px", borderRadius: "12px", color: "inherit", background: "#111a2b"}} maxLength={800} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="Nur öffentliche, nicht vertrauliche Informationen" />
      <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> Ich bestätige: Der Auftrag ist öffentlich und darf an externe Modellanbieter gesendet werden.</label>
      <label><input type="checkbox" checked={includeSmithy} onChange={e => setIncludeSmithy(e.target.checked)} /> Schmiede-Zusammenfassung freigeben: Anzahl Manifeste und Prüfskripte sowie JSON-Status.</label>
      <p>Keine Zugangsdaten, privaten Dateien oder personenbezogenen Daten eingeben. Bis zu drei Rollen; je Rolle kann die Mesh-Kaskade mehrere freie Routen versuchen. Kostenlosigkeit und Kontingente beim Anbieter prüfen.</p>
      <div className="flex gap-2 flex-wrap">
        <button disabled={busy || !consent || !prompt.trim()} onClick={() => swarm(true)}>Routenplan prüfen</button>
        <button disabled={busy || !consent || !prompt.trim()} onClick={() => swarm(false)}>Schwarm ausdrücklich starten</button>
      </div>
      <p>Der Routenplan ist keine Inferenzprüfung. Ein echter Lauf sendet den Auftrag extern; kein automatisches Fallback auf bezahlte Routen.</p>
      <h4>VillaForge Werkzeug-Schmiede · lokal und lesend</h4>
      <p>Prüft nur das serverseitig konfigurierte Projekt. Nur bei aktivierter Freigabe werden die genannten aggregierten Werte an Modelle gesendet; keine Namen oder Inhalte.</p>
      <div className="flex gap-2 flex-wrap">
        <button disabled={busy} onClick={() => inspect("inventory")}>Projektinventur</button>
        <button disabled={busy} onClick={() => inspect("json-check")}>JSON prüfen</button>
      </div>
      {busy && <p role="status">Prüfung läuft …</p>}
      {message && <p role="alert">Nicht ausgeführt: {message}. Serverkonfiguration und Gateway prüfen.</p>}
      {result && <div><h4>{result.dryRun ? "Routenplan · keine Inferenz" : "Ungeprüfte Schwarm-Ergebnisse"}</h4>
        {result.roles.map(r => <details key={r.role} open><summary>{r.role} · {r.routes.join(", ") || "keine Route"}</summary><p>{r.output || "Nur Planung, kein Modellaufruf."}</p></details>)}<p>{result.note}</p></div>}
      {smithy !== undefined && <details open><summary>Schmiede-Ergebnis · lokal</summary><pre>{JSON.stringify(smithy, null, 2)}</pre></details>}
    </>}
  </section>;
}
