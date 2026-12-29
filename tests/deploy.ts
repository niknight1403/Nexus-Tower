import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { request as httpRequest } from "node:http";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => {
        if (addr && typeof addr === "object") resolve(addr.port);
        else reject(new Error("no port"));
      });
    });
    srv.on("error", reject);
  });
}

async function waitForHealth(port: number, timeoutMs = 15000): Promise<Response> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      return res;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  throw new Error("server did not start in time");
}

function rawHttp(
  port: number,
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string } = {},
) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>(
    (resolve, reject) => {
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path,
          method: opts.method ?? "GET",
          headers: opts.headers,
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        },
      );
      req.on("error", reject);
      if (opts.body !== undefined) req.write(opts.body);
      req.end();
    },
  );
}

test("deploy: /healthz works without login and SIGTERM exits cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nexus-deploy-"));
  const port = await freePort();
  const child = spawn(process.execPath, ["apps/api/src/server.ts"], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      DATA_DIR: dir,
      NEXUS_REQUIRE_LOGIN: "1",
      NEXUS_SESSION_SECRET: "a".repeat(64),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const healthRes = await waitForHealth(port);
    assert.equal(healthRes.status, 200);
    const body = await healthRes.json();
    assert.equal(body.ok, true);
    assert.equal(body.mode, "single-user");
    assert.equal(typeof body.version, "string");

    const stateRes = await fetch(`http://127.0.0.1:${port}/api/tower/state`);
    assert.equal(stateRes.status, 401);

    const exited = new Promise<number | null>((resolve) => {
      child.once("exit", (code) => resolve(code));
    });
    child.kill("SIGTERM");
    const code = await exited;
    assert.equal(code, 0);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deploy: SIGTERM exits cleanly even with an active SSE stream", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nexus-deploy-sse-"));
  const port = await freePort();
  const child = spawn(process.execPath, ["apps/api/src/server.ts"], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      DATA_DIR: dir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const healthRes = await waitForHealth(port);
    assert.equal(healthRes.status, 200);

    const sseController = new AbortController();
    const sseRes = await fetch(`http://127.0.0.1:${port}/api/tower/events/stream`, {
      signal: sseController.signal,
    });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body?.getReader();
    assert.ok(reader);
    const firstChunk = await reader.read();
    assert.equal(firstChunk.done, false);

    const startedAt = Date.now();
    const exited = new Promise<number | null>((resolve) => {
      child.once("exit", (code) => resolve(code));
    });
    child.kill("SIGTERM");
    const code = await exited;
    const elapsedMs = Date.now() - startedAt;
    assert.equal(code, 0);
    assert.ok(elapsedMs < 4000, `shutdown took too long with open SSE: ${elapsedMs}ms`);
    sseController.abort();
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deploy: server rejects invalid NEXUS_HOST and non-HTTPS NEXUS_PUBLIC_ORIGIN", () => {
  const dir = mkdtempSync(join(tmpdir(), "nexus-deploy-bad-"));
  try {
    const badHost = spawnSync(process.execPath, ["apps/api/src/server.ts"], {
      env: { PATH: process.env.PATH, DATA_DIR: dir, NEXUS_HOST: "example.com" },
      encoding: "utf8",
      timeout: 10000,
    });
    assert.notEqual(badHost.status, 0);
    assert.match(badHost.stderr + badHost.stdout, /NEXUS_HOST_INVALID/);

    const badOrigin = spawnSync(process.execPath, ["apps/api/src/server.ts"], {
      env: {
        PATH: process.env.PATH,
        DATA_DIR: dir,
        NEXUS_PUBLIC_ORIGIN: "http://tower.example.de",
      },
      encoding: "utf8",
      timeout: 10000,
    });
    assert.notEqual(badOrigin.status, 0);
    assert.match(badOrigin.stderr + badOrigin.stdout, /NEXUS_PUBLIC_ORIGIN_INVALID/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deploy: preflight passes in single-user mode and fails closed in incomplete tenant mode", () => {
  const ok = spawnSync(process.execPath, ["deploy/preflight.mjs"], {
    env: { PATH: process.env.PATH },
    encoding: "utf8",
  });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /Vorabprüfung bestanden/);

  const bad = spawnSync(process.execPath, ["deploy/preflight.mjs"], {
    env: { PATH: process.env.PATH, NEXUS_TENANT_MODE: "1", NEXUS_SESSION_SECRET: "super-secret-value-never-print" },
    encoding: "utf8",
  });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /OIDC_ISSUER/);
  assert.doesNotMatch(bad.stdout + bad.stderr, /super-secret-value-never-print/);
});

test("deploy: .env.example defines placeholders without committed secrets", () => {
  const raw = readFileSync(".env.example", "utf8");
  for (const key of [
    "PORT=",
    "NEXUS_HOST=",
    "NEXUS_REQUIRE_LOGIN=",
    "NEXUS_SESSION_SECRET=",
    "POSTGRES_PASSWORD=",
    "NEXUS_TENANT_MODE=",
    "ALLOW_FREE_CLOUD=0",
  ]) {
    assert.ok(raw.includes(key), `missing ${key} in .env.example`);
  }
  assert.equal(/^POSTGRES_PASSWORD=.+$/m.test(raw), false);
  assert.equal(/^NEXUS_SESSION_SECRET=.+$/m.test(raw), false);
});

test("deploy: RENDER_EXTERNAL_URL, Host-exempt /healthz and built-in login flow work", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nexus-deploy-render-"));
  const port = await freePort();
  const externalHost = "nexustower-test.onrender.com";
  const externalOrigin = `https://${externalHost}`;
  const adminEmail = "render-admin@example.de";
  const adminPassword = "TestPassword12345!";
  const child = spawn(process.execPath, ["apps/api/src/server.ts"], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      DATA_DIR: dir,
      NEXUS_REQUIRE_LOGIN: "1",
      NEXUS_SESSION_SECRET: "b".repeat(64),
      RENDER_EXTERNAL_URL: externalOrigin,
      NEXUS_ADMIN_EMAIL: adminEmail,
      NEXUS_ADMIN_PASSWORD: adminPassword,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const healthRes = await waitForHealth(port);
    assert.equal(healthRes.status, 200);

    // Internal probe Host must succeed on /healthz, fail on API routes.
    const probeHealth = await rawHttp(port, "/healthz", {
      headers: { Host: "10.0.0.5:10000" },
    });
    assert.equal(probeHealth.status, 200);
    const badApiHost = await rawHttp(port, "/api/tower/state", {
      headers: { Host: "10.0.0.5:10000" },
    });
    assert.equal(badApiHost.status, 403);

    // Browser GET / gets OLED login screen (401 HTML), API returns 401 JSON.
    const loginHtmlRes = await rawHttp(port, "/", {
      headers: { Host: externalHost, Accept: "text/html" },
    });
    assert.equal(loginHtmlRes.status, 401);
    const loginHtml = loginHtmlRes.body;
    assert.match(loginHtml, /\/auth\/local\/login/);

    const apiUnauth = await rawHttp(port, "/api/tower/state", {
      headers: { Host: externalHost },
    });
    assert.equal(apiUnauth.status, 401);

    const loginBody = JSON.stringify({ email: adminEmail, password: adminPassword });
    const loginRes = await rawHttp(port, "/auth/local/login", {
      method: "POST",
      headers: {
        Host: externalHost,
        Origin: externalOrigin,
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(loginBody)),
      },
      body: loginBody,
    });
    assert.equal(loginRes.status, 200);
    const rawCookie = loginRes.headers["set-cookie"];
    const setCookie = Array.isArray(rawCookie) ? rawCookie[0] ?? "" : rawCookie ?? "";
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);

    const cookiePair = setCookie.split(";")[0];
    const stateRes = await rawHttp(port, "/api/tower/state", {
      headers: { Host: externalHost, Cookie: cookiePair },
    });
    assert.equal(stateRes.status, 200);

    const exited = new Promise<number | null>((resolve) => {
      child.once("exit", (code) => resolve(code));
    });
    child.kill("SIGTERM");
    assert.equal(await exited, 0);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deploy: render.yaml uses free plan, /healthz, generated secret and no hardcoded credentials", () => {
  const raw = readFileSync("render.yaml", "utf8");
  assert.equal(/\t/.test(raw), false);
  assert.match(raw, /runtime:\s*docker/);
  assert.match(raw, /plan:\s*free/);
  assert.match(raw, /healthCheckPath:\s*\/healthz/);
  assert.match(raw, /generateValue:\s*true/);
  assert.match(raw, /postgresMajorVersion:\s*"16"/);
  assert.match(raw, /ipAllowList:\s*\[\]/);
  assert.doesNotMatch(raw, /maxShutdownDelaySeconds/);
  assert.match(raw, /key:\s*NEXUS_ADMIN_PASSWORD[\s\S]*?sync:\s*false/);
  assert.doesNotMatch(raw, /password\s*:/i);
});

test("deploy: .dockerignore keeps tests/projects/dateiagent/plugin.ts in build context", () => {
  const raw = readFileSync(".dockerignore", "utf8");
  assert.match(raw, /^!tests\/projects\/dateiagent\/plugin\.ts$/m);
  assert.match(raw, /^!tests\/projects\/$/m);
  assert.match(raw, /^!tests\/projects\/dateiagent\/$/m);
});

test("deploy: store.ts releases pg_advisory_lock(507751) after schema bootstrap", () => {
  const raw = readFileSync("apps/api/src/store.ts", "utf8");
  assert.match(raw, /pg_advisory_lock\(507751\)/);
  assert.match(raw, /finally\s*\{[\s\S]*?pg_advisory_unlock\(507751\)/);
});
