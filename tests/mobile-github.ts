import test from "node:test";
import assert from "node:assert/strict";
import { quickCheck } from "../apps/web/src/quickcheck.ts";
const commitSha="a".repeat(40),treeSha="b".repeat(40),foreign="c".repeat(40);
const tree={sha:treeSha,truncated:false,tree:[{type:"blob",path:"README.md"},{type:"tree",path:"src"}]};
const metadata={default_branch:"main",archived:false,language:"TypeScript",description:"Demo"};
const commit={sha:commitSha,commit:{tree:{sha:treeSha}}};
function fixture(url:string,workflow:unknown){
 if(url.includes("/git/trees/")){assert.ok(url.endsWith(treeSha+"?recursive=1"));return Response.json(tree);}
 if(url.includes("/commits/")){assert.ok(url.endsWith("/commits/main"));return Response.json(commit);}
 if(url.includes("/actions/runs")){const q=new URL(url).searchParams;assert.equal(q.get('head_sha'),commitSha);assert.equal(q.get('branch'),'main');return Response.json(workflow);}
 return Response.json(metadata);
}
test("GitHub-Schnellprüfung bindet Baum und CI an exakten Commit, nicht fremden grünen Lauf",async t=>{
 const requests:string[]=[];
 t.mock.method(globalThis,"fetch",async(input:string|URL|Request,options?:RequestInit)=>{
  const url=String(input);requests.push(url);assert.equal(options?.credentials,"omit");assert.equal(options?.redirect,"error");
  return fixture(url,{workflow_runs:[{head_sha:foreign,head_branch:"main",status:"completed",conclusion:"success"},{head_sha:commitSha,head_branch:"release/old",status:"completed",conclusion:"success"},{head_sha:commitSha,head_branch:"main",status:"completed",conclusion:"failure",id:123}]});
 });
 const r=await quickCheck("https://github.com/example/project");
 assert.equal(r.files,1);assert.equal(r.sha,commitSha.slice(0,8));assert.equal(r.treeSha,treeSha);assert.equal(r.metadata?.defaultBranch,"main");
 assert.deepEqual(r.workflow,{state:"available",status:"completed",conclusion:"failure",branch:"main",runId:123});assert.equal(requests.length,4);
});
test("CI-Ausfall verwirft verifizierten Baum nicht; fehlende Branchdaten blockieren",async t=>{
 let missing=false;t.mock.method(globalThis,"fetch",async(input:string|URL|Request)=>{
  const url=String(input);if(url.includes("/actions/"))throw Error("offline");if(missing&&!url.includes("/commits/")&&!url.includes("/git/trees/"))return new Response("limited",{status:403});return fixture(url,{});
 });
 const r=await quickCheck("https://github.com/a/b");assert.equal(r.files,1);assert.deepEqual(r.workflow,{state:"unavailable"});missing=true;await assert.rejects(quickCheck("https://github.com/a/b"),/Standard-Branch/);
});
test("Keine exakten Läufe werden von ungültiger API-Antwort unterschieden",async t=>{
 let mode=0;t.mock.method(globalThis,"fetch",async(input:string|URL|Request)=>fixture(String(input),{workflow_runs:mode===0?[]:mode===1?[{head_sha:foreign,head_branch:"main",status:"completed",conclusion:"success"}]:[null]}));
 for(mode of [0,1])assert.deepEqual((await quickCheck("https://github.com/a/b")).workflow,{state:"empty"});mode=2;assert.deepEqual((await quickCheck("https://github.com/a/b")).workflow,{state:"unavailable"});
});
test("Ungültiger oder abweichender Dateibaum löst keine CI-Anfrage aus",async t=>{
 let requests=0;t.mock.method(globalThis,"fetch",async(input:string|URL|Request)=>{requests++;const u=String(input);if(u.includes('/git/trees/'))return Response.json({...tree,sha:foreign});return fixture(u,{})});
 await assert.rejects(quickCheck("https://github.com/a/b"),/abweichend/);assert.equal(requests,3);
});
