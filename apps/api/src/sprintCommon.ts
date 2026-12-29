import { createHash, timingSafeEqual } from "node:crypto";
import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  RepoEvidence,
  SprintFinding,
  SprintFindingKind,
} from "../../../packages/shared-types/src/sprints.ts";

export const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** Constant-time comparison for digests and signatures of equal length. */
export function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const strings = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((x): x is string => typeof x === "string")
    : [];

/**
 * The scanner output is untrusted repository data. Every field is validated
 * before a sprint module reasons about it, and missing fields become empty.
 */
export function evidence(source: unknown): RepoEvidence {
  const s = (source ?? {}) as Record<string, unknown>;
  return {
    files: strings(s.files),
    dependencies: strings(s.dependencies),
    envKeys: strings(s.envKeys),
    markers: strings(s.markers),
    tests: s.tests === true,
    ci: s.ci === true,
    invalidManifests:
      typeof s.invalidManifests === "number" &&
      Number.isSafeInteger(s.invalidManifests) &&
      s.invalidManifests >= 0
        ? s.invalidManifests
        : 0,
    sha: typeof s.sha === "string" ? s.sha : "",
    contentChecks:
      s.contentChecks && typeof s.contentChecks === "object"
        ? (s.contentChecks as Record<string, unknown>)
        : undefined,
  };
}

/** Files matching a pattern, capped so a huge repository cannot flood a report. */
export function matches(map: RepoEvidence, pattern: RegExp, limit = 8) {
  return map.files.filter((file) => pattern.test(file)).slice(0, limit);
}

export function hasDependency(map: RepoEvidence, name: string) {
  return map.dependencies.some((d) => d === name || d.startsWith(name + "/"));
}

export function finding(
  floorId: FloorId,
  kind: SprintFindingKind,
  statement: string,
  evidence: string[],
): SprintFinding {
  return { floorId, kind, statement, evidence: evidence.slice(0, 8) };
}

/** A floor report never claims success without at least one observation. */
export function report(findings: SprintFinding[]) {
  const blocked = findings.length === 0 || findings.every((f) => f.kind === "GAP");
  return {
    blocked,
    message: findings.map((f) => f.statement).join(" · ") || "Keine Belege erfasst",
    findings,
    checked: findings.length,
  };
}

export function fingerprint(secret: string) {
  if (typeof secret !== "string" || secret.length < 16)
    throw Error("INTEGRATION_SECRET_TOO_SHORT");
  return sha256("nexus-integration:" + secret);
}

/** Hex digest of the exact bytes a caller signed; never re-serialised. */
export function bodyDigest(raw: string) {
  return sha256(raw);
}
