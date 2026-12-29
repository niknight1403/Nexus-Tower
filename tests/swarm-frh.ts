import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { executeSwarm } from "../apps/api/src/swarm.ts";

test("Kompatibilität: echtes Free-Route-Hunter-/OmniMesh-HTTP mit Fixture-Provider", async t => {
  if (!process.env.FRH_SOURCE_DIR) { t.skip("FRH_SOURCE_DIR ist nicht gesetzt"); return; }
  const child = spawn("python3", ["tests/frh_fixture.py"], {env:process.env, stdio:["pipe","pipe","pipe"]});
  let errors=""; child.stderr.setEncoding("utf8"); child.stderr.on("data", x => { errors += x; });
  const lines = createInterface({input:child.stdout});
  try {
    const [line] = await Promise.race([once(lines,"line"), once(child,"exit").then(() => {throw Error("Gateway start failed: " + errors);})]);
    const port=Number(line); assert.ok(port>0);
    const env={NEXUS_SWARM_ENABLED:"1",FREE_ROUTE_HUNTER_API_KEY:"integration-test-key",FREE_ROUTE_HUNTER_BASE_URL:`http://127.0.0.1:${port}`};
    const planned=await executeSwarm({prompt:"Öffentlicher Test",publicConsent:true,dryRun:true},env);
    assert.equal(planned.roles.length,3); assert.ok(planned.roles.every(r => r.routes.length > 0));
    const live=await executeSwarm({prompt:"Öffentlicher Test",publicConsent:true,dryRun:false},env);
    assert.ok(live.roles.every(r => r.output === "Lokale Fixture-Antwort"));
  } finally { child.stdin.end("stop\n"); await once(child,"exit"); lines.close(); }
});
