import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign as signWith } from "node:crypto";
import { createServer, type Server } from "node:http";
import {
  authConfig,
  authorizationUrl,
  clearCookieHeader,
  completeLogin,
  pkce,
  randomToken,
  sessionCookieHeader,
  SessionStore,
} from "../apps/api/src/auth.ts";

const b64 = (value: object | Buffer) =>
  Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key-1", use: "sig", alg: "RS256" };
const clientId = "nexus-local";
const clientSecret = "ein-langes-client-geheimnis";
// The issuer origin is bound dynamically so the test never fights another
// process for a fixed port; claims and configuration use the same origin.
let origin = "http://127.0.0.1:1";
const redirect = () => origin + "/auth/callback";

const idToken = (claims: Record<string, unknown>) => {
  const header = b64({ alg: "RS256", kid: "test-key-1", typ: "JWT" });
  const payload = b64(claims);
  const signature = signWith("RSA-SHA256", Buffer.from(header + "." + payload), privateKey).toString("base64url");
  return header + "." + payload + "." + signature;
};

const config = (overrides: Record<string, string> = {}) =>
  authConfig({
    OIDC_ISSUER: origin,
    OIDC_CLIENT_ID: clientId,
    OIDC_CLIENT_SECRET: clientSecret,
    OIDC_REDIRECT_URI: redirect(),
    OIDC_JWKS: JSON.stringify([jwk]),
    NEXUS_SESSION_SECRET: "s".repeat(48),
    NEXUS_OIDC_ALLOW_INSECURE_LOCAL: "1",
    ...overrides,
  } as NodeJS.ProcessEnv);

/** A real HTTP token endpoint: it verifies client secret and PKCE challenge. */
async function issuerServer(options: { nonce: () => string; code: string; challenge?: string }) {
  const server: Server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/token") {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const form = new URLSearchParams(body);
      const challenge = createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url");
      const valid =
        form.get("grant_type") === "authorization_code" &&
        form.get("code") === options.code &&
        form.get("client_id") === clientId &&
        form.get("client_secret") === clientSecret &&
        form.get("redirect_uri") === redirect() &&
        challenge === options.challenge;
      if (!valid) {
        res.writeHead(400, { "content-type": "application/json" }).end('{"error":"invalid_grant"}');
        return;
      }
      const now = Math.floor(Date.now() / 1000);
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          access_token: "wird-verworfen",
          refresh_token: "wird-verworfen",
          token_type: "Bearer",
          id_token: idToken({
            iss: origin,
            aud: clientId,
            sub: "nutzer-1",
            nonce: options.nonce(),
            iat: now,
            exp: now + 300,
          }),
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + String((server.address() as { port: number }).port);
  return server;
}

test("OIDC: Konfiguration verlangt vollständige, gepinnte Werte", () => {
  assert.throws(() => authConfig({} as NodeJS.ProcessEnv), /AUTH_CONFIG_INVALID/);
  assert.throws(() => config({ OIDC_ISSUER: "http://example.com" }), /AUTH_CONFIG_INVALID/);
  // A non-loopback plain-HTTP issuer stays refused even with the local flag.
  assert.throws(() => config({ OIDC_ISSUER: "http://id.example.com" }), /AUTH_CONFIG_INVALID/);
  assert.throws(() => config({ NEXUS_SESSION_SECRET: "kurz" }), /AUTH_CONFIG_INVALID/);
  assert.throws(() => config({ OIDC_JWKS: "kein-json" }), /AUTH_CONFIG_INVALID/);
  // The issuer origin is fixed per test process by the first started server.
  const ok = config();
  assert.match(ok.issuer, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(ok.tokenEndpoint, ok.issuer + "/token");
  assert.equal(ok.authorizationEndpoint, ok.issuer + "/authorize");
});

test("OIDC: Autorisierungs-URL nutzt PKCE S256, State und Nonce", () => {
  const { verifier, challenge } = pkce();
  const state = randomToken(32);
  const nonce = randomToken(32);
  const url = new URL(authorizationUrl(config(), { state, nonce, challenge }));
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), challenge);
  assert.equal(url.searchParams.get("state"), state);
  assert.equal(url.searchParams.get("nonce"), nonce);
  assert.equal(url.searchParams.get("redirect_uri"), redirect());
  assert.equal(url.searchParams.get("scope"), "openid profile email");
  assert.equal(
    createHash("sha256").update(verifier).digest("base64url"),
    challenge,
  );
  assert.throws(
    () => authorizationUrl(config(), { state: "kurz", nonce, challenge }),
    /AUTH_CHALLENGE_INVALID/,
  );
});

test("OIDC: echter Code-Tausch mit PKCE, Signaturprüfung und Identität", async () => {
  const { verifier, challenge } = pkce();
  const nonce = randomToken(32);
  const code = "code-" + randomToken(16);
  const server = await issuerServer({ nonce: () => nonce, code, challenge });
  try {
    const result = await completeLogin(config(), {
      code,
      state: "state-1234567890abcdef",
      expectedState: "state-1234567890abcdef",
      nonce,
      verifier,
    });
    assert.deepEqual(result.identity, { issuer: origin, subject: "nutzer-1" });
    assert.ok(result.idToken.split(".").length === 3);
  } finally {
    server.close();
  }
});

test("OIDC: falscher State, falscher Nonce und falscher Verifier scheitern", async () => {
  const { verifier, challenge } = pkce();
  const nonce = randomToken(32);
  const code = "code-" + randomToken(16);
  const server = await issuerServer({ nonce: () => nonce, code, challenge });
  try {
    await assert.rejects(
      completeLogin(config(), {
        code,
        state: "state-1234567890abcdef",
        expectedState: "state-ffffffffffffffff",
        nonce,
        verifier,
      }),
      /AUTH_STATE_INVALID/,
    );
    const other = pkce();
    await assert.rejects(
      completeLogin(config(), {
        code,
        state: "state-1234567890abcdef",
        expectedState: "state-1234567890abcdef",
        nonce,
        verifier: other.verifier,
      }),
      /AUTH_EXCHANGE_FAILED/,
    );
  } finally {
    server.close();
  }
  // A token carrying a different nonce is rejected by the pinned verifier.
  const v2 = pkce();
  const server2 = await issuerServer({
    nonce: () => "fremder-nonce-1234567890",
    code,
    challenge: v2.challenge,
  });
  try {
    await assert.rejects(
      completeLogin(config(), {
        code,
        state: "state-1234567890abcdef",
        expectedState: "state-1234567890abcdef",
        nonce,
        verifier: v2.verifier,
      }),
      /OIDC_IDENTITY_INVALID/,
    );
  } finally {
    server2.close();
  }
});

test("Sitzungen: signiertes Cookie, Ablauf und Fälschung", () => {
  const store = new SessionStore("k".repeat(48), () => 1_000_000);
  const session = store.create({ issuer: "local", subject: "nutzer-1" }, "11111111-1111-4111-8111-111111111111");
  const cookie = store.cookie(session.id);
  assert.equal(store.read(cookie)?.subject, "nutzer-1");
  assert.equal(store.read("nexus_session=" + session.id + ".falsch"), null);
  assert.equal(store.read(undefined), null);
  assert.match(sessionCookieHeader(cookie, true), /HttpOnly; Path=\/; SameSite=Lax/);
  assert.match(sessionCookieHeader(cookie, true), /Secure/);
  assert.match(clearCookieHeader(false), /Max-Age=0/);

  // Eight hours later the same cookie is worthless.
  const later = new SessionStore("k".repeat(48), () => 1_000_000 + 8 * 60 * 60 * 1000 + 1);
  assert.equal(later.read(cookie), null);

  const many = new SessionStore("k".repeat(48));
  for (let i = 0; i < 520; i++) many.create({ issuer: "local", subject: "u" + i }, null);
  assert.ok(many.sessions.size <= 500, "Sitzungsspeicher bleibt begrenzt");
});
