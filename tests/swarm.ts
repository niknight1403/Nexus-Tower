import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { executeSwarm, runSmithy } from "../apps/api/src/swarm.ts";

async function gateway(handler: (req: import("node:http").IncomingMessage, body: string) => {status?: number; json: unknown}) {
  const calls: Array<{url?:string; headers: import("node:http").IncomingHttpHeaders; body: string}> = [];
  const server = createServer(async (req,res) => {
    let body=""; for await (const c of req) body += c;
    calls.push({url:req.url, headers:req.headers, body});
    const reply = handler(req,body); res.writeHead(reply.status ?? 200,{"Content-Type":"application/json"}); res.end(JSON.stringify(reply.json));
  });
  await new Promise<void>(r => server.listen(0,"127.0.0.1",r));
  const port=(server.address() as import("node:net").AddressInfo).port;
  return {calls, env:{NEXUS_SWARM_ENABLED:"1", FREE_ROUTE_HUNTER_BASE_URL:`http://127.0.0.1:${port}`, FREE_ROUTE_HUNTER_API_KEY:"local-test-key"},
    close: () => new Promise<void>((r,j) => server.close(e => e ? j(e) : r()))};
}
const capabilities={schema_version:1,engine:"omnimesh",enabled:true,policy:"STRICT_FREE_ONLY",modes:["cascade"]};
test("Gateway-Schwarm: drei Rollen, Free-Only, lokaler Bearer, keine Prompt-Weitergabe an weitere Etagen", async () => {
  const gw=await gateway((req,body) => {
    if (req.url === "/v1/mesh/capabilities") return {json:capabilities};
    const data=JSON.parse(body); return {json:{schema_version:1,mode:"cascade",dryRun:data.dry_run,result:{ok:true,mode:"cascade",output:"Antwort",route_ids:["free-route"]}}};
  });
  try {
    const r=await executeSwarm({prompt:"Öffentliches Beispiel", publicConsent:true, dryRun:false},gw.env);
    assert.equal(r.roles.length,3); assert.deepEqual(r.roles.map(x => x.role),["Strategie","Entwicklung","Sicherheit"]); assert.equal(gw.calls.length,4);
    for (const c of gw.calls) { assert.equal(c.headers.authorization,"Bearer local-test-key"); assert.equal(c.headers["x-route-hunter-free-only"],"1"); assert.equal(c.headers["x-route-hunter-public-only"],undefined); }
    assert.ok(gw.calls.slice(1).every(c => JSON.parse(c.body).dry_run === false));
  } finally { await gw.close(); }
});
test("Dry Run sendet nur Planungsanfragen und akzeptiert keine fehlende Zustimmung", async () => {
  const gw=await gateway((req,body) => req.method==="GET" ? {json:capabilities} : {json:{schema_version:1,mode:"cascade",dryRun:true,result:{ok:true,mode:"cascade",output:"",route_ids:["r"]}}});
  try {
    await assert.rejects(executeSwarm({prompt:"x",publicConsent:false,dryRun:false},gw.env),/SWARM_INPUT_INVALID/); assert.equal(gw.calls.length,0);
    const r=await executeSwarm({prompt:"x",publicConsent:true,dryRun:true},gw.env); assert.equal(r.dryRun,true); assert.equal(r.roles[0].output,"");
    assert.ok(gw.calls.slice(1).every(c => JSON.parse(c.body).dry_run === true));
  } finally { await gw.close(); }
});
test("Deaktivierte, fremde, falsch konfigurierte und fehlerhafte Gateways scheitern geschlossen", async () => {
  const input={prompt:"x",publicConsent:true,dryRun:false};
  await assert.rejects(executeSwarm(input,{}),/SWARM_DISABLED/);
  await assert.rejects(executeSwarm(input,{NEXUS_SWARM_ENABLED:"1",FREE_ROUTE_HUNTER_API_KEY:"k",FREE_ROUTE_HUNTER_BASE_URL:"http://example.org"}),/GATEWAY_URL_INVALID/);
  const gw=await gateway(() => ({json:{...capabilities,policy:"PAID"}}));
  try { await assert.rejects(executeSwarm(input,gw.env),/MESH_NOT_READY/); assert.equal(gw.calls.length,1); }
  finally {await gw.close();}
});
test("Fehlerhaftes Mesh-Ergebnis und übergroße Antworten werden abgelehnt", async () => {
  let large=false;
  const gw=await gateway((req) => req.method==="GET" ? {json:large ? {...capabilities,extra:"x".repeat(140000)} : capabilities} : {json:{schema_version:1,mode:"cascade",dryRun:false,result:{ok:false,mode:"cascade"}}});
  try { const input={prompt:"x",publicConsent:true,dryRun:false}; await assert.rejects(executeSwarm(input,gw.env),/MESH_EXECUTION_FAILED/); large=true; await assert.rejects(executeSwarm(input,gw.env),/GATEWAY_RESPONSE_TOO_LARGE/); }
  finally {await gw.close();}
});
test("Echte vendorte Schmiede: Inventur, gültiges und ungültiges JSON, kein frei gewählter Tool-Aufruf", async () => {
  const dir=await mkdtemp(join(tmpdir(),"nexus-smithy-"));
  const env={NEXUS_SMITHY_ENABLED:"1", NEXUS_SMITHY_PROJECT:dir};
  try {
    await writeFile(join(dir,"package.json"),JSON.stringify({scripts:{test:"node test.js"}}));
    const inventory=await runSmithy("inventory",env); assert.equal(inventory.ok,true); assert.deepEqual(inventory.scripts,["test"]);
    let check=await runSmithy("json-check",env); assert.equal(check.ok,true);
    await writeFile(join(dir,"app.json"),"{bad"); check=await runSmithy("json-check",env); assert.equal(check.ok,false); assert.deepEqual(check.failed,["app.json"]);
    await assert.rejects(runSmithy("all",env),/SMITHY_TOOL_INVALID/);
    await assert.rejects(runSmithy("inventory",{...env,NEXUS_SMITHY_PROJECT:"relative"}),/SMITHY_PROJECT_MISSING/);
    const outside=join(dir,"other"); await mkdir(outside); // target remains server-side; no user-selected path accepted.
  } finally { await rm(dir,{recursive:true,force:true}); }
});
test("Schmiede-Befunde werden nur mit Einwilligung als Aggregate an Mesh übergeben", async () => {
  const dir=await mkdtemp(join(tmpdir(),"nexus-swarm-audit-"));
  const gw=await gateway((req,body) => req.method === "GET" ? {json:capabilities} : {json:{schema_version:1,mode:"cascade",dryRun:JSON.parse(body).dry_run,result:{ok:true,mode:"cascade",output:"Ergebnis",route_ids:["free-route"]}}});
  try {
    await writeFile(join(dir,"package.json"),JSON.stringify({name:"PRIVATE_PROJECT_NAME",scripts:{test:"secret-script-content"}}));
    const env={...gw.env,NEXUS_SMITHY_ENABLED:"1",NEXUS_SMITHY_PROJECT:dir};
    await executeSwarm({prompt:"Öffentliche Aufgabe",publicConsent:true,dryRun:false,includeSmithy:true},env);
    const payload=JSON.parse(gw.calls[1].body).prompt;
    assert.match(payload,/qualityScripts/); assert.match(payload,/jsonOk/);
    assert.doesNotMatch(payload,/PRIVATE_PROJECT_NAME|secret-script-content|package\.json/);
  } finally { await gw.close(); await rm(dir,{recursive:true,force:true}); }
});
