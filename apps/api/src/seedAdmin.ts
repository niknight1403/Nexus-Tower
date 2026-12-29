/**
 * Provisions the administrator account.
 *
 *   NEXUS_ADMIN_EMAIL=... NEXUS_ADMIN_PASSWORD=... \
 *   [NEXUS_TENANT_MODE=1 DATABASE_URL=... NEXUS_TENANT_ID=...] \
 *   node apps/api/src/seedAdmin.ts
 *
 * The password is read from the environment only, hashed with scrypt and never
 * printed. In tenant mode the account also gets an identity and an owner
 * membership, which requires a privileged connection: the runtime role cannot
 * write identities or memberships by design.
 */
import pg from "pg";
import { createAccount, normaliseEmail } from "./localAuth.ts";

const email = normaliseEmail(process.env.NEXUS_ADMIN_EMAIL);
const password = process.env.NEXUS_ADMIN_PASSWORD;
if (!password) throw Error("NEXUS_ADMIN_PASSWORD fehlt");

const tenantMode = process.env.NEXUS_TENANT_MODE === "1";

if (!tenantMode) {
  const { q, legacyStoreActive } = await import("./store.ts");
  if (!legacyStoreActive) throw Error("Lokaler Speicher nicht verfügbar");
  const account = await createAccount(q, { email, password, role: "owner" });
  console.log("Konto bereit:", account.email, "·", account.role);
  process.exit(0);
}

const url = process.env.DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\//.test(url)) throw Error("DATABASE_URL fehlt");
const tenantId = (process.env.NEXUS_TENANT_ID ?? "").toLowerCase();
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tenantId))
  throw Error("NEXUS_TENANT_ID fehlt");

const client = new pg.Client({ connectionString: url });
await client.connect();
const q = async (sql: string, ...args: unknown[]) =>
  (await client.query(sql, args)).rows;
try {
  await client.query("BEGIN");
  const identity = await q(
    "insert into identities(id,issuer,subject) values($1,'local',$2) on conflict(issuer,subject) do update set subject=excluded.subject returning id",
    crypto.randomUUID(),
    email,
  );
  await q(
    "insert into memberships(tenant_id,identity_id,role) values($1,$2,'owner') on conflict(tenant_id,identity_id) do update set role='owner'",
    tenantId,
    identity[0].id,
  );
  await client.query("COMMIT");
} catch (e) {
  await client.query("ROLLBACK");
  throw e;
}
const account = await createAccount(q, { email, password, role: "owner" });
console.log("Konto bereit:", account.email, "·", account.role, "· Mandant", tenantId);
await client.end();
