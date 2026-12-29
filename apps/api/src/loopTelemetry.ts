import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  LoopRecord,
  LoopRound,
  LoopState,
  SprintFinding,
} from "../../../packages/shared-types/src/sprints.ts";
import { evidence, finding, matches, report } from "./sprintCommon.ts";
import { repairLimit } from "../../../packages/floor-engine/src/loop.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

/**
 * The loop ledger records every round of the verify/repair cycle. The budget
 * counts repair rounds, not model requests, and a stopped loop keeps its reason
 * so a later run cannot present the same attempt as new.
 */
export function openRecord(jobId: string, maxRepairs?: unknown): LoopRecord {
  return {
    jobId,
    budget: repairLimit(maxRepairs),
    used: 0,
    rounds: [],
  };
}

export function record(
  ledger: LoopRecord,
  floorId: number,
  state: LoopState,
  message: string,
  reason?: string,
): LoopRecord {
  const round: LoopRound = {
    round: ledger.rounds.length + 1,
    floorId: floorId as FloorId,
    state,
    message,
    at: new Date().toISOString(),
    ...(reason ? { reason } : {}),
  };
  ledger.rounds.push(round);
  if (state === "REPAIR") ledger.used++;
  if (state === "STOPPED") ledger.stopped = reason ?? "STOPPED";
  return ledger;
}

export type Decision =
  | { state: "VERIFY"; message: string }
  | { state: "REPAIR"; message: string }
  | { state: "PASSED"; message: string }
  | { state: "STOPPED"; message: string; reason: string };

/**
 * Decides the next loop state from an observed test result. Nothing here infers
 * a passing test: only an explicit exit code 0 with a passed flag does that.
 */
export function decide(input: {
  ledger: LoopRecord;
  draftDiff?: string;
  previousDiffs?: string[];
  testsPassed?: unknown;
  exitCode?: unknown;
  failureReason?: unknown;
  blocked?: unknown;
}): Decision {
  const diff = String(input.draftDiff ?? "");
  if (!diff.trim())
    return { state: "STOPPED", reason: "NO_PATCH", message: "Kein Patch erzeugt" };
  if ((input.previousDiffs ?? []).includes(diff))
    return {
      state: "STOPPED",
      reason: "DUPLICATE",
      message: "Identischer Patch bereits geprüft. Schleife gestoppt.",
    };
  if (input.testsPassed === true && input.exitCode === 0)
    return { state: "PASSED", message: "Testlauf bestanden; Wirkung bleibt zu prüfen" };
  if (input.failureReason !== "TEST_FAILED")
    return {
      state: "STOPPED",
      reason: String(input.failureReason ?? "UNVERIFIED"),
      message: "Testnachweis fehlt oder ist nicht auswertbar",
    };
  if (input.ledger.used >= input.ledger.budget)
    return {
      state: "STOPPED",
      reason: "LIMIT",
      message: "Test fehlgeschlagen. Korrekturlimit erreicht.",
    };
  return {
    state: "REPAIR",
    message: "Korrektur " + (input.ledger.used + 1) + " von " + input.ledger.budget,
  };
}

export async function saveRecord(q: Query, ledger: LoopRecord) {
  await q(
    "insert into loop_records(id,job_id,state) values($1,$2,$3)",
    crypto.randomUUID(),
    ledger.jobId,
    JSON.stringify(ledger),
  );
  return ledger;
}

// ---- Floors 9, 10, 39, 40 ----------------------------------------------------------

const floorFindings = (floorId: number, source: unknown): SprintFinding[] => {
  const map = evidence(source);
  const out: SprintFinding[] = [];
  const push = (kind: SprintFinding["kind"], statement: string, ev: string[] = []) =>
    out.push(finding(floorId as FloorId, kind, statement, ev));
  if (floorId === 9) {
    const tests = matches(map, /(^|[./_])(spec|tests?)[./_]/i, 6);
    push(tests.length ? "EVIDENCE" : "GAP", tests.length + " Testdateien", tests);
    push(
      "ACTION",
      "Ausgangstest vor dem Patch ausführen; ein zweiter grüner Lauf belegt keine Behebung",
    );
  }
  if (floorId === 10) {
    const ledger = openRecord("floor", 2);
    push("EVIDENCE", "Korrekturbudget " + ledger.budget + " Runden je Auftrag");
    push(
      "RISK",
      "Ohne Container-Laufzeit bleibt jeder Patch ungeprüft und wird gesperrt",
    );
    push("ACTION", "Erst Fehlerkategorie und Quellposition, dann ein neuer Entwurf");
  }
  if (floorId === 39) {
    const competitor = matches(map, /competitor|wettbewerb|benchmark/i, 5);
    push(
      competitor.length ? "EVIDENCE" : "GAP",
      competitor.length ? "Wettbewerbsnotizen vorhanden" : "Kein Wettbewerbsvergleich erkannt",
      competitor,
    );
    push("ACTION", "Vergleich mit Quelle und Datum belegen, nicht aus dem Gedächtnis");
  }
  if (floorId === 40) {
    const trends = matches(map, /trend|niche|nische|roadmap/i, 5);
    push(
      trends.length ? "EVIDENCE" : "GAP",
      trends.length ? "Trend- oder Roadmap-Notizen vorhanden" : "Keine Trendnotiz erkannt",
      trends,
    );
    push("ACTION", "Nachfrage messen, bevor Entwicklungszeit gebunden wird");
  }
  return out;
};

export const loopFloors = [9, 10, 39, 40] as const;

export function loopFloor(floorId: number, source: unknown) {
  return { ...report(floorFindings(floorId, source)), sprint: 7 };
}
