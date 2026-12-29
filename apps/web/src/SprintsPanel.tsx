import React, { useEffect, useState } from "react";
import { SPRINTS } from "../../../packages/shared-types/src/sprints.ts";
import type {
  DeepAgentSession,
  EngineeringJob,
  ReleaseRecord,
  SwarmRun,
} from "../../../packages/shared-types/src/sprints.ts";

type Status = {message: string; error?: boolean};

/**
 * Sprint 2-10 surface. Every action here calls the local server and renders
 * only what came back; a failed call shows the reason instead of a result.
 */
export function SprintsPanel({offline}: {offline: boolean}) {
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState<DeepAgentSession>();
  const [swarm, setSwarm] = useState<SwarmRun>();
  const [job, setJob] = useState<EngineeringJob>();
  const [release, setRelease] = useState<ReleaseRecord>();

  useEffect(() => {
    if (offline) return;
    void load();
  }, [offline]);

  async function call(path: string, body?: object) {
    const response = await fetch("/api/tower/" + path, {
      method: body ? "POST" : "GET",
      headers: body ? {"Content-Type": "application/json"} : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Error(
        typeof value.error === "string" ? value.error : "HTTP " + response.status,
      );
    return value;
  }

  async function load() {
    const [release] = await Promise.all([
      call("releases").catch(() => undefined),
    ]);
    if (release) setRelease(release);
  }

  async function run(action: () => Promise<void>, ok: string) {
    setBusy(true);
    setStatus(undefined);
    try {
      await action();
      setStatus({message: ok});
    } catch (e) {
      setStatus({message: e instanceof Error ? e.message : "Nicht ausgeführt", error: true});
    } finally {
      setBusy(false);
    }
  }

  const plan = () =>
    run(async () => {
      setSession(await call("deep-agent/session", {goal: ""}));
    }, "Plan aus den Belegen des letzten Laufs erstellt.");
  const askSwarm = () =>
    run(async () => {
      setSwarm(await call("swarm/run", {brief: "", budget: 4}));
    }, "Vier Rollen ausgeführt. Entwürfe sind ungeprüft.");
  const newJob = () =>
    run(async () => {
      setJob(await call("engineering/jobs", {brief: ""}));
    }, "Auftrag angelegt. Freigabe bleibt geschlossen, bis ein Entwurf geprüft ist.");
  const checkRelease = () =>
    run(async () => {
      setRelease(await call("releases", {version: "0.6.0-preview"}));
    }, "Release-Prüfung erstellt.");

  return (
    <section className="my-3">
      <h4>Sprints 2–10 · Module</h4>
      <p>
        {SPRINTS.length} Sprints über {SPRINTS.reduce((n, s) => n + s.floors.length, 0)}{" "}
        Etagen. Jede Etage berichtet nur, was der gescannte Stand belegt; ohne
        Nachweis bleibt ein Ergebnis gesperrt.
      </p>
      {offline ? (
        <p>
          Die Sprint-Module brauchen die Serverversion. Die Offline-Datei zeigt
          keine Belege aus einem Lauf.
        </p>
      ) : (
        <>
          <div className="flex gap-2 flex-wrap">
            <button disabled={busy} onClick={plan}>
              DeepAgent-Plan
            </button>
            <button disabled={busy} onClick={askSwarm}>
              Schwarm starten
            </button>
            <button disabled={busy} onClick={newJob}>
              Engineering-Auftrag
            </button>
            <button disabled={busy} onClick={checkRelease}>
              Release prüfen
            </button>
          </div>
          {busy && <p role="status">Modul arbeitet …</p>}
          {status && (
            <p role={status.error ? "alert" : undefined}>
              {status.error ? "Nicht ausgeführt: " : ""}
              {status.message}
            </p>
          )}
          {session && (
            <details open>
              <summary>
                DeepAgent · {session.tasks.length} Aufgaben · Commit{" "}
                {session.commit.slice(0, 7) || "unbekannt"}
              </summary>
              {session.tasks.map((t) => (
                <p key={t.id}>
                  F{t.floorId} · {t.title} — <small>{t.reason}</small>
                </p>
              ))}
            </details>
          )}
          {swarm && (
            <details open>
              <summary>
                Schwarm · Übereinstimmung {swarm.consensus} ·{" "}
                {swarm.roles.length} Rollen
              </summary>
              {swarm.roles.map((r) => (
                <p key={r.role}>
                  <strong>{r.role}</strong> · {r.message}
                </p>
              ))}
            </details>
          )}
          {job && (
            <details open>
              <summary>
                Engineering · {job.status} · Freigabe{" "}
                {job.gate.applyAllowed ? "offen" : "gesperrt"}
              </summary>
              {job.gate.reasons.map((r) => (
                <p key={r}>{r}</p>
              ))}
            </details>
          )}
          {release && (
            <details open>
              <summary>
                Release {release.version} · {release.gate}
              </summary>
              {release.checks.map((c) => (
                <p key={c.kind}>
                  {c.kind} · {c.status} — <small>{c.evidence}</small>
                </p>
              ))}
              <small>Manifest {release.manifestSha256.slice(0, 16)}…</small>
            </details>
          )}
        </>
      )}
    </section>
  );
}
