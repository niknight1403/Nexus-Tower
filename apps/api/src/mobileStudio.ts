import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  BuildJobStatus,
  MobileBuild,
  MobilePreflight,
  SprintFinding,
} from "../../../packages/shared-types/src/sprints.ts";
import { evidence, finding, matches, report, sha256 } from "./sprintCommon.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

export interface ApkManifest {
  packageName: string;
  versionCode: number;
  versionName: string;
}

/** Reads package and version from an AndroidManifest.xml without executing it. */
export function parseManifest(xml: string): ApkManifest {
  const attr = (name: string) => {
    const match = xml.match(new RegExp(name + '\\s*=\\s*"([^"]{1,120})"'));
    return match?.[1] ?? "";
  };
  const packageName = attr("package");
  if (!/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/.test(packageName))
    throw Error("PAKETNAME_UNGUELTIG");
  const versionCode = Number(attr("android:versionCode"));
  if (!Number.isSafeInteger(versionCode) || versionCode < 1)
    throw Error("VERSIONSCODE_UNGUELTIG");
  const versionName = attr("android:versionName");
  if (!/^[\w.\-+]{1,40}$/.test(versionName)) throw Error("VERSIONSNAME_UNGUELTIG");
  return { packageName, versionCode, versionName };
}

/**
 * A signing keystore must live outside the repository and outside every path a
 * build can write to. A keystore inside the checkout is a blocker, not a warning.
 */
export function preflight(input: {
  manifest: ApkManifest;
  repoRoot: string;
  keystore?: string;
  jdk?: string;
  androidSdk?: string;
}): MobilePreflight {
  const blockers: string[] = [];
  const keystoreExternal = (() => {
    if (!input.keystore) {
      blockers.push("Kein Keystore konfiguriert (KEYSTORE)");
      return false;
    }
    if (!isAbsolute(input.keystore)) {
      blockers.push("Keystore-Pfad ist nicht absolut");
      return false;
    }
    const rel = relative(resolve(input.repoRoot), resolve(input.keystore));
    if (!rel.startsWith("..") && !isAbsolute(rel)) {
      blockers.push("Keystore liegt im Repository");
      return false;
    }
    return true;
  })();
  const jdk = input.jdk ?? null;
  if (!jdk) blockers.push("Kein JDK erkannt (JDK 17 oder 21)");
  const androidSdk = input.androidSdk ?? null;
  if (!androidSdk) blockers.push("Kein Android SDK erkannt (SDK 35)");
  return {
    ...input.manifest,
    keystoreExternal,
    jdk,
    androidSdk,
    ready: blockers.length === 0,
    blockers,
  };
}

export function createBuild(input: {
  projectId: string;
  preflight: MobilePreflight;
  apkSha256: string;
  status?: BuildJobStatus;
  deviceSessions?: number;
}): MobileBuild {
  return {
    id: crypto.randomUUID(),
    projectId: input.projectId,
    packageName: input.preflight.packageName,
    versionCode: input.preflight.versionCode,
    versionName: input.preflight.versionName,
    apkSha256: /^[a-f0-9]{64}$/.test(input.apkSha256)
      ? input.apkSha256
      : sha256(input.apkSha256),
    preflight: input.preflight,
    status: input.status ?? (input.preflight.ready ? "QUEUED" : "BLOCKED"),
    deviceSessions: input.deviceSessions ?? 0,
    createdAt: new Date().toISOString(),
  };
}

export async function readApkManifest(path: string) {
  const xml = await readFile(path, "utf8");
  if (xml.length > 200000) throw Error("MANIFEST_ZU_GROSS");
  return parseManifest(xml);
}

export async function saveBuild(q: Query, build: MobileBuild) {
  await q(
    "insert into mobile_builds(id,project_id,package,version_code,status,state) values($1,$2,$3,$4,$5,$6) on conflict(id) do update set status=excluded.status,state=excluded.state",
    build.id,
    build.projectId,
    build.packageName,
    build.versionCode,
    build.status,
    JSON.stringify(build),
  );
  return build;
}

export async function latestBuild(q: Query, projectId: string) {
  const rows = await q(
    "select state from mobile_builds where project_id=$1 order by created_at desc limit 1",
    projectId,
  );
  return (rows[0]?.state ?? null) as MobileBuild | null;
}

/** A device session is only counted after a real connection was observed. */
export function recordDeviceSession(build: MobileBuild, observed: boolean) {
  if (observed) build.deviceSessions++;
  return build;
}

// ---- Floor 15 (APK & PWA builds) ---------------------------------------------------

export function mobileStudioFloor(_floorId: number, source: unknown) {
  const map = evidence(source);
  const out: SprintFinding[] = [];
  const push = (kind: SprintFinding["kind"], statement: string, ev: string[] = []) =>
    out.push(finding(15 as FloorId, kind, statement, ev));
  const manifest = matches(map, /androidmanifest\.xml$/i, 3);
  push(
    manifest.length ? "EVIDENCE" : "GAP",
    manifest.length ? "Android-Manifest vorhanden" : "Kein Android-Manifest erkannt",
    manifest,
  );
  const buildScript = matches(map, /(gradle|build\.sh|build\.mjs|webmanifest|manifest\.json)$/i, 5);
  push(
    buildScript.length ? "EVIDENCE" : "GAP",
    buildScript.length ? "Build-Konfiguration vorhanden" : "Kein Build-Schritt erkannt",
    buildScript,
  );
  const keystore = matches(map, /\.(jks|keystore)$/i, 3);
  push(
    keystore.length ? "RISK" : "EVIDENCE",
    keystore.length
      ? "Keystore-Datei im Repository; sofort entfernen und widerrufen"
      : "Kein Keystore im Repository",
    keystore,
  );
  push("ACTION", "Signatur außerhalb des Repositories aufbewahren und Fingerprint dokumentieren");
  return { ...report(out), sprint: 9 };
}
