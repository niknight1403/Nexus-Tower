import {Router,discoverLocal} from "../packages/llm-router/src/router.ts";
import {createWorker} from "../apps/api/src/worker.ts";
import {start,step} from "../packages/floor-engine/src/engine.ts";
import assert from "node:assert/strict";
import {cpSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
const model=await discoverLocal();
assert.ok(model,"Kein lokales Modell gefunden");
for(let i=1;i<=2;i++){
 const reply=await new Router().complete("Compute "+(6+i)+" + 11. Answer with only the decimal integer.",true,"exact");
 assert.equal(reply.provider,"ollama");
 console.log("Ollama",model,"Inferenz",i,"Ausgabezeichen",reply.content.length,"Rechenprobe",reply.content.trim()===String(17+i));
 assert.equal(reply.content.trim(),String(17+i));
}
for(let pass=1;pass<=2;pass++){
 const root=mkdtempSync(join(tmpdir(),"nt-model-"));
 try{
  const cwd=join(root,"example");
  cpSync("tests/fixtures/engineering",cwd,{recursive:true});
  const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8"});
  git("init","-q");git("add",".");git("-c","user.name=QA","-c","user.email=qa@example.invalid","commit","-qm","fixture");
  const worker=createWorker({runtimes:["docker"],clone:async(_,to)=>{git("clone","--quiet","--",cwd,to)}});
  const r=start("https://github.com/fixture/cart",false,false);
  r.goal="Repariere src/cart.js. Die Summe eines leeren Warenkorbs muss null Euro betragen. Korrigiere ausschließlich den falschen numerischen Startwert der reduce-Funktion.";
  r.queue=[0,3];r.maxRepairs=2;
  while(r.queue.length){await step(r,worker);console.log(pass,r.events[0].sourceFloor,r.events[0].message)}
  const last=r.artifacts.at(-1),draft=r.artifacts.findLast(a=>[3,10].includes(a.sourceFloorId));
  assert.equal(draft.content.provider,"ollama");
  assert.equal(last.sourceFloorId,9);assert.equal(last.content.draftId,draft.id);
  assert.equal(last.content.baselineStatus,"FAILED");assert.equal(last.content.loopState,"PASSED");
  assert.equal(last.content.exitCode,0);assert.equal(last.content.sha,git("rev-parse","HEAD").trim());
  execFileSync("git",["apply","--check","-"],{cwd,input:last.content.diff});
  assert.equal(git("status","--porcelain"),"");
  console.log("PASS local model patch, baseline failed, verified in Docker",pass,model);
 }finally{rmSync(root,{recursive:true,force:true})}
}
