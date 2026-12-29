import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  MeshCapability,
  MeshExecution,
  MeshPlan,
  MeshRoute,
  RepoEvidence,
  SprintFinding,
} from "../../../packages/shared-types/src/sprints.ts";
import { evidence, finding, matches, report, sha256 } from "./sprintCommon.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

const MAX_BRIEF = 1200;

/**
 * The catalog is built from configuration only. A provider counts as available
 * when its endpoint is configured; that is not a claim that it answers.
 */
export function catalog(env: NodeJS.ProcessEnv = process.env): MeshCapability[] {
  const local = !!env.OLLAMA_MODEL;
  const openrouter = !!env.OPENROUTER_API_KEY && env.ALLOW_FREE_CLOUD === "1";
  const groq =
    !!env.GROQ_API_KEY &&
    env.GROQ_FREE_CONFIRMED === "1" &&
    env.ALLOW_FREE_CLOUD === "1";
  const mesh = !!env.FREE_ROUTE_HUNTER_BASE_URL && !!env.FREE_ROUTE_HUNTER_API_KEY;
  return [
    {
      provider: "ollama",
      models: local ? [String(env.OLLAMA_MODEL)] : [],
      free: true,
      requiresKey: false,
      available: local,
    },
    {
      provider: "openrouter",
      models: openrouter ? ["openrouter/free"] : [],
      free: true,
      requiresKey: true,
      available: openrouter,
    },
    {
      provider: "groq",
      models: groq ? ["free-tier"] : [],
      free: true,
      requiresKey: true,
      available: groq,
    },
    {
      provider: "free-route-hunter",
      models: mesh ? ["omnimesh"] : [],
      free: true,
      requiresKey: true,
      available: mesh,
    },
  ];
}

/**
 * Route planning is free-only by construction: a paid route is never returned,
 * it is recorded as rejected with the reason. Local models rank first because
 * they need no quota.
 */
export function plan(
  brief: string,
  capabilities: MeshCapability[] = catalog(),
  freeOnly = true,
): MeshPlan {
  const routes: MeshRoute[] = [];
  const rejected: { provider: string; reason: string }[] = [];
  for (const cap of capabilities) {
    if (!cap.available) {
      rejected.push({ provider: cap.provider, reason: "nicht konfiguriert" });
      continue;
    }
    if (freeOnly && !cap.free) {
      rejected.push({ provider: cap.provider, reason: "kostenpflichtig" });
      continue;
    }
    for (const model of cap.models)
      routes.push({ provider: cap.provider, model, free: cap.free, rank: 0 });
  }
  const order = ["ollama", "free-route-hunter", "openrouter", "groq"];
  routes.sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider));
  routes.forEach((route, i) => (route.rank = i + 1));
  return {
    planId: "p-" + sha256(brief + JSON.stringify(routes)).slice(0, 12),
    brief: brief.slice(0, MAX_BRIEF),
    freeOnly,
    routes,
    rejected,
  };
}

/**
 * Execution only reports what a route actually returned. Without a configured
 * route the execution is blocked; it never fabricates a model answer.
 */
export async function execute(
  mesh: MeshPlan,
  call: ((route: MeshRoute) => Promise<string>) | undefined,
): Promise<MeshExecution> {
  const route = mesh.routes[0] ?? null;
  if (!route || !call)
    return {
      planId: mesh.planId,
      route,
      status: "BLOCKED",
      digest: sha256("blocked:" + mesh.planId),
      message: route
        ? "Keine Ausführungsfunktion für diese Route verfügbar"
        : "Keine kostenfreie Route konfiguriert",
    };
  let output: string;
  try {
    output = await call(route);
  } catch (e) {
    return {
      planId: mesh.planId,
      route,
      status: "BLOCKED",
      digest: sha256("failed:" + mesh.planId),
      message:
        "Route " +
        route.provider +
        " hat nicht geantwortet: " +
        (e instanceof Error ? e.message : "unbekannter Fehler"),
    };
  }
  return {
    planId: mesh.planId,
    route,
    status: "COMPLETED",
    digest: sha256(output),
    message: "Antwort von " + route.provider + " · " + output.length + " Zeichen",
  };
}

export async function saveExecution(q: Query, execution: MeshExecution) {
  await q(
    "insert into mesh_executions(id,plan_id,route,status,digest) values($1,$2,$3,$4,$5)",
    crypto.randomUUID(),
    execution.planId,
    execution.route ? execution.route.provider + "/" + execution.route.model : null,
    execution.status,
    execution.digest,
  );
  return execution;
}

// ---- Floors 6, 7, 8, 14, 26 --------------------------------------------------------

const floorFindings = (floorId: number, source: unknown): SprintFinding[] => {
  const map = evidence(source);
  const out: SprintFinding[] = [];
  const push = (kind: SprintFinding["kind"], statement: string, ev: string[] = []) =>
    out.push(finding(floorId as FloorId, kind, statement, ev));
  const routes = plan("floor").routes;
  const routeNote =
    routes.length
      ? routes.map((r) => r.provider + "/" + r.model).join(", ")
      : "keine kostenfreie Route konfiguriert";

  if (floorId === 6) {
    const api = matches(map, /(^|\/)(api|server|routes?)\//i, 6);
    push(api.length ? "EVIDENCE" : "GAP", api.length + " API-Dateien", api);
    push(
      api.length ? "ACTION" : "RISK",
      api.length
        ? "Route ohne Eingabeprüfung ist die häufigste Lücke; jede Route validieren"
        : "Kein API-Pfad erkannt; Backend-Arbeit bleibt unbelegt",
    );
    push("EVIDENCE", "Ausführungsroute: " + routeNote);
  }
  if (floorId === 7) {
    const ui = matches(map, /\.(tsx|jsx|vue|svelte|css)$/i, 6);
    push(ui.length ? "EVIDENCE" : "GAP", ui.length + " UI-Dateien", ui);
    const a11y = matches(map, /aria-|role=|a11y/i, 4);
    push(
      a11y.length ? "EVIDENCE" : "RISK",
      a11y.length ? "Barrierefreiheits-Merkmale im Code" : "Keine Barrierefreiheit belegt",
      a11y,
    );
  }
  if (floorId === 8) {
    const db = matches(map, /migration|\.sql$|schema|drizzle|prisma/i, 6);
    push(db.length ? "EVIDENCE" : "GAP", db.length + " Schema- oder Migrationsdateien", db);
    push(
      db.length ? "ACTION" : "RISK",
      db.length
        ? "Migration vor dem Deploy auf einer frischen Datenbank prüfen"
        : "Kein Schema erkannt; Datenhaltung unbelegt",
    );
  }
  if (floorId === 14) {
    const cache = matches(map, /cache|bench|performance|lazy/i, 5);
    push(cache.length ? "EVIDENCE" : "GAP", cache.length + " Performance-Hinweise", cache);
    push("ACTION", "Messen vor optimieren; eine Zahl mit Messaufbau nennen");
  }
  if (floorId === 26) {
    const i18n = matches(map, /i18n|locales?|l10n|translations?/i, 5);
    push(
      i18n.length ? "EVIDENCE" : "GAP",
      i18n.length ? "Lokalisierungsdateien vorhanden" : "Keine Lokalisierung erkannt",
      i18n,
    );
    const hardcoded = matches(map, /\.(tsx|jsx)$/i, 3);
    push(
      hardcoded.length ? "RISK" : "EVIDENCE",
      hardcoded.length
        ? "UI-Dateien enthalten vermutlich feste Texte; Umstellung nicht geprüft"
        : "Keine UI-Dateien mit festen Texten erkannt",
      hardcoded,
    );
  }
  return out;
};

export const meshFloors = [6, 7, 8, 14, 26] as const;

export function meshFloor(floorId: number, source: unknown) {
  return { ...report(floorFindings(floorId, source)), sprint: 5 };
}
