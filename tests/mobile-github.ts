import test from "node:test";
import assert from "node:assert/strict";
import { quickCheck } from "../apps/web/src/quickcheck.ts";
const tree = { sha: "1234567890", tree: [{type:"blob",path:"README.md"}, {type:"tree",path:"src"}] };
test("GitHub-Integration liest öffentliche Metadaten und letzten Workflow", async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, options?: RequestInit) => {
    const url = String(input);
    requests.push(url); assert.equal(options?.credentials,"omit"); assert.equal(options?.redirect,"error");
    if (url.includes("/git/trees/")) return Response.json(tree);
    if (url.includes("/actions/runs")) return Response.json({ workflow_runs: [{status:"completed", conclusion:"success", head_branch:"main"}] });
    return Response.json({default_branch:"main", archived:false, language:"TypeScript", description:"Demo"});
  });
  const r = await quickCheck("https://github.com/example/project");
  assert.equal(r.files,1); assert.equal(r.sha,"12345678");
  assert.equal(r.metadata?.defaultBranch,"main"); assert.equal(r.metadata?.language,"TypeScript");
  assert.deepEqual(r.workflow,{state:"available",status:"completed",conclusion:"success",branch:"main"});
  assert.equal(requests.length,3);
});
test("Optionale Ausfälle verwerfen den Dateibaum nicht", async t => {
  t.mock.method(globalThis,"fetch", async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("/git/trees/")) return Response.json(tree);
    if (url.includes("/actions/")) throw new Error("offline");
    return new Response("rate limited",{status:403});
  });
  const r = await quickCheck("https://github.com/a/b");
  assert.equal(r.files,1); assert.equal(r.metadata,undefined); assert.deepEqual(r.workflow,{state:"unavailable"});
});
test("Keine Workflow-Läufe werden von ungültiger API-Antwort unterschieden", async t => {
  let empty = true;
  t.mock.method(globalThis,"fetch", async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("/git/trees/")) return Response.json(tree);
    if (url.includes("/actions/")) return Response.json(empty ? {workflow_runs:[]} : {workflow_runs:[null]});
    return Response.json({archived:true,default_branch:"main", description:null});
  });
  let r = await quickCheck("https://github.com/a/b");
  assert.deepEqual(r.workflow,{state:"empty"}); assert.equal(r.metadata?.archived,true);
  empty = false; r = await quickCheck("https://github.com/a/b"); assert.deepEqual(r.workflow,{state:"unavailable"});
});
test("Ein ungültiger Dateibaum löst keine zusätzlichen API-Anfragen aus", async t => {
  let count=0;
  t.mock.method(globalThis,"fetch", async () => { count++; return Response.json({truncated:true,tree:[],sha:"1"}); });
  await assert.rejects(quickCheck("https://github.com/a/b"),/unvollständig/); assert.equal(count,1);
});
