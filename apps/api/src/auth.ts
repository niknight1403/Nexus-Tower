import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  oidcVerifier,
  type OidcVerifierConfig,
  type VerifiedIdentity,
} from "./oidc.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

export interface AuthConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  jwks: OidcVerifierConfig["jwks"];
  sessionSecret: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  allowInsecureLocal: boolean;
  scopes: string;
}

const LOOPBACK = /^(127\.0\.0\.1|\[::1\]|localhost)$/;

function httpsUrl(value: string, allowInsecureLocal: boolean) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw Error("AUTH_CONFIG_INVALID");
  }
  if (url.username || url.password || url.hash) throw Error("AUTH_CONFIG_INVALID");
  if (url.protocol === "https:") return url;
  // Plain HTTP is accepted only for an explicit loopback issuer used by the
  // local development issuer; any other http endpoint is refused.
  if (allowInsecureLocal && url.protocol === "http:" && LOOPBACK.test(url.hostname))
    return url;
  throw Error("AUTH_CONFIG_INVALID");
}

/**
 * Tenant mode is off unless every value is present. A half-configured server
 * refuses to start instead of silently falling back to single-user access.
 */
export function authConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const allowInsecureLocal = env.NEXUS_OIDC_ALLOW_INSECURE_LOCAL === "1";
  const issuer = env.OIDC_ISSUER ?? "";
  const clientId = env.OIDC_CLIENT_ID ?? "";
  const clientSecret = env.OIDC_CLIENT_SECRET ?? "";
  const redirectUri = env.OIDC_REDIRECT_URI ?? "";
  const sessionSecret = env.NEXUS_SESSION_SECRET ?? "";
  let jwks: OidcVerifierConfig["jwks"];
  try {
    jwks = JSON.parse(env.OIDC_JWKS ?? "");
  } catch {
    throw Error("AUTH_CONFIG_INVALID");
  }
  if (
    !Array.isArray(jwks) ||
    jwks.length < 1 ||
    jwks.length > 20 ||
    clientId.length < 3 ||
    clientId.length > 200 ||
    clientSecret.length < 8 ||
    clientSecret.length > 400 ||
    sessionSecret.length < 32 ||
    sessionSecret.length > 400
  )
    throw Error("AUTH_CONFIG_INVALID");
  const base = httpsUrl(issuer, allowInsecureLocal);
  const redirect = httpsUrl(redirectUri, allowInsecureLocal);
  const authorizationEndpoint = httpsUrl(
    env.OIDC_AUTHORIZATION_ENDPOINT || new URL("/authorize", base).toString(),
    allowInsecureLocal,
  ).toString();
  const tokenEndpoint = httpsUrl(
    env.OIDC_TOKEN_ENDPOINT || new URL("/token", base).toString(),
    allowInsecureLocal,
  ).toString();
  // The verifier validates the pinned keys once, so a broken key fails at start.
  oidcVerifier({
    issuer: base.toString().replace(/\/$/, ""),
    audience: clientId,
    jwks,
    allowInsecureLoopback: allowInsecureLocal,
  });
  return {
    issuer: base.toString().replace(/\/$/, ""),
    clientId,
    clientSecret,
    redirectUri: redirect.toString(),
    jwks,
    sessionSecret,
    authorizationEndpoint,
    tokenEndpoint,
    allowInsecureLocal,
    scopes: "openid profile email",
  };
}

export function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function authorizationUrl(
  config: AuthConfig,
  input: { state: string; nonce: string; challenge: string },
) {
  if (
    !/^[A-Za-z0-9_-]{16,128}$/.test(input.state) ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(input.nonce) ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(input.challenge)
  )
    throw Error("AUTH_CHALLENGE_INVALID");
  const url = new URL(config.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", config.scopes);
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    redirect: "error";
    signal: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

const MAX_TOKEN_BYTES = 64 * 1024;

/**
 * Authorization-code exchange with PKCE. Redirects are refused, the body is
 * bounded, and only the id_token is returned; access and refresh tokens are
 * discarded so the local server never holds provider credentials.
 */
export async function exchangeCode(
  config: AuthConfig,
  code: string,
  verifier: string,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
) {
  if (!/^[A-Za-z0-9._~-]{4,512}$/.test(code)) throw Error("AUTH_CODE_INVALID");
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) throw Error("AUTH_VERIFIER_INVALID");
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code_verifier: verifier,
  }).toString();
  const response = await fetchImpl(config.tokenEndpoint, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_TOKEN_BYTES)
    throw Error("AUTH_TOKEN_RESPONSE_TOO_LARGE");
  const text = await response.text();
  if (text.length > MAX_TOKEN_BYTES) throw Error("AUTH_TOKEN_RESPONSE_TOO_LARGE");
  if (!response.ok) throw Error("AUTH_EXCHANGE_FAILED");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw Error("AUTH_EXCHANGE_FAILED");
  }
  const idToken = (payload as { id_token?: unknown }).id_token;
  if (typeof idToken !== "string" || idToken.length > 24000)
    throw Error("AUTH_EXCHANGE_FAILED");
  return idToken;
}

export interface LoginResult {
  identity: VerifiedIdentity;
  idToken: string;
}

/**
 * Completes a login only when the returned state matches the value this server
 * issued. The ID token is verified against the pinned keys, audience and nonce.
 */
export async function completeLogin(
  config: AuthConfig,
  input: {
    code: string;
    state: string;
    expectedState: string;
    nonce: string;
    verifier: string;
  },
  fetchImpl?: FetchLike,
): Promise<LoginResult> {
  if (
    !input.expectedState ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(input.state) ||
    input.state !== input.expectedState
  )
    throw Error("AUTH_STATE_INVALID");
  const idToken = await exchangeCode(config, input.code, input.verifier, fetchImpl);
  const verify = oidcVerifier({
    issuer: config.issuer,
    audience: config.clientId,
    jwks: config.jwks,
    allowInsecureLoopback: config.allowInsecureLocal,
  });
  const identity = verify(idToken, input.nonce);
  return { identity, idToken };
}

// ---- Sessions ---------------------------------------------------------------------

export interface Session {
  id: string;
  issuer: string;
  subject: string;
  tenantId: string | null;
  role: string | null;
  createdAt: number;
  expiresAt: number;
}

const MAX_SESSIONS = 500;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export class SessionStore {
  sessions = new Map<string, Session>();
  secret: string;
  now: () => number;
  constructor(secret: string, now: () => number = Date.now) {
    if (typeof secret !== "string" || secret.length < 32)
      throw Error("AUTH_CONFIG_INVALID");
    this.secret = secret;
    this.now = now;
  }
  create(identity: VerifiedIdentity, tenantId: string | null, role: string | null = null): Session {
    const at = this.now();
    const session: Session = {
      id: randomToken(32),
      issuer: identity.issuer,
      subject: identity.subject,
      tenantId,
      role,
      createdAt: at,
      expiresAt: at + SESSION_TTL_MS,
    };
    // Oldest sessions are dropped first; an expired session is never revived.
    for (const [id, existing] of this.sessions)
      if (existing.expiresAt <= at) this.sessions.delete(id);
    while (this.sessions.size >= MAX_SESSIONS) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!oldest) break;
      this.sessions.delete(oldest.id);
    }
    this.sessions.set(session.id, session);
    return session;
  }
  get(id: string): Session | null {
    const session = this.sessions.get(id);
    if (!session) return null;
    if (session.expiresAt <= this.now()) {
      this.sessions.delete(id);
      return null;
    }
    return session;
  }
  destroy(id: string) {
    return this.sessions.delete(id);
  }
  sign(id: string) {
    return createHmac("sha256", this.secret).update(id).digest("base64url");
  }
  cookie(id: string) {
    return "nexus_session=" + id + "." + this.sign(id);
  }
  /** The cookie is read as an opaque value; the signature is checked in constant time. */
  read(cookieHeader: string | undefined): Session | null {
    const raw = (cookieHeader ?? "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("nexus_session="))
      ?.slice("nexus_session=".length);
    if (!raw || raw.length > 200) return null;
    const [id, signature] = raw.split(".");
    if (!id || !signature) return null;
    const expected = Buffer.from(this.sign(id));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    return this.get(id);
  }
}

export const sessionCookieHeader = (value: string, secure: boolean) =>
  value +
  "; HttpOnly; Path=/; SameSite=Lax; Max-Age=" +
  String(SESSION_TTL_MS / 1000) +
  (secure ? "; Secure" : "");

export const clearCookieHeader = (secure: boolean) =>
  "nexus_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0" + (secure ? "; Secure" : "");
