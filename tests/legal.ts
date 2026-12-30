import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import net from "node:net";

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

async function waitForHealth(port: number, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start in time");
}

async function withServer(extraEnv: Record<string, string>, fn: (port: number) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "nexus-legal-"));
  const port = await freePort();
  const child = spawn(process.execPath, ["apps/api/src/server.ts"], {
    env: {
      PATH: process.env.PATH ?? "",
      PORT: String(port),
      DATA_DIR: dir,
      NEXUS_REQUIRE_LOGIN: "1",
      NEXUS_SESSION_SECRET: "b".repeat(64),
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    await waitForHealth(port);
    await fn(port);
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    await exited;
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}

test("legal: /privacy, /datenschutz and /impressum return 200 without login and show notice when unset", async () => {
  await withServer({}, async (port) => {
    for (const path of ["/privacy", "/datenschutz", "/impressum"]) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      assert.equal(res.status, 200, `${path} should be 200 without login`);
      assert.match(res.headers.get("content-type") ?? "", /text\/html/i);
      const html = await res.text();
      assert.match(html, /NEXUS_LEGAL_NAME/);
      assert.match(html, /NEXUS_LEGAL_ADDRESS/);
      assert.match(html, /NEXUS_LEGAL_EMAIL/);
      assert.match(html, /keine Platzhalter- oder Fantasiedaten/i);
    }

    const privacy = await (await fetch(`http://127.0.0.1:${port}/privacy`)).text();
    const datenschutz = await (await fetch(`http://127.0.0.1:${port}/datenschutz`)).text();
    assert.equal(privacy, datenschutz, "/datenschutz should match /privacy");
    assert.match(privacy, /nexus_session/);
    assert.match(privacy, /scrypt/);
    assert.match(privacy, /Frankfurt/);

    // Login screen exposes subtle links while staying 401
    const loginRes = await fetch(`http://127.0.0.1:${port}/`, {
      headers: { Accept: "text/html" },
    });
    assert.equal(loginRes.status, 401);
    const loginHtml = await loginRes.text();
    assert.match(loginHtml, /href="\/privacy"/);
    assert.match(loginHtml, /href="\/impressum"/);

    // API stays protected
    const apiRes = await fetch(`http://127.0.0.1:${port}/api/tower/state`);
    assert.equal(apiRes.status, 401);
  });
});

test("legal: populated NEXUS_LEGAL_* values are rendered safely with HTML escaping", async () => {
  await withServer(
    {
      NEXUS_LEGAL_NAME: `Test <script>alert(1)</script> & Co "KG"`,
      NEXUS_LEGAL_ADDRESS: "Musterstraße 1\n12345 Musterstadt\nDeutschland",
      NEXUS_LEGAL_EMAIL: `kontakt@example.invalid'"><img src=x onerror=alert(2)>`,
      NEXUS_LEGAL_PHONE: "+49 000 123456",
    },
    async (port) => {
      for (const path of ["/privacy", "/impressum"]) {
        const res = await fetch(`http://127.0.0.1:${port}${path}`);
        assert.equal(res.status, 200);
        const html = await res.text();
        assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
        assert.doesNotMatch(html, /<img src=x onerror=alert\(2\)>/);
        assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; Co &quot;KG&quot;/);
        assert.match(html, /Musterstraße 1<br>12345 Musterstadt<br>Deutschland/);
        assert.match(html, /&#39;&quot;&gt;&lt;img src=x onerror=alert\(2\)&gt;/);
        assert.match(html, /\+49 000 123456/);
        assert.doesNotMatch(html, /noch nicht über Umgebungsvariablen hinterlegt/);
      }
    },
  );
});
