import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  RepoEvidence,
  SprintFinding,
  SwarmRole,
  SwarmRoleResult,
  SwarmRun,
} from "../../../packages/shared-types/src/sprints.ts";
import { evidence, finding, matches, report } from "./sprintCommon.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

const ROLES: SwarmRole[] = ["STRATEGY", "DEVELOPMENT", "SECURITY", "REVIEW"];
const MAX_BUDGET = 4;
const MAX_BRIEF = 1200;

export function budget(value: unknown) {
  if (value === undefined) return MAX_BUDGET;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_BUDGET
  )
    throw Error("SCHWARM_BUDGET_UNGUELTIG");
  return value;
}

/**
 * Each role reads the same repository evidence and reports only what that
 * evidence supports. Roles never confirm each other: a result is a draft, and
 * the consensus score is an agreement ratio over reported findings, not proof.
 */
function roleFindings(
  role: SwarmRole,
  brief: string,
  map: RepoEvidence,
): SprintFinding[] {
  const out: SprintFinding[] = [];
  const push = (kind: SprintFinding["kind"], statement: string, ev: string[] = []) =>
    out.push(finding(5, kind, statement, ev));
  if (role === "STRATEGY") {
    push(
      "EVIDENCE",
      "Auftrag: " + (brief.trim() ? brief.trim().slice(0, 160) : "kein Auftrag hinterlegt"),
    );
    push(
      map.tests ? "EVIDENCE" : "GAP",
      map.tests ? "Testnachweis als Reifegrad-Beleg" : "Ohne Test kein belastbarer Pilot",
    );
    push("ACTION", "Kleinster zahlungsfähiger Schritt vor jeder Ausweitung");
  }
  if (role === "DEVELOPMENT") {
    const sources = matches(map, /\.(ts|tsx|js|jsx|py|java|kt)$/, 6);
    push(sources.length ? "EVIDENCE" : "GAP", sources.length + " Quelldateien", sources);
    push(
      map.markers.length ? "ACTION" : "EVIDENCE",
      map.markers.length
        ? map.markers.length + " Markierungen als Arbeitsvorrat"
        : "Keine offene Markierung",
      map.markers.slice(0, 5),
    );
    push(
      map.ci ? "EVIDENCE" : "RISK",
      map.ci ? "CI vorhanden" : "Ohne CI bleibt jede Änderung ungeprüft",
    );
  }
  if (role === "SECURITY") {
    const secrets = matches(map, /\.env|secret|vault|credential/i, 6);
    push(
      secrets.length ? "EVIDENCE" : "GAP",
      secrets.length
        ? "Dateien mit Secret-Bezug; Inhalte wurden nicht geprüft"
        : "Keine Secret-Datei erkannt (kein Beweis für Abwesenheit)",
      secrets,
    );
    const envExample = matches(map, /\.env\.(example|template|sample)$/i, 3);
    push(
      envExample.length ? "EVIDENCE" : "RISK",
      envExample.length
        ? "Schlüsselnamen dokumentiert"
        : "Keine Schlüssel-Dokumentation; Einrichtung nicht reproduzierbar",
      envExample,
    );
    push("ACTION", "Berechtigungen je Integration begrenzen und widerrufbar halten");
  }
  if (role === "REVIEW") {
    const tests = matches(map, /(^|[./_])(spec|tests?)[./_]/i, 6);
    push(
      tests.length ? "EVIDENCE" : "GAP",
      tests.length ? "Testdateien im Baum" : "Keine Testdateien",
      tests,
    );
    push(
      map.invalidManifests ? "RISK" : "EVIDENCE",
      map.invalidManifests
        ? map.invalidManifests + " unlesbare Manifeste"
        : "Alle gefundenen Manifeste lesbar",
    );
    push("ACTION", "Ergebnis erst nach externem Testlauf als geprüft bezeichnen");
  }
  return out;
}

export function runSwarm(input: {
  projectId: string;
  brief: string;
  source: unknown;
  budget?: unknown;
}): SwarmRun {
  const map = evidence(input.source);
  const brief = String(input.brief ?? "").slice(0, MAX_BRIEF);
  const limit = budget(input.budget);
  const roles: SwarmRoleResult[] = ROLES.slice(0, limit).map((role) => {
    const findings = roleFindings(role, brief, map);
    const gaps = findings.filter((f) => f.kind === "GAP" || f.kind === "RISK");
    return {
      role,
      status: findings.length === 0 ? "BLOCKED" : gaps.length ? "SUCCESS" : "SUCCESS",
      message:
        findings.map((f) => f.statement).join(" · ") || "Keine Belege erfasst",
      findings,
      blocked: findings.length === 0,
    };
  });
  const covered = roles.filter((r) => r.findings.length > 0).length;
  const dissent = roles
    .flatMap((r) => r.findings.filter((f) => f.kind === "RISK" || f.kind === "GAP"))
    .map((f) => f.statement);
  return {
    id: crypto.randomUUID(),
    projectId: input.projectId,
    brief,
    commit: map.sha,
    budget: limit,
    roles,
    consensus: roles.length ? Number((covered / roles.length).toFixed(2)) : 0,
    dissent: dissent.slice(0, 8),
    createdAt: new Date().toISOString(),
  };
}

export async function saveRun(q: Query, run: SwarmRun) {
  await q(
    "insert into swarm_runs(id,project_id,brief,commit,state) values($1,$2,$3,$4,$5) on conflict(id) do update set state=excluded.state",
    run.id,
    run.projectId,
    run.brief,
    run.commit,
    JSON.stringify(run),
  );
  return run;
}

export async function latestRun(q: Query, projectId: string) {
  const rows = await q(
    "select state from swarm_runs where project_id=$1 order by created_at desc limit 1",
    projectId,
  );
  return (rows[0]?.state ?? null) as SwarmRun | null;
}

// ---- Floors 5, 41, 43, 48 ---------------------------------------------------------

const floorFindings = (
  floorId: number,
  goal: string,
  source: unknown,
): SprintFinding[] => {
  const map = evidence(source);
  const out: SprintFinding[] = [];
  const push = (kind: SprintFinding["kind"], statement: string, ev: string[] = []) =>
    out.push(finding(floorId as FloorId, kind, statement, ev));
  if (floorId === 5) {
    const run = runSwarm({ projectId: "floor", brief: goal, source: map });
    push(
      "EVIDENCE",
      run.roles.length + " Rollen, Übereinstimmung " + run.consensus,
      run.roles.map((r) => r.role),
    );
    for (const item of run.dissent.slice(0, 3)) push("RISK", item);
    push("ACTION", "Rollenentwürfe sind ungeprüft; keine automatische Veröffentlichung");
  }
  if (floorId === 41) {
    const multi = matches(map, /(^|\/)(packages|apps|modules)\/|\.gitmodules$/i, 6);
    push(
      multi.length ? "EVIDENCE" : "GAP",
      multi.length ? "Mehrteiliges Repository erkannt" : "Kein Hinweis auf geteilte Pakete",
      multi,
    );
    push("ACTION", "Geteilte Typen zuerst vereinheitlichen, dann Pakete verbinden");
  }
  if (floorId === 43) {
    const support = matches(map, /support|helpdesk|faq|kontakt/i, 5);
    push(
      support.length ? "EVIDENCE" : "GAP",
      support.length ? "Supportpfad vorhanden" : "Kein Supportkanal erkannt",
      support,
    );
    push("ACTION", "Antwortzeit und Eskalation schriftlich festhalten");
  }
  if (floorId === 48) {
    const conflicts = map.files.filter((file) => /\.(orig|rej|BACKUP|BASE|LOCAL|REMOTE)$/.test(file));
    push(
      conflicts.length ? "RISK" : "EVIDENCE",
      conflicts.length
        ? conflicts.length + " Dateien aus einem abgebrochenen Merge"
        : "Keine Merge-Reste im Dateimuster",
      conflicts.slice(0, 6),
    );
    push("ACTION", "Konflikt vor dem nächsten Lauf auflösen, nicht überschreiben");
  }
  return out;
};

export const swarmFloors = [5, 41, 43, 48] as const;

export function swarmFloor(floorId: number, goal: string, source: unknown) {
  return { ...report(floorFindings(floorId, goal, source)), sprint: 4 };
}
