import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  BuildJob,
  MobileBuild,
  ReleaseCheck,
  ReleaseCheckKind,
  ReleaseGate,
  ReleaseRecord,
  SprintFinding,
} from "../../../packages/shared-types/src/sprints.ts";
import { evidence, finding, matches, report, sha256 } from "./sprintCommon.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

const MAX_VERSION = 40;

export function parseVersion(value: unknown) {
  const version = typeof value === "string" ? value.trim() : "";
  if (!/^[\w.\-+]{1,40}$/.test(version) || version.length > MAX_VERSION)
    throw Error("VERSION_UNGUELTIG");
  return version;
}

/**
 * The release gate aggregates evidence produced elsewhere. A check that was not
 * observed is UNKNOWN, and UNKNOWN blocks exactly like FAIL: silence is never a
 * pass. Approval additionally requires a named actor.
 */
export function evaluate(input: {
  projectId: string;
  version: unknown;
  commit: string;
  source: unknown;
  build?: BuildJob;
  testsPassed?: unknown;
  mobile?: MobileBuild;
  approvedBy?: unknown;
}): ReleaseRecord {
  const map = evidence(input.source);
  const checks: ReleaseCheck[] = [];
  const add = (kind: ReleaseCheckKind, status: ReleaseCheck["status"], evidence: string) =>
    checks.push({ kind, status, evidence });

  add(
    "BUILD",
    input.build ? (input.build.status === "PASSED" ? "PASS" : "FAIL") : "UNKNOWN",
    input.build
      ? input.build.steps.map((s) => s.step + "=" + (s.passed ? "PASS" : "FAIL")).join(", ")
      : "Kein Baujob im aktuellen Projekt",
  );
  add(
    "TESTS",
    input.testsPassed === true ? "PASS" : input.testsPassed === false ? "FAIL" : "UNKNOWN",
    input.testsPassed === true
      ? "Testlauf mit Exit-Code 0 beobachtet"
      : "Kein Testlauf beobachtet",
  );
  const keystore = matches(map, /\.(jks|keystore)$/i, 3);
  const security = matches(map, /security|codeql|sast|semgrep/i, 4);
  add(
    "SECURITY",
    keystore.length ? "FAIL" : security.length ? "PASS" : "UNKNOWN",
    keystore.length
      ? "Signaturschlüssel im Repository: " + keystore.join(", ")
      : security.length
        ? "Statische Prüfung vorhanden: " + security.join(", ")
        : "Keine statische Sicherheitsprüfung erkannt",
  );
  add(
    "MOBILE",
    input.mobile ? (input.mobile.preflight.ready ? "PASS" : "FAIL") : "UNKNOWN",
    input.mobile
      ? input.mobile.packageName +
        " " +
        input.mobile.versionName +
        " (" +
        input.mobile.versionCode +
        "), APK " +
        input.mobile.apkSha256.slice(0, 12)
      : "Kein Mobilstudio-Nachweis",
  );
  const privacy = matches(map, /privacy|consent|datenschutz|impressum/i, 4);
  add(
    "PRIVACY",
    privacy.length ? "PASS" : "UNKNOWN",
    privacy.length ? "Rechtstexte vorhanden: " + privacy.join(", ") : "Keine Rechtstexte erkannt",
  );
  const rollback = matches(map, /rollback|restore|backup|revert/i, 4);
  add(
    "ROLLBACK",
    rollback.length ? "PASS" : "UNKNOWN",
    rollback.length ? "Rückweg dokumentiert: " + rollback.join(", ") : "Kein Rückweg dokumentiert",
  );
  const commerce = matches(map, /stripe|digistore|checkout|preis|pricing/i, 4);
  add(
    "COMMERCE",
    commerce.length ? "PASS" : "UNKNOWN",
    commerce.length ? "Zahlweg im Code: " + commerce.join(", ") : "Kein Zahlweg erkannt",
  );

  const blocking = checks.filter((c) => c.status !== "PASS");
  const actor =
    typeof input.approvedBy === "string" && input.approvedBy.trim()
      ? input.approvedBy.trim().slice(0, 120)
      : undefined;
  const gate: ReleaseGate = blocking.length
    ? "LOCKED"
    : actor
      ? "APPROVED"
      : "OPEN";
  return {
    id: crypto.randomUUID(),
    projectId: input.projectId,
    version: parseVersion(input.version),
    commit: input.commit,
    checks,
    gate,
    manifestSha256: sha256(
      JSON.stringify({
        version: String(input.version),
        commit: input.commit,
        checks,
        artifacts: (input.build?.artifacts ?? []).map((a) => a.name + ":" + a.sha256),
      }),
    ),
    provenance:
      "NexusTower Release Engine · Commit " +
      (input.commit ? input.commit.slice(0, 12) : "unbekannt") +
      " · " +
      checks.length +
      " Prüfungen",
    ...(actor && gate === "APPROVED" ? { approvedBy: actor } : {}),
    createdAt: new Date().toISOString(),
  };
}

export function approve(record: ReleaseRecord, actor: unknown) {
  if (record.gate === "LOCKED")
    throw Error("FREIGABE_GESPERRT: " + record.checks.filter((c) => c.status !== "PASS").map((c) => c.kind).join(","));
  const name = typeof actor === "string" ? actor.trim().slice(0, 120) : "";
  if (!name) throw Error("FREIGEBER_FEHLT");
  record.gate = "APPROVED";
  record.approvedBy = name;
  return record;
}

export async function saveRelease(q: Query, record: ReleaseRecord) {
  await q(
    "insert into releases(id,project_id,version,commit,gate,state) values($1,$2,$3,$4,$5,$6) on conflict(id) do update set gate=excluded.gate,state=excluded.state",
    record.id,
    record.projectId,
    record.version,
    record.commit,
    record.gate,
    JSON.stringify(record),
  );
  return record;
}

export async function latestRelease(q: Query, projectId: string) {
  const rows = await q(
    "select state from releases where project_id=$1 order by created_at desc limit 1",
    projectId,
  );
  return (rows[0]?.state ?? null) as ReleaseRecord | null;
}

// ---- Floors 12, 32-37, 44, 45, 46, 47 ----------------------------------------------

interface FloorRule {
  floorId: number;
  pattern: RegExp;
  present: string;
  missing: string;
  action: string;
}

const RULES: FloorRule[] = [
  {
    floorId: 12,
    pattern: /privacy|consent|datenschutz|impressum|terms/i,
    present: "Rechtstexte im Repository",
    missing: "Keine Rechtstexte erkannt",
    action: "Widerruf und Löschweg genauso belegen wie die Einwilligung",
  },
  {
    floorId: 32,
    pattern: /stripe|digistore|checkout|billing/i,
    present: "Zahlweg im Code",
    missing: "Kein Zahlweg erkannt",
    action: "Webhook-Signatur prüfen, bevor eine Buchung als bezahlt gilt",
  },
  {
    floorId: 33,
    pattern: /hubspot|crm|lead|kontakt/i,
    present: "Kontakt- oder CRM-Pfad",
    missing: "Kein CRM-Pfad erkannt",
    action: "Erstkontakt nur mit Einwilligung; Telefon vor Kaltmail",
  },
  {
    floorId: 34,
    pattern: /email|mailer|resend|nodemailer/i,
    present: "Mailversand im Code",
    missing: "Kein Mailversand erkannt",
    action: "Zustellung belegen, nicht den Aufruf: Versand-ID prüfen",
  },
  {
    floorId: 35,
    pattern: /affiliate|partner|referral/i,
    present: "Partner- oder Empfehlungskennung",
    missing: "Keine Partnerkennung erkannt",
    action: "Provisionen schriftlich und widerrufbar regeln",
  },
  {
    floorId: 36,
    pattern: /upsell|cross.?sell|upgrade/i,
    present: "Zusatzangebot im Code",
    missing: "Kein Zusatzangebot erkannt",
    action: "Zusatzverkauf erst nach belegtem Erstkauf",
  },
  {
    floorId: 37,
    pattern: /churn|retention|kündig/i,
    present: "Bindungskennzahl im Code",
    missing: "Keine Bindungs- oder Abwanderungskennzahl",
    action: "Kündigungsweg messen, nicht nur Verlängerung",
  },
  {
    floorId: 44,
    pattern: /influencer|presskit|presse|kampagne/i,
    present: "Presse- oder Kampagnenmaterial",
    missing: "Kein Kampagnenmaterial erkannt",
    action: "Aussagen mit Quelle und Datum belegen",
  },
  {
    floorId: 45,
    pattern: /forecast|kpi|metrik|metric/i,
    present: "Kennzahl mit Zielbezug",
    missing: "Keine Kennzahl mit Zielwert erkannt",
    action: "Eine Kennzahl, ein Zeitraum, eine Datenquelle",
  },
  {
    floorId: 47,
    pattern: /risk|risiko|finanz|budget/i,
    present: "Risiko- oder Finanzplanung",
    missing: "Keine Risiko- oder Finanzplanung erkannt",
    action: "Kostenobergrenze hart setzen, nicht schätzen",
  },
];

const floorFindings = (floorId: number, source: unknown): SprintFinding[] => {
  const map = evidence(source);
  const out: SprintFinding[] = [];
  const push = (kind: SprintFinding["kind"], statement: string, ev: string[] = []) =>
    out.push(finding(floorId as FloorId, kind, statement, ev));
  if (floorId === 46) {
    const record = evaluate({
      projectId: "floor",
      version: "0.0.0",
      commit: map.sha,
      source: map,
    });
    const blocking = record.checks.filter((c) => c.status !== "PASS");
    push(
      blocking.length ? "GAP" : "EVIDENCE",
      blocking.length
        ? "Release gesperrt: " + blocking.map((c) => c.kind).join(", ")
        : "Alle Prüfungen belegt; Freigabe braucht einen benannten Freigeber",
      blocking.map((c) => c.kind + "=" + c.status),
    );
    push("ACTION", "Ohne benannten Freigeber bleibt der Stand offen");
    return out;
  }
  const rule = RULES.find((r) => r.floorId === floorId);
  if (rule) {
    const files = matches(map, rule.pattern, 5);
    push(files.length ? "EVIDENCE" : "GAP", files.length ? rule.present : rule.missing, files);
    push("ACTION", rule.action);
  }
  return out;
};

export const releaseFloors = [12, 32, 33, 34, 35, 36, 37, 44, 45, 46, 47] as const;

export function releaseFloor(floorId: number, source: unknown) {
  return { ...report(floorFindings(floorId, source)), sprint: 10 };
}
