import {signals,audit} from "./audit.ts";
import { advance } from "./loop.ts";
import definitions from "./floors.json" with { type: "json" };
import type {
  FloorDefinition,
  FloorId,
  FloorRunContext,
  FloorStatus,
  ProjectArtifact,
  SwarmProposal,
  ApexDecision,
  TowerEventEnvelope,
} from "../../shared-types/src/tower.ts";
export class FloorRegistry {
  floors: FloorDefinition[];
  constructor(data = definitions) {
    if (
      data.length !== 51 ||
      data.some((x, i) => x.floorId !== i || !x.allowedTools.length) ||
      new Set(data.map((x) => x.code)).size !== 51
    )
      throw Error("Registry ungültig");
    this.floors = data.map((x) => ({
      ...x,
      floorId: x.floorId as FloorId,
      status: "IDLE",
      policyVersion: 1,
      inputSchema: { type: "object", required: ["traceId", "projectId"] },
      outputSchema: { type: "object", required: ["message"] },
    }));
  }
}
export const floors = new FloorRegistry().floors;
/** Registry entries without an implementation must never claim success. */
export const executableFloors = new Set<number>([0, 1, 2, 3, 4, 5, 9, 10, 23, 31, 38, 46, 49, 50]);
/** A sprint module registers a real handler for its floor. */
export type FloorHandler = (r: Run) => Promise<Output>;
const handlers = new Map<number, FloorHandler>();
export function registerFloorHandler(floorId: number, handler: FloorHandler) {
  if (!Number.isInteger(floorId) || floorId < 0 || floorId > 50)
    throw Error("Etage ungültig");
  handlers.set(floorId, handler);
}
export function floorHandlerCount() {
  return handlers.size;
}
export function handledFloors() {
  return [...handlers.keys()].sort((a, b) => a - b);
}

export interface Run extends FloorRunContext {
  goal?: string;
  maxRepairs?: number;
  queue: FloorId[];
  paused?: FloorId[];
  expectedSha?: string;
  operation?: "TEST"|"BUILD";
  events: TowerEventEnvelope[];
  artifacts: ProjectArtifact[];
  proposals: SwarmProposal[];
  decision?: ApexDecision;
  revision: number;
}
const uuid = () => crypto.randomUUID();
export function log(r: Run, i: FloorId, status: FloorStatus, message: string) {
  r.revision++;
  r.events.unshift({
    traceId: r.traceId,
    eventId: uuid(),
    timestamp: new Date().toISOString(),
    sourceFloor: i,
    targetFloor: r.queue[0] ?? null,
    status,
    message,
  });
}
export function start(
  githubUrl: string,
  demo: boolean,
  autopilot: boolean,
  projectId: string = uuid(),
): Run {
  if (
    !demo &&
    (!/^https:\/\/github\.com\/[\w-]{1,39}\/[\w.-]{1,100}$/.test(githubUrl) ||
      /\/\.{1,2}$/.test(githubUrl))
  )
    throw Error("GitHub-URL prüfen");
  const r: Run = {
    githubUrl: demo ? "Atelier / Lichtwerk" : githubUrl,
    demo,
    autopilot,
    projectId,
    traceId: uuid(),
    revision: 0,
    queue: [0, 1, 2, 3, 4, 5, 50],
    events: [],
    artifacts: [],
    proposals: [],
  };
  log(r, 0, "QUEUED", "Analyse eingereiht");
  return r;
}
export function vote(r: Run, id: string, approve: boolean) {
  const item =
    r.proposals.find((p) => p.id === id) ??
    (r.decision?.id === id ? r.decision : undefined);
  if (r.paused || !item || item.status !== "PENDING" || r.queue.length)
    throw Error("Freigabe nicht mehr offen");
  item.status = approve ? "APPROVED" : "REJECTED";
  const apex = item === r.decision;
  if (apex && approve) r.queue = [...r.decision!.targetFloors];
  if (
    !apex &&
    !r.proposals.some((p) => p.status === "PENDING") &&
    r.proposals.some((p) => p.status === "APPROVED")
  )
    r.queue = [50];
  log(
    r,
    apex ? 50 : 5,
    approve && (apex || r.queue.length) ? "SUCCESS" : "BLOCKED",
    ("title" in item ? item.title : "Delegation") +
      (approve ? " freigegeben" : " abgelehnt"),
  );
}
export const score = (p: SwarmProposal) =>
  (p.expectedRoiScore * p.confidence) / Math.max(10, p.effortScore);
export function apex50(r: Run): ApexDecision {
  const p = r.proposals
    .filter((p) => p.status === "APPROVED")
    .sort((a, b) => score(b) - score(a))[0];
  if (!p) throw Error("Kein freigegebener Vorschlag");
  return {
    id: uuid(),
    proposalId: p.id,
    decisionType: "DELEGATE_PIPELINE",
    targetFloors:
      p.kind === "NEW_PRODUCT" ? [23, 31, 38, 49, 46] : [31, 38, 49, 46],
    rationale:
      p.title +
      " · Priorität " +
      score(p).toFixed(2) +
      " nach Nutzen × Konfidenz / Aufwand. " +
      p.summary,
    snapshot: r.artifacts
      .filter((a) => a.sourceFloorId < 50)
      .map((a) => a.checksumSha256),
    requiresApproval: !r.autopilot,
    status: r.autopilot ? "APPROVED" : "PENDING",
  };
}
export type Output = {
  message: string;
  blocked?: boolean;
  [key: string]: unknown;
};
export async function step(
  r: Run,
  worker?: (r: Run, i: FloorId) => Promise<Output>,
) {
  const i = r.queue.shift();
  if (i === undefined) return;
  const handler = handlers.get(i);
  let out: Output;
  const name = r.githubUrl.split("/").pop()!.trim();
  const plan = r.decision?.rationale;
  try {
    if (handler && !r.demo && i!==5 && i!==46) { out = await handler(r); } else if (signals[i] && !r.demo) { out=audit(i,r.artifacts.find(a=>a.sourceFloorId===0)?.content); } else if (!executableFloors.has(i)) {
      r.queue = [];
      out = { blocked: true, message: "Etage nicht implementiert; kein Worker ausgeführt." };
    } else if (r.demo && (i === 9 || i === 10)) {
      out = { blocked: true, message: "Test- und Reparatur-Worker sind in der Offline-Demo nicht verfügbar." };
    } else if (i === 50) {
      r.decision = apex50(r);
      out = {
        message: r.decision.rationale,
        blocked: !r.autopilot,
        ...r.decision,
      };
      if (r.autopilot) r.queue = [...r.decision.targetFloors];
    } else if (i === 5) {
      const repo = r.artifacts[0].content;
      const markers = (repo.markers as string[] | undefined) ?? [];
      const patch = r.artifacts.findLast((a) =>
        [3, 9, 10].includes(a.sourceFloorId),
      )?.content;
      const options = !r.demo
        ? [
            [
              !repo.tests
                ? "Ersten Regressionstest einführen"
                : !repo.ci
                  ? "Build-Prüfung automatisieren"
                  : "Pilotablauf absichern",
              (markers.length ? "Prüfe zuerst " + markers[0] + ". " : "") +
                "Teste die wichtigste Nutzeraktion vor einem bezahlten Pilot. " +
                String(patch?.message ?? ""),
            ],
            [
              name + " · Pilotservice",
              "Teste eine betreute Einrichtung mit fünf Teams. Miss Aktivierungen und bezahlte Zusagen getrennt.",
            ],
          ]
        : [
            [
              "Kaufweg verkürzen",
              "Zeige Preis und Lieferzeit vor der Anfrage. Miss abgeschlossene Anfragen je Produktansicht.",
            ],
            [
              name + " Studio",
              "Teste ein betreutes Einrichtungspaket für kleine Teams mit fünf Pilotkunden.",
            ],
          ];
      r.proposals = options.map(([title, summary], j) => ({
        id: uuid(),
        title,
        summary,
        kind: j ? "NEW_PRODUCT" : "TARGETED_PATCH",
        confidence: j ? 0.4 : 0.65,
        effortScore: j ? 65 : 25,
        expectedRoiScore: j ? 85 : 55,
        status: r.autopilot ? "APPROVED" : "PENDING",
      }));
      if (!r.autopilot) r.queue = [];
      out = {
        message: "Zwei Hypothesen mit geschätzten Prioritätswerten",
        blocked: !r.autopilot,
        options,
      };
    } else if (i === 46)
      out = {
        blocked: true,
        message:
          "Release gesperrt. E2E-, Sicherheits- und Rollback-Nachweise fehlen.",
      };
    else if (i === 49)
      out = { message: "Strategie als ungeprüfte Hypothese archiviert", plan };
    else if (i === 31)
      out = {
        message:
          "Preistest für " +
          name +
          ": " +
          (r.queue.includes(23) || r.decision?.targetFloors.includes(23)
            ? "Einrichtung für einmalig 99 €"
            : "Kostenlose Erstberatung mit Festpreisangebot") +
          ". Zahlungsbereitschaft vor Rollout prüfen.",
      };
    else if (i === 38)
      out = {
        message:
          "Vergleiche „Angebot anfordern“ mit „Preis erfahren“. Miss qualifizierte Anfragen pro Besuch über 14 Tage.",
        angebot: r.artifacts.find((a) => a.sourceFloorId === 31)?.content
          .message,
      };
    else if (i === 23)
      out = {
        message:
          name +
          " Studio – starte mit persönlicher Einrichtung. Pilotplatz anfragen.",
      };
    else if (!r.demo && worker) out = await worker(r, i);
    else if (r.demo)
      out = {
        message: [
          "Beispieldaten · Shop für handgefertigte Leuchten",
          "Zielgruppe: Menschen auf der Suche nach Einzelstücken",
          "Auf der Produktseite fehlt die Lieferzeit.",
          "Änderungsskizze: Lieferzeit neben dem Preis anzeigen. Kein Code ausgeführt.",
          "Handgefertigte Leuchten – entdecke dein Einzelstück.",
        ][i],
      };
    else throw Error("Worker fehlt");
    if(!r.demo && handler && (i===5 || i===46)) out={...await handler(r),...out};
    if (!r.demo && !r.operation && (i === 3 || i === 9 || i === 10)) advance(r, i, out);
    const content = JSON.stringify(out);
    const checksumSha256 = Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(content),
        ),
      ),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    r.artifacts.push({
      projectId: r.projectId,
      id: uuid(),
      version: 1,
      sourceFloorId: i,
      artifactType:
        [
          "repo_map",
          "market_brief",
          "audit_report",
          "patch_diff",
          "growth_pack",
          "swarm",
        ][i] ?? floors[i].code,
      createdAt: new Date().toISOString(),
      content: out,
      checksumSha256,
    });
    log(r, i, out.blocked ? "BLOCKED" : "SUCCESS", out.message);
  } catch (e) {
    r.queue = [];
    log(r, i, "FAILED", e instanceof Error ? e.message : "Worker-Fehler");
  }
}
