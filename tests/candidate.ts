import {test} from "node:test";
import assert from "node:assert/strict";
import {fresh,understand} from "../apps/web/src/context.ts";
import {projectReport} from "../apps/web/src/report.ts";
import {inspect} from "../apps/web/src/quickcheck.ts";
import {generateGroup,targets} from "../apps/api/src/engineering.ts";
import {control} from "../apps/api/src/control.ts";
import {start} from "../packages/floor-engine/src/engine.ts";
import {execFileSync} from "node:child_process";
import {mkdtempSync,cpSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
const repo="https://github.com/niknight1403/Nexus-Tower";
const ask="Gebe mir einen angepassten promt für mein Github Repositery Projekt nexus-Tower analysiere den aktuellen Stand und gebe mir dann den promt";
test("Originalauftrag, Weiter und Testplan bleiben lesend",()=>{
 const a=understand(fresh(),ask,repo);
 assert.equal(a.context.intent,"Prompt");assert.deepEqual(a.steps,["github"]);
 assert.deepEqual(understand(a.context,"Weiter",repo).steps,["github"]);
 assert.equal(understand(fresh(),"Erstelle einen Testplan für dieses Projekt",repo).context.intent,"Testplan");
 assert.deepEqual(understand(fresh(),"Erstelle offline einen Prompt für ein Release",repo).steps,[]);
 const paths=["apps/api/src/server.ts","apps/web/src/main.tsx","package-lock.json"];
 const data=projectReport({repo:"niknight1403/Nexus-Tower",metadata:{defaultBranch:"main",archived:false},paths,checks:inspect(paths),workflow:{state:"available",status:"completed",conclusion:"failure",branch:"main"},files:3,sha:"a".repeat(8),commitSha:"a".repeat(40),treeSha:"b".repeat(40)},ask,"Prompt");
 assert.match(data.prompt,/server\.ts/);assert.match(data.prompt,/npm ci/);assert.match(data.prompt,/fehlgeschlagenen Lauf/);
});
test("Pause und Wiederaufnahme behalten Trace und wartende Etagen, verweigern Replay",()=>{
 const r=start(repo,false,false),p=control(r,"pause",r.revision);
 assert.deepEqual(p.queue,[]);assert.deepEqual(p.paused,r.queue);
 assert.throws(()=>control(p,"resume",r.revision));
 const next=control(JSON.parse(JSON.stringify(p)),"resume",p.revision);
 assert.deepEqual(next.queue,r.queue);assert.equal(next.traceId,r.traceId);
 assert.throws(()=>control(next,"resume",next.revision));
});
test("Mehrdateipatch mit zusätzlichem Regressionstest ist anwendbar und grün",async()=>{
 const files=["src/cart.js","tests/cart.test.js"];
 assert.throws(()=>targets([...files,"app/src/cart.js"],[],"cart.js"));
 assert.throws(()=>targets(files,[],"../src/cart.js"));
 const selected=targets(files,[],"Repariere src/cart.js und ergänze tests/cart.test.js");
 assert.deepEqual(selected,files);
 const cwd=mkdtempSync(join(tmpdir(),"tower-multi-"));
 try{
  cpSync("tests/fixtures/engineering",cwd,{recursive:true});
  const git=(...args:string[])=>execFileSync("git",args,{cwd});
  git("init","-q");git("add",".");
  const out=await generateGroup(cwd,selected,"Warenkorb",{async complete(prompt,local){
    assert.ok(local);return {model:"fixture",provider:"fixture",content:JSON.stringify(prompt.includes("tests/cart.test.js")?
    {before:"});",after:'});\ntest("Einzelpreis",()=>assert.equal(total([{price:8}]),8));'}:{before:"item.price, 10)",after:"item.price, 0)"})}
  }});
  git("restore","--worktree",".");
  execFileSync("git",["apply","-"],{cwd,input:String(out.diff)});
  const env={...process.env};delete env.NODE_TEST_CONTEXT;
  assert.match(execFileSync(process.execPath,["--test","tests/cart.test.js"],{cwd,env,encoding:"utf8"}),/Einzelpreis/);
 }finally{rmSync(cwd,{recursive:true,force:true})}
});
test("Nur eine Laufzeit mit vorhandenem Testimage darf starten",async()=>{
 const {detectRuntime}=await import("../apps/api/src/buildFactory.ts");
 assert.equal(await detectRuntime(async r=>r==="docker"),"docker");
 assert.equal(await detectRuntime(async r=>r==="podman"),"podman");
 assert.equal(await detectRuntime(async()=>false),"none");
});
