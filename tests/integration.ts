import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { createWorker } from "../apps/api/src/worker.ts";
import { start, step } from "../packages/floor-engine/src/engine.ts";

const exec = promisify(execFile);
const fixture = resolve("tests/fixtures/engineering");
const required = process.env.NEXUSTOWER_REQUIRE_SANDBOX_TEST === "1";
const runtime = (["docker", "podman"] as const).find((name) => {
  // A busy CI daemon can time out even after the image was pulled.
  const attempts = required ? 3 : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const probe = spawnSync(name, ["info"], { stdio: "ignore", timeout: 5000 });
    if (probe.status === 0) return true;
    const code = probe.error && "code" in probe.error ? probe.error.code : undefined;
    if (code === "ENOENT") return false;
    if (required) console.warn(name, "info", attempt, code ?? probe.signal ?? probe.status);
    if (attempt < attempts) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  }
  return false;
});

function repository() {
  const parent = mkdtempSync(join(tmpdir(), "tower-integration-"));
  const source = join(parent, "example");
  cpSync(fixture, source, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: source, stdio: "pipe" });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture");
  return { parent, source, git };
}

function localClone(source: string) {
  return async (_url: string, destination: string) => {
    await exec("git", ["clone", "--quiet", "--", source, destination], { timeout: 15000 });
  };
}

test("F00 → F03 → F09: realer Git-Patch und isolierter Testlauf", { timeout: 240000 }, async (t) => {
  if (!runtime) {
    if (required) assert.fail("Container-Runtime fehlt; Integrationstest ist in CI verpflichtend");
    t.skip("Container-Runtime nicht verfügbar; in CI verpflichtend");
    return;
  }
  const { parent, source, git } = repository();
  try {
    // The unmodified fixture must actually demonstrate the bug.
    const baselineEnv = { ...process.env };
    delete baselineEnv.NODE_TEST_CONTEXT;
    const baseline = spawnSync(process.execPath, ["--test", "tests/cart.test.js"], {
      cwd: source, encoding: "utf8", env: baselineEnv,
    });
    assert.equal(baseline.status, 1, "Der Test des ursprünglichen Bugs muss fehlschlagen");
    assert.match(baseline.stdout + baseline.stderr, /AssertionError|ERR_ASSERTION/);
    const sha = git("rev-parse", "HEAD").toString().trim();
    let calls = 0;
    const worker = createWorker({
      clone: localClone(source),
      runtimes: [runtime],
      router: {
        async complete(_prompt, local) {
          assert.equal(local, true);
          calls++;
          return {
            content: JSON.stringify({ before: "item.price, 10)", after: "item.price, 0)" }),
            model: "integration-fixture",
            provider: "fixture",
          };
        },
      },
    });
    const run = start("https://github.com/fixture/cart", false, false);
    run.goal = "cart.js korrigieren";
    run.maxRepairs = 0;
    run.queue = [0, 3];
    while (run.queue.length) await step(run, worker);
    assert.deepEqual(run.artifacts.map((a) => a.sourceFloorId), [0, 3, 9]);
    const [map, patch, verification] = run.artifacts;
    assert.equal(map.content.sha, sha);
    assert.equal(patch.content.sha, sha);
    assert.match(String(patch.content.diff), /item\.price, 0\)/);
    assert.equal(verification.content.sha, sha);
    assert.equal(verification.content.draftId, patch.id);
    assert.equal(verification.content.loopState, "PASSED");
    assert.equal(verification.content.testsPassed, true);
    assert.equal(verification.content.baselineStatus, "FAILED");
    assert.match(String(verification.content.message), /Ausgangstest fehlgeschlagen/);
    assert.equal(verification.content.exitCode, 0);
    assert.equal(calls, 1);
    assert.match(readFileSync(join(source, "src/cart.js"), "utf8"), /item\.price, 10\)/);
    assert.equal(git("status", "--porcelain").toString(), "");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("F03 blockiert, wenn der Repository-Commit nach dem Import geändert wurde", { timeout: 30000 }, async () => {
  const { parent, source, git } = repository();
  try {
    let calls = 0;
    const worker = createWorker({
      clone: localClone(source),
      router: { async complete() { calls++; throw new Error("Modell darf nicht aufgerufen werden"); } },
    });
    const run = start("https://github.com/fixture/cart", false, false);
    run.goal = "cart.js korrigieren";
    run.queue = [0];
    await step(run, worker);
    assert.equal(run.artifacts[0].sourceFloorId, 0);
    writeFileSync(join(source, "src/cart.js"), "export const total = () => 42;\n");
    git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "changed");
    run.queue = [3];
    await step(run, worker);
    assert.equal(run.artifacts.at(-1)?.content.blocked, true);
    assert.match(String(run.artifacts.at(-1)?.content.message), /Repository wurde zwischenzeitlich geändert/);
    assert.equal(calls, 0);
    assert.equal(run.queue.length, 0);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});


test("F09: erfolgreicher Ausgangstest wird nicht als Wirkungsnachweis verkauft", { timeout: 240000 }, async (t) => {
  if (!runtime) {
    if (required) assert.fail("Container-Runtime fehlt");
    return t.skip("Container-Runtime nicht verfügbar; in CI verpflichtend");
  }
  const { parent, source, git } = repository();
  try {
    const file = join(source, "src/cart.js");
    writeFileSync(file, readFileSync(file, "utf8").replace("item.price, 10)", "item.price, 0)"));
    git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixed baseline");
    const worker = createWorker({ clone: localClone(source), runtimes: [runtime], router: {
      async complete() { return { content: JSON.stringify({before: "export function total(items)", after: "export function total(items /* checked */)"}), model: "fixture", provider: "fixture" }; }
    }});
    const r = start("https://github.com/fixture/cart", false, false);
    r.goal = "cart.js"; r.maxRepairs = 0; r.queue = [0, 3];
    while (r.queue.length) await step(r, worker);
    const result = r.artifacts.at(-1)?.content;
    assert.equal(result?.baselineStatus, "PASSED");
    assert.equal(result?.testsPassed, true);
    assert.match(String(result?.message), /Wirkung nicht belegt/);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

test("F09: unbrauchbare Testumgebung blockiert vor dem Patchtest", { timeout: 240000 }, async (t) => {
  if (!runtime) {
    if (required) assert.fail("Container-Runtime fehlt");
    return t.skip("Container-Runtime nicht verfügbar; in CI verpflichtend");
  }
  const { parent, source, git } = repository();
  try {
    const pkg = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
    pkg.scripts.test = "exit 2";
    writeFileSync(join(source, "package.json"), JSON.stringify(pkg));
    git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "broken test environment");
    const worker = createWorker({ clone: localClone(source), runtimes: [runtime], router: {
      async complete() { return { content: JSON.stringify({before: "item.price, 10)", after: "item.price, 0)"}), model: "fixture", provider: "fixture" }; }
    }});
    const r = start("https://github.com/fixture/cart", false, false);
    r.goal = "cart.js"; r.maxRepairs = 0; r.queue = [0, 3];
    while (r.queue.length) await step(r, worker);
    const result = r.artifacts.at(-1)?.content;
    assert.equal(result?.baselineStatus, "UNAVAILABLE");
    assert.equal(result?.reason, "SANDBOX_FAILED");
    assert.equal(result?.testsPassed, false);
    assert.equal(result?.loopState, "STOPPED");
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

test("F03–F09: zwei Dateien, Regression, isolierter Build und Patchtest", {timeout:240000},async t=>{
 if(!runtime){
   if(required)assert.fail("Container erforderlich");
   t.skip("Container-Laufzeit fehlt");return;
 }
 const {parent,source,git}=repository();
 try{
   writeFileSync(join(source,"package.json"),JSON.stringify({type:"module",scripts:{test:"node --test tests/cart.test.js",build:"node --check src/cart.js"}}));
   git("add",".");git("-c","user.name=Fixture","-c","user.email=fixture@example.org","commit","-qm","build");
   const worker=createWorker({clone:localClone(source),runtimes:[runtime],router:{
    async complete(prompt,local){
     assert.ok(local);
     const data=JSON.parse(prompt.slice(prompt.indexOf("{")));
     return {model:"fixture",provider:"fixture",content:JSON.stringify(data.file==="tests/cart.test.js"?
        {before:"});",after:'});\ntest("Einzelpreis",()=>assert.equal(total([{price:8}]),8));'}:
        {before:"item.price, 10)",after:"item.price, 0)"})}
    }
   }});
   const r=start("https://github.com/fixture/cart",false,false);
   r.goal="Repariere src/cart.js und ergänze tests/cart.test.js";r.queue=[0,3];r.maxRepairs=0;
   while(r.queue.length)await step(r,worker);
   const v=r.artifacts.at(-1)!.content;
   assert.equal(v.baselineStatus,"FAILED",String(v.message));
   assert.equal(v.buildStatus,"PASSED",String(v.message));
   assert.equal(v.loopState,"PASSED");assert.equal(v.testsPassed,true);
   assert.equal(git("status","--porcelain").toString(),"");
 }finally{rmSync(parent,{recursive:true,force:true})}
});

test("Eigenständiger Testlauf meldet Fehler und verändert keinen Quellcode", {timeout:150000},async t=>{
 if(!runtime){
   if(required)assert.fail("Container erforderlich");
   t.skip("Container-Laufzeit fehlt");return;
 }
 const {parent,source,git}=repository();
 try{
  const worker=createWorker({clone:localClone(source)});
  const r=start("https://github.com/fixture/cart",false,false);
  r.queue=[0,9];r.operation="TEST";r.expectedSha=git("rev-parse","HEAD").toString().trim();
  while(r.queue.length)await step(r,worker);
  const a=r.artifacts.at(-1)!;
  assert.equal(a.sourceFloorId,9);assert.equal(a.content.loopState,"STOPPED");assert.equal(a.content.exitCode,1);
  assert.equal(r.artifacts.length,2);assert.equal(git("status","--porcelain").toString(),"");
 }finally{rmSync(parent,{recursive:true,force:true})}
});

test("Eigenständiger Build schreibt ausschließlich im isolierten Container", {timeout:150000},async t=>{
 if(!runtime){
   if(required)assert.fail("Container erforderlich");
   t.skip("Container-Laufzeit fehlt");return;
 }
 const {parent,source,git}=repository();
 try{
  writeFileSync(join(source,"package.json"),JSON.stringify({scripts:{build:"echo built > result.txt && test -s result.txt"}}));
  git("add",".");git("-c","user.name=Fixture","-c","user.email=fixture@example.org","commit","-qm","build");
  const worker=createWorker({clone:localClone(source)});
  const r=start("https://github.com/fixture/cart",false,false);
  r.queue=[0,9];r.operation="BUILD";r.expectedSha=git("rev-parse","HEAD").toString().trim();
  while(r.queue.length)await step(r,worker);
  const a=r.artifacts.at(-1)!;
  assert.equal(a.sourceFloorId,9);assert.equal(a.content.loopState,"PASSED",String(a.content.message));assert.equal(a.content.exitCode,0);
  assert.equal(git("status","--porcelain").toString(),"");
 }finally{rmSync(parent,{recursive:true,force:true})}
});
