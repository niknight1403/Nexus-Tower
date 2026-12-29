import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;
export type AdminRole = "owner" | "editor" | "viewer";

export interface AdminAccount {
  id: string;
  email: string;
  role: AdminRole;
  disabled: boolean;
  createdAt: string;
}

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;
const MAX_PASSWORD = 200;
const MIN_PASSWORD = 12;
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,20}$/;

/**
 * Passwords are stored only as a scrypt hash with a per-account salt:
 * scrypt$N$r$p$salt$hash. The plain value never reaches the database, a log
 * line or the repository.
 */
export async function hashPassword(password: string) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD)
    throw Error("PASSWORT_UNGENUEGEND");
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN);
  return ["scrypt", N, R, P, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

export async function verifyPassword(password: unknown, stored: unknown) {
  if (typeof password !== "string" || password.length > MAX_PASSWORD) return false;
  if (typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, salt, hash] = parts;
  if (Number(n) !== N || Number(r) !== R || Number(p) !== P) return false;
  let expected: Buffer;
  try {
    expected = Buffer.from(hash, "base64url");
  } catch {
    return false;
  }
  if (expected.length !== KEYLEN) return false;
  const actual = await scrypt(password, Buffer.from(salt, "base64url"), KEYLEN);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function normaliseEmail(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!EMAIL.test(email)) throw Error("EMAIL_UNGUELTIG");
  return email;
}

export function parseLogin(body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const email = normaliseEmail(b.email);
  if (typeof b.password !== "string" || !b.password || b.password.length > MAX_PASSWORD)
    throw Error("PASSWORT_UNGENUEGEND");
  return { email, password: b.password };
}

export function toAccount(row: Record<string, any>): AdminAccount {
  return {
    id: String(row.id),
    email: String(row.email),
    role: (row.role === "owner" || row.role === "editor" ? row.role : "viewer") as AdminRole,
    disabled: row.disabled === true,
    createdAt: new Date(row.created_at ?? Date.now()).toISOString(),
  };
}

export async function findAccount(q: Query, email: string) {
  const rows = await q(
    "select id,email,password_hash,role,disabled,created_at from admin_accounts where email=$1",
    normaliseEmail(email),
  );
  return rows[0] ? { account: toAccount(rows[0]), hash: String(rows[0].password_hash) } : null;
}

export async function createAccount(
  q: Query,
  input: { email: unknown; password: string; role?: AdminRole },
) {
  const email = normaliseEmail(input.email);
  const role: AdminRole = input.role ?? "owner";
  if (!["owner", "editor", "viewer"].includes(role)) throw Error("ROLLE_UNGUELTIG");
  const passwordHash = await hashPassword(input.password);
  const rows = await q(
    "insert into admin_accounts(id,email,password_hash,role) values($1,$2,$3,$4) on conflict(email) do update set password_hash=excluded.password_hash,role=excluded.role,disabled=false returning id,email,role,disabled,created_at",
    crypto.randomUUID(),
    email,
    passwordHash,
    role,
  );
  return toAccount(rows[0]);
}

export async function setDisabled(q: Query, email: string, disabled: boolean) {
  const rows = await q(
    "update admin_accounts set disabled=$2 where email=$1 returning email",
    normaliseEmail(email),
    disabled,
  );
  if (!rows.length) throw Error("KONTO_UNBEKANNT");
  return { email: normaliseEmail(email), disabled };
}

/** Only an explicit environment pair seeds an account; nothing is hardcoded. */
export async function seedAdminFromEnv(q: Query, env: NodeJS.ProcessEnv = process.env) {
  const email = env.NEXUS_ADMIN_EMAIL;
  const password = env.NEXUS_ADMIN_PASSWORD;
  if (!email || !password) return null;
  return createAccount(q, { email, password, role: "owner" });
}

// ---- Login throttling -------------------------------------------------------------

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export class LoginThrottle {
  attempts = new Map<string, { count: number; first: number }>();
  now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }
  key(email: string, remote: string) {
    return email + "|" + remote;
  }
  /** Returns the seconds to wait, or 0 when an attempt is allowed. */
  blockedFor(email: string, remote: string) {
    const at = this.now();
    const entry = this.attempts.get(this.key(email, remote));
    if (!entry) return 0;
    if (at - entry.first > WINDOW_MS) {
      this.attempts.delete(this.key(email, remote));
      return 0;
    }
    if (entry.count < MAX_ATTEMPTS) return 0;
    return Math.ceil((WINDOW_MS - (at - entry.first)) / 1000);
  }
  fail(email: string, remote: string) {
    const key = this.key(email, remote);
    const at = this.now();
    const entry = this.attempts.get(key);
    if (!entry || at - entry.first > WINDOW_MS) this.attempts.set(key, { count: 1, first: at });
    else entry.count++;
    while (this.attempts.size > 1000) {
      const oldest = [...this.attempts.entries()].sort((a, b) => a[1].first - b[1].first)[0];
      if (!oldest) break;
      this.attempts.delete(oldest[0]);
    }
  }
  reset(email: string, remote: string) {
    this.attempts.delete(this.key(email, remote));
  }
}

/**
 * One place decides whether a password login succeeds. Every failure returns the
 * same message so the response does not reveal whether the account exists.
 */
export async function authenticate(
  q: Query,
  body: unknown,
  remote: string,
  throttle = new LoginThrottle(),
) {
  const { email, password } = parseLogin(body);
  const wait = throttle.blockedFor(email, remote);
  if (wait > 0) throw Error("ZU_VIELE_VERSUCHE");
  const found = await findAccount(q, email);
  // A missing account still runs a hash so timing does not disclose existence.
  const valid = found
    ? await verifyPassword(password, found.hash)
    : (await verifyPassword(password, await hashPassword("platzhalter-nie-gueltig")), false);
  if (!found || !valid || found.account.disabled) {
    throttle.fail(email, remote);
    throw Error("ANMELDUNG_FEHLGESCHLAGEN");
  }
  throttle.reset(email, remote);
  return found.account;
}
