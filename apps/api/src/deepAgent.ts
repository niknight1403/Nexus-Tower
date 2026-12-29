import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  DeepAgentNote,
  DeepAgentReply,
  DeepAgentSession,
  DeepAgentTask,
  RepoEvidence,
  SprintFinding,
} from "../../../packages/shared-types/src/sprints.ts";
import { evidence, finding, matches, report, sha256 } from "./sprintCommon.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

const MAX_TASKS = 8;
const MAX_GOAL = 500;

/**
 * Sprint 2 turns a stated project goal plus the scanned repository into an
 * ordered task list over real floors. The plan is deterministic: the same
 * evidence always yields the same tasks, and every task names its evidence.
 */
export function planTasks(goal: string, source: unknown): DeepAgentTask[] {
  const map = evidence(source);
  const text = (goal ?? "").slice(0, MAX_GOAL).toLowerCase();
  // Base order is a working priority, not a ranking of importance: a test
  // baseline comes before code changes, and a code change before cosmetics.
  const tasks: (Omit<DeepAgentTask, "id" | "status"> & { base: number })[] = [];
  const add = (
    title: string,
    floorId: FloorId,
    reason: string,
    ev: string[],
    base: number,
  ) => tasks.push({ title, floorId, reason, evidence: ev, base });

  if (!map.tests)
    add(
      "Testnachweis herstellen",
      9,
      "Keine Testdatei im Dateimuster erkannt.",
      matches(map, /(^|[./_])(spec|tests?)[./_]/, 3),
      60,
    );
  if (!map.ci)
    add(
      "CI-Pipeline einrichten",
      17,
      "Kein GitHub-Workflow im Repository.",
      [],
      50,
    );
  if (map.markers.length)
    add(
      "Offene Markierungen abarbeiten (" + map.markers.length + ")",
      3,
      "Der Scanner fand TODO/FIXME-Markierungen.",
      map.markers.slice(0, 5),
      30,
    );
  if (map.invalidManifests)
    add(
      "Fehlerhafte package.json korrigieren (" + map.invalidManifests + ")",
      2,
      "Manifeste waren nicht auswertbar und wurden übersprungen.",
      [],
      40,
    );
  if (!matches(map, /(^|\/)(docs?|wiki)\//i, 1).length && !matches(map, /readme\.md$/i, 1).length)
    add(
      "Dokumentation ergänzen",
      27,
      "Weder README noch Dokumentationsordner erkannt.",
      [],
      15,
    );
  if (!matches(map, /privacy|consent|datenschutz/i, 1).length)
    add(
      "Datenschutz und Einwilligung prüfen",
      12,
      "Keine Datei mit Datenschutz- oder Einwilligungsbezug.",
      [],
      25,
    );
  if (map.envKeys.length)
    add(
      "Secret-Referenzen prüfen (" + map.envKeys.length + ")",
      22,
      "Umgebungsschlüssel sind dokumentiert; Werte gehören in einen Tresor.",
      map.envKeys.slice(0, 5),
      20,
    );
  if (!matches(map, /i18n|locales?|l10n/i, 1).length)
    add(
      "Lokalisierung vorbereiten",
      26,
      "Keine Lokalisierungsdatei erkannt.",
      [],
      10,
    );

  const priority = (task: { floorId: FloorId; base: number }) => {
    const hit = (word: string, floor: number) =>
      text.includes(word) && Number(task.floorId) === floor ? 100 : 0;
    return (
      task.base +
      hit("test", 9) +
      hit("ci", 17) +
      hit("doku", 27) +
      hit("datenschutz", 12) +
      hit("sicherheit", 11) +
      hit("übersetz", 26) +
      hit("lokal", 26)
    );
  };
  return tasks
    .map((task) => ({ task, score: priority(task) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(a.task.floorId) - Number(b.task.floorId),
    )
    .slice(0, MAX_TASKS)
    .map(({ task }) => {
      // The internal base score orders the plan; it is not part of the contract.
      const { base, ...rest } = task;
      void base;
      return {
        ...rest,
        id: "t-" + sha256(task.title + "|" + task.floorId).slice(0, 12),
        status: "OPEN" as const,
      };
    });
}

export function nextTask(session: DeepAgentSession) {
  return session.tasks.find((t) => t.status === "OPEN");
}

/**
 * Grounded answers only. A question is answered from the recorded evidence;
 * when the evidence does not cover it the reply says so instead of inventing.
 */
export function answer(
  session: DeepAgentSession,
  question: string,
  source: unknown,
): DeepAgentReply {
  const map = evidence(source);
  const q = (question ?? "").slice(0, MAX_GOAL).toLowerCase();
  const open = session.tasks.filter((t) => t.status === "OPEN");
  const say = (message: string): DeepAgentReply => ({
    message,
    source: "RULE",
    tasks: open.slice(0, 5),
  });
  if (!q.trim()) return say("Frage fehlt.");
  if (/wie viele dateien|dateien|umfang|gr(ö|oe)sse/.test(q))
    return say(
      map.files.length +
        " Dateien, " +
        map.dependencies.length +
        " JS-Abhängigkeiten, Commit " +
        (map.sha ? map.sha.slice(0, 7) : "unbekannt") +
        ".",
    );
  if (/test/.test(q))
    return say(
      map.tests
        ? "Testdateien sind vorhanden. Ein grüner Lauf ist noch nicht belegt."
        : "Es wurden keine Testdateien erkannt. Die Testabdeckung ist offen.",
    );
  if (/offen|n(ä|ae)chst|weiter|plan|aufgabe/.test(q))
    return say(
      open.length
        ? "Nächster Schritt: " + open[0].title + " (" + open[0].reason + ")"
        : "Keine offene Aufgabe. Der Plan ist abgearbeitet; neue Belege erzeugen neue Aufgaben.",
    );
  if (/risiko|sicherheit|secret|schl(ü|ue)ssel/.test(q))
    return say(
      map.envKeys.length
        ? map.envKeys.length +
          " dokumentierte Umgebungsschlüssel. Werte gehören nicht ins Repository; Rotation ist nicht geprüft."
        : "Keine Umgebungsschlüssel dokumentiert. Das ist kein Nachweis, dass keine Geheimnisse im Code liegen.",
    );
  if (/ci|pipeline|workflow/.test(q))
    return say(
      map.ci
        ? "GitHub-Workflows sind vorhanden. Ob der letzte Lauf grün war, zeigt erst der Lauf selbst."
        : "Kein GitHub-Workflow im Repository. Jeder Push ist ungeprüft.",
    );
  return say(
    "Belegt sind " +
      map.files.length +
      " Dateien, " +
      map.markers.length +
      " offene Markierungen und " +
      open.length +
      " offene Aufgaben. Für alles Weitere fehlt ein Beleg im Repository.",
  );
}

export function createSession(
  projectId: string,
  goal: string,
  source: unknown,
): DeepAgentSession {
  const map = evidence(source);
  const tasks = planTasks(goal, map);
  const notes: DeepAgentNote[] = tasks.slice(0, 3).map((task, i) => ({
    id: "n-" + sha256(task.id + i).slice(0, 12),
    kind: "FINDING",
    text: task.reason,
    createdAt: new Date().toISOString(),
  }));
  return {
    id: crypto.randomUUID(),
    projectId,
    goal: (goal ?? "").slice(0, MAX_GOAL),
    commit: map.sha,
    createdAt: new Date().toISOString(),
    turn: 0,
    tasks,
    notes,
  };
}

export function advanceSession(session: DeepAgentSession, taskId: string) {
  const task = session.tasks.find((t) => t.id === taskId);
  if (!task) throw Error("AUFGABE_UNBEKANNT");
  if (task.status !== "OPEN") throw Error("AUFGABE_NICHT_OFFEN");
  task.status = "DONE";
  session.turn++;
  session.notes.push({
    id: "n-" + crypto.randomUUID().slice(0, 8),
    kind: "DECISION",
    text: task.title + " abgeschlossen (Etage " + task.floorId + ")",
    createdAt: new Date().toISOString(),
  });
  return session;
}

// ---- Floors 1, 2, 3, 4, 25, 27, 28 -------------------------------------------------

const floorFindings = (
  floorId: number,
  goal: string,
  source: unknown,
): SprintFinding[] => {
  const map = evidence(source);
  const out: SprintFinding[] = [];
  const push = (
    kind: SprintFinding["kind"],
    statement: string,
    ev: string[] = [],
  ) => out.push(finding(floorId as FloorId, kind, statement, ev));
  const readiness = [
    map.tests,
    map.ci,
    map.markers.length === 0,
    !!matches(map, /readme\.md$/i, 1).length,
  ].filter(Boolean).length;

  if (floorId === 1) {
    push("EVIDENCE", "Marktreife " + readiness + "/4 belegt", map.files.slice(0, 3));
    if (!map.tests) push("GAP", "Ohne Testnachweis ist kein zahlender Pilot belegbar");
    if (!map.ci) push("GAP", "Ohne CI ist jede Änderung ungeprüft");
    if (readiness >= 3)
      push("ACTION", "Betreuten Pilot mit fünf Teams ansetzen und Zusagen messen");
  }
  if (floorId === 2) {
    push("EVIDENCE", map.files.length + " Dateien im Baum", matches(map, /\.(ts|tsx|js)$/, 3));
    if (map.invalidManifests)
      push("RISK", map.invalidManifests + " fehlerhafte Manifeste übersprungen");
    if (map.markers.length)
      push("GAP", map.markers.length + " Dateien mit offenen Markierungen", map.markers.slice(0, 5));
    push("ACTION", "Erst Testpfad, dann Struktur umbauen");
  }
  if (floorId === 3) {
    if (!map.markers.length)
      push("GAP", "Keine offene Markierung: kein belegter Ausgangspunkt für eine Änderung");
    else
      push("EVIDENCE", "Änderungskandidaten aus Markierungen", map.markers.slice(0, 5));
    const plan = planTasks(goal, map);
    if (plan.length) push("ACTION", plan[0].title, plan[0].evidence);
  }
  if (floorId === 4) {
    const payments = ["stripe", "digistore24"].filter((d) =>
      map.dependencies.some((x) => x === d),
    );
    push(
      payments.length ? "EVIDENCE" : "GAP",
      payments.length
        ? "Zahlweg vorhanden: " + payments.join(", ")
        : "Kein Zahlweg im Abhängigkeitsbaum",
      payments,
    );
    const mail = ["nodemailer", "resend", "@sendgrid/mail"].filter((d) =>
      map.dependencies.some((x) => x === d),
    );
    push(
      mail.length ? "EVIDENCE" : "GAP",
      mail.length ? "Mailversand vorhanden: " + mail.join(", ") : "Kein Mailversand erkannt",
      mail,
    );
    push("ACTION", "Erst einen Kanal belegen, dann Reichweite skalieren");
  }
  if (floorId === 25) {
    const onboarding = matches(map, /onboard|welcome|tutorial|getting-started/i, 4);
    push(
      onboarding.length ? "EVIDENCE" : "GAP",
      onboarding.length
        ? "Onboarding-Dateien vorhanden"
        : "Kein Onboarding-Pfad im Repository",
      onboarding,
    );
    push("ACTION", "Aktivierung in unter zwei Minuten belegen, nicht behaupten");
  }
  if (floorId === 27) {
    const docs = matches(map, /(^|\/)(docs?|wiki)\/|readme\.md$/i, 5);
    push(
      docs.length ? "EVIDENCE" : "GAP",
      docs.length ? "Dokumentation vorhanden" : "Keine Dokumentation erkannt",
      docs,
    );
    if (map.envKeys.length)
      push("ACTION", "Einrichtung mit " + map.envKeys.length + " Schlüsseln dokumentieren", map.envKeys.slice(0, 4));
  }
  if (floorId === 28) {
    const experiments = matches(map, /experiment|ab-test|variant/i, 4);
    push(
      experiments.length ? "EVIDENCE" : "GAP",
      experiments.length
        ? "Experimentstruktur vorhanden"
        : "Keine Experimentstruktur; A/B-Aussagen bleiben unbelegt",
      experiments,
    );
    push("ACTION", "Eine Hypothese, eine Kennzahl, ein Zeitfenster");
  }
  return out;
};

export const deepAgentFloors = [1, 2, 3, 4, 25, 27, 28] as const;

export function deepAgentFloor(floorId: number, goal: string, source: unknown) {
  return { ...report(floorFindings(floorId, goal, source)), sprint: 2 };
}

// ---- Persistence ------------------------------------------------------------------

export async function saveSession(q: Query, session: DeepAgentSession) {
  await q(
    "insert into deep_agent_sessions(id,project_id,goal,commit,state) values($1,$2,$3,$4,$5) on conflict(id) do update set state=excluded.state",
    session.id,
    session.projectId,
    session.goal,
    session.commit,
    JSON.stringify(session),
  );
  return session;
}

export async function loadSession(q: Query, id: string) {
  const rows = await q("select state from deep_agent_sessions where id=$1", id);
  return (rows[0]?.state ?? null) as DeepAgentSession | null;
}

export async function latestSession(q: Query, projectId: string) {
  const rows = await q(
    "select state from deep_agent_sessions where project_id=$1 order by created_at desc limit 1",
    projectId,
  );
  return (rows[0]?.state ?? null) as DeepAgentSession | null;
}
