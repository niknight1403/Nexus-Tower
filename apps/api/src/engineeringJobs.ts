import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  EngineeringDraft,
  EngineeringGate,
  EngineeringJob,
  EngineeringJobStatus,
  SprintFinding,
} from "../../../packages/shared-types/src/sprints.ts";
import { evidence, finding, matches, report, sha256 } from "./sprintCommon.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

const MAX_BRIEF = 1200;
const MAX_DIFF = 40000;
const STATUSES: EngineeringJobStatus[] = [
  "QUEUED",
  "DRAFT",
  "VERIFIED",
  "BLOCKED",
  "FAILED",
];

export const SECRET_PATTERN =
  /BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_\w{20}|github_pat_[\w]{20,}|AKIA[A-Z0-9]{16}|sk-[\w-]{20}|(?:password|api[_-]?key|secret)\s*[:=]\s*["'][^"']{8}/i;

export function createJob(
  projectId: string,
  brief: string,
  source: unknown,
): EngineeringJob {
  const map = evidence(source);
  return {
    id: crypto.randomUUID(),
    projectId,
    brief: String(brief ?? "").slice(0, MAX_BRIEF),
    commit: map.sha,
    status: "QUEUED",
    drafts: [],
    gate: { applyAllowed: false, reasons: ["Noch kein geprüfter Entwurf"] },
    createdAt: new Date().toISOString(),
  };
}

/**
 * A gate opens only on evidence: a syntactically valid, secret-free draft that
 * differs from every earlier draft of the same job. Passing the gate is not a
 * test result and never means the change is correct.
 */
export function evaluateGate(job: EngineeringJob): EngineeringGate {
  const reasons: string[] = [];
  const last = job.drafts.at(-1);
  if (!last) reasons.push("Kein Entwurf vorhanden");
  else {
    if (!last.diff.trim()) reasons.push("Entwurf ohne Diff");
    if (!last.syntaxOk) reasons.push("Syntaxprüfung fehlgeschlagen");
    if (!last.secretFree) reasons.push("Mögliches Geheimnis im Entwurf");
    if (last.diff.length > MAX_DIFF) reasons.push("Diff zu groß");
    if (job.drafts.some((d) => d.id !== last.id && d.diff === last.diff))
      reasons.push("Identischer Diff bereits vorhanden");
    if (job.status === "FAILED") reasons.push("Lauf fehlgeschlagen");
  }
  return { applyAllowed: reasons.length === 0, reasons };
}

export function addDraft(
  job: EngineeringJob,
  input: { file: string; diff: string; syntaxOk: boolean },
): EngineeringJob {
  if (typeof input.file !== "string" || !input.file.trim())
    throw Error("DATEI_UNBEKANNT");
  const diff = String(input.diff ?? "").slice(0, MAX_DIFF);
  const draft: EngineeringDraft = {
    id: crypto.randomUUID(),
    version: job.drafts.length + 1,
    file: input.file,
    diff,
    checksumSha256: sha256(diff),
    syntaxOk: input.syntaxOk === true,
    secretFree: !SECRET_PATTERN.test(diff),
    createdAt: new Date().toISOString(),
  };
  job.drafts.push(draft);
  job.gate = evaluateGate(job);
  job.status = job.gate.applyAllowed ? "VERIFIED" : "DRAFT";
  return job;
}

export function setStatus(job: EngineeringJob, status: unknown) {
  if (!STATUSES.includes(status as EngineeringJobStatus))
    throw Error("STATUS_UNGUELTIG");
  job.status = status as EngineeringJobStatus;
  job.gate = evaluateGate(job);
  return job;
}

export async function saveJob(q: Query, job: EngineeringJob) {
  await q(
    "insert into engineering_jobs(id,project_id,brief,commit,state) values($1,$2,$3,$4,$5) on conflict(id) do update set state=excluded.state",
    job.id,
    job.projectId,
    job.brief,
    job.commit,
    JSON.stringify(job),
  );
  return job;
}

export async function loadJob(q: Query, id: string) {
  const rows = await q("select state from engineering_jobs where id=$1", id);
  return (rows[0]?.state ?? null) as EngineeringJob | null;
}

export async function listJobs(q: Query, projectId: string) {
  const rows = await q(
    "select state from engineering_jobs where project_id=$1 order by created_at desc limit 20",
    projectId,
  );
  return rows.map((r) => r.state as EngineeringJob);
}

// ---- Floors 11, 13, 24, 29 ---------------------------------------------------------

const floorFindings = (floorId: number, source: unknown): SprintFinding[] => {
  const map = evidence(source);
  const out: SprintFinding[] = [];
  const push = (kind: SprintFinding["kind"], statement: string, ev: string[] = []) =>
    out.push(finding(floorId as FloorId, kind, statement, ev));
  if (floorId === 11) {
    const sast = matches(map, /security|codeql|sast|semgrep|audit/i, 5);
    push(
      sast.length ? "EVIDENCE" : "GAP",
      sast.length ? "Statische Prüfung im Repository" : "Keine statische Sicherheitsprüfung",
      sast,
    );
    const risky = matches(map, /\.(env|pem|key)$|id_rsa/i, 5);
    push(
      risky.length ? "RISK" : "EVIDENCE",
      risky.length
        ? "Dateien mit Schlüssel-Endung im Baum; Inhalt nicht geprüft"
        : "Keine Schlüsseldatei im Dateimuster",
      risky,
    );
    push("ACTION", "Befund vor dem Patch reproduzieren, sonst ist die Behebung unbelegt");
  }
  if (floorId === 13) {
    const licence = matches(map, /^licen[cs]e(\.|$)|copying/i, 3);
    push(
      licence.length ? "EVIDENCE" : "GAP",
      licence.length ? "Lizenzdatei vorhanden" : "Keine Lizenzdatei erkannt",
      licence,
    );
    const locks = matches(map, /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock)$/i, 3);
    push(
      locks.length ? "EVIDENCE" : "RISK",
      locks.length ? "Lockfile vorhanden; Abhängigkeiten reproduzierbar" : "Kein Lockfile",
      locks,
    );
  }
  if (floorId === 24) {
    const assets = matches(map, /\.(png|jpe?g|webp|svg|mp4|woff2?)$/i, 6);
    push(
      assets.length ? "EVIDENCE" : "GAP",
      assets.length + " Medien-Assets",
      assets,
    );
    push("ACTION", "Nutzungsrechte je Asset belegen, nicht annehmen");
  }
  if (floorId === 29) {
    const feedback = matches(map, /issue_template|bug_report|feedback|support/i, 5);
    push(
      feedback.length ? "EVIDENCE" : "GAP",
      feedback.length ? "Rückmeldeweg vorhanden" : "Kein Rückmeldeweg erkannt",
      feedback,
    );
    push("ACTION", "Jede Meldung braucht Reproduktion und Erwartung");
  }
  return out;
};

export const engineeringFloors = [11, 13, 24, 29] as const;

export function engineeringFloor(floorId: number, source: unknown) {
  return { ...report(floorFindings(floorId, source)), sprint: 6 };
}
