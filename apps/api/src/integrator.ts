import { createHmac } from "node:crypto";
import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  Integration,
  IntegrationEvent,
  IntegrationKind,
  IntegrationStatus,
  SprintFinding,
} from "../../../packages/shared-types/src/sprints.ts";
import {
  bodyDigest,
  evidence,
  finding,
  fingerprint,
  matches,
  report,
  safeEqual,
  sha256,
} from "./sprintCommon.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

const KINDS: IntegrationKind[] = [
  "github",
  "webhook",
  "stripe",
  "digistore24",
  "mail",
  "generic",
];
const STATUS: IntegrationStatus[] = ["ACTIVE", "PAUSED", "REVOKED"];

export function parseIntegration(body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const kind = KINDS.includes(b.kind as IntegrationKind)
    ? (b.kind as IntegrationKind)
    : null;
  if (!kind) throw Error("INTEGRATION_KIND_UNBEKANNT");
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!/^[\w .:-]{1,60}$/.test(name)) throw Error("INTEGRATION_NAME_UNGUELTIG");
  let endpoint = "";
  if (b.endpoint !== undefined && b.endpoint !== "") {
    if (typeof b.endpoint !== "string") throw Error("INTEGRATION_ENDPOINT_UNGUELTIG");
    let url: URL;
    try {
      url = new URL(b.endpoint);
    } catch {
      throw Error("INTEGRATION_ENDPOINT_UNGUELTIG");
    }
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password)
      throw Error("INTEGRATION_ENDPOINT_UNGUELTIG");
    if (url.protocol === "http:" && !/^(127\.0\.0\.1|localhost)$/.test(url.hostname))
      throw Error("INTEGRATION_ENDPOINT_UNGUELTIG");
    endpoint = url.toString();
  }
  const scopes = Array.isArray(b.scopes)
    ? b.scopes
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim())
        .filter((s) => /^[\w.:-]{1,60}$/.test(s))
        .slice(0, 20)
    : [];
  // The secret is only ever stored as a keyed digest.
  const secretSha256 = fingerprint(String(b.secret ?? ""));
  return { kind, name, endpoint, scopes, secretSha256 };
}

export function createIntegration(
  projectId: string,
  body: unknown,
): Integration {
  const parsed = parseIntegration(body);
  return {
    id: crypto.randomUUID(),
    projectId,
    ...parsed,
    status: "ACTIVE",
    createdAt: new Date().toISOString(),
  };
}

/**
 * The only persisted form of a webhook secret is this derived signing key
 * (sha256 over a fixed label and the secret). The owner keeps the raw secret;
 * the derived key is what the registration response hands to the caller and
 * what verification uses. A leaked row therefore exposes one integration's
 * signing key, never the raw secret, and revocation stays per integration.
 */
export function sign(key: string, rawBody: string) {
  return "sha256=" + createHmac("sha256", key).update(rawBody).digest("hex");
}

export function verify(key: string, rawBody: string, header: unknown) {
  if (typeof header !== "string" || header.length > 200) return false;
  const given = header.trim();
  if (!/^sha256=[a-f0-9]{64}$/.test(given)) return false;
  return safeEqual(sign(key, rawBody), given);
}

export function ingestEvent(
  integration: Integration,
  rawBody: string,
  header: unknown,
  seen: string[] = [],
): IntegrationEvent {
  if (typeof rawBody !== "string" || rawBody.length > 262144)
    return {
      id: crypto.randomUUID(),
      integrationId: integration.id,
      digest: "",
      signatureValid: false,
      status: "REJECTED",
      receivedAt: new Date().toISOString(),
    };
  const digest = bodyDigest(rawBody);
  const signatureValid =
    integration.status === "ACTIVE" &&
    verify(integration.secretSha256, rawBody, header);
  return {
    id: crypto.randomUUID(),
    integrationId: integration.id,
    digest,
    signatureValid,
    status: !signatureValid
      ? "REJECTED"
      : seen.includes(digest)
        ? "DUPLICATE"
        : "ACCEPTED",
    receivedAt: new Date().toISOString(),
  };
}

export async function saveIntegration(q: Query, integration: Integration) {
  await q(
    "insert into integrations(id,project_id,kind,name,endpoint,secret_sha256,scopes,status,last_event_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(id) do update set name=excluded.name,endpoint=excluded.endpoint,scopes=excluded.scopes,status=excluded.status,last_event_at=excluded.last_event_at",
    integration.id,
    integration.projectId,
    integration.kind,
    integration.name,
    integration.endpoint,
    integration.secretSha256,
    JSON.stringify(integration.scopes),
    integration.status,
    integration.lastEventAt ?? null,
  );
  return integration;
}

export async function listIntegrations(q: Query, projectId: string) {
  const rows = await q(
    "select id,project_id,kind,name,endpoint,secret_sha256,scopes,status,created_at,last_event_at from integrations where project_id=$1 order by created_at desc",
    projectId,
  );
  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    kind: r.kind,
    name: r.name,
    endpoint: r.endpoint,
    secretSha256: r.secret_sha256,
    scopes: Array.isArray(r.scopes) ? r.scopes : [],
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    lastEventAt: r.last_event_at ? new Date(r.last_event_at).toISOString() : undefined,
  })) as Integration[];
}

export async function setStatus(q: Query, id: string, status: unknown) {
  if (!STATUS.includes(status as IntegrationStatus)) throw Error("STATUS_UNGUELTIG");
  const rows = await q(
    "update integrations set status=$2 where id=$1 returning id",
    id,
    status,
  );
  if (!rows.length) throw Error("INTEGRATION_UNBEKANNT");
  return status as IntegrationStatus;
}

export async function saveEvent(q: Query, event: IntegrationEvent) {
  await q(
    "insert into integration_events(id,integration_id,digest,signature_valid,status,received_at) values($1,$2,$3,$4,$5,$6) on conflict(integration_id,digest) do update set status=excluded.status",
    event.id,
    event.integrationId,
    event.digest,
    event.signatureValid,
    event.status,
    event.receivedAt,
  );
  if (event.status === "ACCEPTED")
    await q(
      "update integrations set last_event_at=$2 where id=$1",
      event.integrationId,
      event.receivedAt,
    );
  return event;
}

export async function seenDigests(q: Query, integrationId: string) {
  const rows = await q(
    "select digest from integration_events where integration_id=$1",
    integrationId,
  );
  return rows.map((r) => String(r.digest));
}

// ---- Floors 16, 18, 19, 20, 21, 22, 30, 42 ----------------------------------------

const floorFindings = (floorId: number, source: unknown): SprintFinding[] => {
  const map = evidence(source);
  const out: SprintFinding[] = [];
  const push = (kind: SprintFinding["kind"], statement: string, ev: string[] = []) =>
    out.push(finding(floorId as FloorId, kind, statement, ev));
  const look = (re: RegExp, limit = 5) => matches(map, re, limit);
  const orGap = (
    files: string[],
    present: string,
    missing: string,
  ) => push(files.length ? "EVIDENCE" : "GAP", files.length ? present : missing, files);

  if (floorId === 16) {
    const cloud = look(/render\.ya?ml|vercel\.json|railway|fly\.toml|netlify\.toml/i);
    orGap(cloud, "Cloud-Konfiguration vorhanden", "Keine Cloud-Konfiguration erkannt");
    push("ACTION", "Kostenlosen Tarif und Kontingent im Vertrag der Plattform prüfen");
  }
  if (floorId === 18) {
    const proxy = look(/nginx|caddy|traefik|apache/i);
    orGap(proxy, "Proxy-Konfiguration vorhanden", "Kein Proxy oder TLS-Terminator erkannt");
    push("RISK", "TLS-Erneuerung und HSTS sind ohne Konfiguration nicht belegt");
  }
  if (floorId === 19) {
    const logs = look(/telemetry|logger|metrics|opentelemetry|sentry/i);
    orGap(logs, "Logging- oder Metrikcode vorhanden", "Keine Telemetrie erkannt");
    push("ACTION", "Nur strukturierte Felder protokollieren, keine Freitexte mit Personendaten");
  }
  if (floorId === 20) {
    const backup = look(/backup|restore|snapshot|checkpoint/i);
    orGap(backup, "Sicherungscode vorhanden", "Keine Sicherung erkannt");
    push("ACTION", "Wiederherstellung einmal echt üben; ein Skript ist kein Nachweis");
  }
  if (floorId === 21) {
    const budget = look(/budget|cost|quota|limit/i);
    orGap(budget, "Kosten- oder Kontingentgrenze im Code", "Keine Kostenkontrolle erkannt");
    push("RISK", "Ohne harte Grenze kann ein Lauf unbegrenzt Kosten erzeugen");
  }
  if (floorId === 22) {
    push(
      map.envKeys.length ? "EVIDENCE" : "GAP",
      map.envKeys.length
        ? map.envKeys.length + " dokumentierte Schlüsselnamen"
        : "Keine Schlüsselnamen dokumentiert",
      map.envKeys.slice(0, 6),
    );
    const vault = look(/vault|secret|kms|keyring/i);
    orGap(vault, "Secret-Speicher referenziert", "Kein Secret-Speicher referenziert");
  }
  if (floorId === 30) {
    const flags = look(/feature.?flag|toggle|unleash|launchdarkly/i);
    orGap(flags, "Feature-Schalter vorhanden", "Keine Feature-Schalter erkannt");
    push("ACTION", "Jeder Schalter braucht Eigentümer und Ablaufdatum");
  }
  if (floorId === 42) {
    const api = look(/openapi|swagger|api\.json|schema\.graphql/i);
    orGap(api, "API-Beschreibung vorhanden", "Keine maschinenlesbare API-Beschreibung");
    push("ACTION", "Erst eine stabile Version veröffentlichen, dann Preise nennen");
  }
  return out;
};

export const integratorFloors = [16, 18, 19, 20, 21, 22, 30, 42] as const;

export function integratorFloor(floorId: number, source: unknown) {
  return { ...report(floorFindings(floorId, source)), sprint: 3 };
}

export const eventDigest = (raw: string) => sha256(raw);
