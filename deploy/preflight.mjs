import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const errors = [];
const warnings = [];
const env = process.env;

function checkCmd(cmd, args, label) {
  const res = spawnSync(cmd, args, { encoding: "utf8" });
  if (res.status !== 0) {
    warnings.push(`${label} nicht verfügbar (${cmd}).`);
    return "";
  }
  return (res.stdout || res.stderr || "").trim().split("\n")[0];
}

// 1. Node version
const major = Number(process.versions.node.split(".")[0]);
if (!Number.isInteger(major) || major < 24) {
  errors.push(`Node >= 24 erforderlich, gefunden: ${process.versions.node}`);
}

// 2. Build artifacts
for (const file of ["dist/index.html", "dist/NexusTower.html"]) {
  if (!existsSync(file)) errors.push(`Build-Artefakt fehlt: ${file} (erst 'npm run build' ausführen)`);
}

// 3. Runtime helpers
const gitVer = checkCmd("git", ["--version"], "Git");
const pyVer = checkCmd("python3", ["--version"], "Python 3");

// 4. Network & origin validation
const port = Number(env.PORT || 4330);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  errors.push("PORT muss zwischen 1 und 65535 liegen.");
}
const host = (env.NEXUS_HOST ?? "127.0.0.1").trim();
if (!["127.0.0.1", "::1", "0.0.0.0"].includes(host)) {
  errors.push("NEXUS_HOST darf nur 127.0.0.1, ::1 oder 0.0.0.0 sein.");
}
if (env.NEXUS_PUBLIC_ORIGIN) {
  try {
    const parsed = new URL(env.NEXUS_PUBLIC_ORIGIN.trim());
    if (parsed.protocol !== "https:" || parsed.origin !== env.NEXUS_PUBLIC_ORIGIN.trim()) {
      errors.push("NEXUS_PUBLIC_ORIGIN muss eine reine HTTPS-Origin ohne Pfad/Slash sein.");
    }
  } catch {
    errors.push("NEXUS_PUBLIC_ORIGIN ist keine gültige URL.");
  }
} else if (env.RENDER_EXTERNAL_URL) {
  try {
    const parsed = new URL(env.RENDER_EXTERNAL_URL.trim());
    if (parsed.protocol !== "https:" || parsed.origin !== env.RENDER_EXTERNAL_URL.trim()) {
      errors.push("RENDER_EXTERNAL_URL muss eine reine HTTPS-Origin ohne Pfad/Slash sein.");
    }
  } catch {
    errors.push("RENDER_EXTERNAL_URL ist keine gültige URL.");
  }
}

// 5. Mode-specific configuration (never prints secret values)
const tenantMode = env.NEXUS_TENANT_MODE === "1";
if (tenantMode) {
  const required = [
    "DATABASE_URL",
    "NEXUS_TENANT_ID",
    "NEXUS_SESSION_SECRET",
    "OIDC_ISSUER",
    "OIDC_CLIENT_ID",
    "OIDC_CLIENT_SECRET",
    "OIDC_REDIRECT_URI",
    "OIDC_JWKS",
  ];
  for (const key of required) {
    if (!env[key] || !String(env[key]).trim()) {
      errors.push(`Mandantenmodus: Pflichtvariable fehlt: ${key}`);
    }
  }
  if (env.DATABASE_URL && !/^postgres(ql)?:\/\//.test(env.DATABASE_URL.trim())) {
    errors.push("DATABASE_URL muss mit postgres:// oder postgresql:// beginnen.");
  }
  if (
    env.NEXUS_TENANT_ID &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env.NEXUS_TENANT_ID.trim())
  ) {
    errors.push("NEXUS_TENANT_ID muss eine gültige UUID sein.");
  }
  if (env.NEXUS_SESSION_SECRET && env.NEXUS_SESSION_SECRET.length < 32) {
    errors.push("NEXUS_SESSION_SECRET muss mindestens 32 Zeichen lang sein.");
  }
  if (env.OIDC_JWKS) {
    try {
      const parsed = JSON.parse(env.OIDC_JWKS);
      if (!Array.isArray(parsed) || parsed.length < 1) {
        errors.push("OIDC_JWKS muss ein nicht-leeres JSON-Array von JWK-Objekten sein.");
      }
    } catch {
      errors.push("OIDC_JWKS ist kein gültiges JSON.");
    }
  }
  if (env.NEXUS_OIDC_ALLOW_INSECURE_LOCAL === "1") {
    warnings.push("NEXUS_OIDC_ALLOW_INSECURE_LOCAL=1 ist aktiv (nur für lokale Tests zulässig).");
  }
} else {
  if (env.NEXUS_REQUIRE_LOGIN !== "1") {
    warnings.push("NEXUS_REQUIRE_LOGIN ist nicht auf 1 gesetzt (offener lokaler Einzelnutzer-Modus).");
  }
  if (env.NEXUS_REQUIRE_LOGIN === "1" && (!env.NEXUS_SESSION_SECRET || env.NEXUS_SESSION_SECRET.length < 32)) {
    warnings.push("NEXUS_SESSION_SECRET nicht gesetzt oder kurz (< 32 Zeichen): Sitzungen enden beim Neustart.");
  }
}

if (env.ALLOW_FREE_CLOUD === "1") {
  warnings.push("ALLOW_FREE_CLOUD=1 ist aktiv (externe Cloud-Anfragen erlaubt).");
}
if (host === "0.0.0.0" && env.NEXUS_REQUIRE_LOGIN !== "1" && !tenantMode) {
  warnings.push("NEXUS_HOST=0.0.0.0 ohne Login-Pflicht: nur hinter lokaler Port-Bindung oder Proxy betreiben.");
}

console.log(`NexusTower Deploy-Check · Modus: ${tenantMode ? "tenant" : "single-user"} · Node: ${process.versions.node}`);
if (gitVer) console.log(`  OK: ${gitVer}`);
if (pyVer) console.log(`  OK: ${pyVer}`);
for (const w of warnings) console.log(`  HINWEIS: ${w}`);
for (const e of errors) console.error(`  FEHLER: ${e}`);

if (errors.length > 0) process.exit(1);
console.log("  OK: Vorabprüfung bestanden.");
