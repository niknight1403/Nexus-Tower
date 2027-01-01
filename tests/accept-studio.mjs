import {chromium} from "playwright-core";
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const b=await chromium.launch({executablePath:process.env.CHROME||"/usr/bin/chromium",args:["--no-sandbox"]});
const ask="Gebe mir einen angepassten promt für mein Github Repositery Projekt nexus-Tower analysiere den aktuellen Stand und gebe mir dann den promt";
try{
 for(const width of [360,390,412,430,768,1280,1440]){
  const page=await b.newPage({viewport:{width,height:({360:800,412:915,768:1024,1440:900})[width]||844}});
  page.setDefaultTimeout(12000);
  const post=[],errors=[];
  page.on("pageerror",e=>errors.push(String(e)));
  page.on("request",r=>{if(r.method()!=="GET")post.push(r.url())});
  await page.route("https://api.github.com/**",async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    const sha="a".repeat(40),tree="b".repeat(40);
    const json=path.endsWith("/commits/main")?{sha,commit:{tree:{sha:tree}}}:
      path.includes("/git/trees/")?{sha:tree,truncated:false,tree:["package-lock.json","apps/web/src/main.tsx","apps/api/src/server.ts","tests/context.ts"].map(path=>({path,type:"blob"}))}:
      path.endsWith("/runs")?{workflow_runs:[{head_sha:sha,head_branch:"main",conclusion:"failure",status:"completed"}]}:{default_branch:"main",archived:false,language:"TypeScript"};
    await route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
  });
  await page.goto(width===1280?"http://127.0.0.1:4330/":pathToFileURL("dist/NexusTower.html").href);
  await page.getByRole("button",{name:"Entwicklungsstudio"}).click();
  const task=page.getByLabel("DeepAgent Auftrag");
  await task.fill(ask);
  await page.getByText("Auftrag senden").click();
  const prompt=page.locator(".studio section textarea");
  await prompt.waitFor();
  assert.match(await prompt.inputValue(),/apps\/api\/src\/server.ts/);
  assert.match(await prompt.inputValue(),/failure/);
  assert.match(await prompt.inputValue(),/Keine Änderungen/);
  assert.equal(await page.getByText(/F03 mit diesem Auftrag/).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
  await task.fill("Erstelle einen Testplan für dieses Projekt");
  await page.getByText("Auftrag senden").click();
  await page.getByText("Testplan erstellt.",{exact:false}).waitFor();
  assert.match(await prompt.inputValue(),/^Testplan/);
  if(width===1280){
   for(const [command,label] of [["Tests ausführen","Tests im Container starten"],["Build starten","Build im Container starten"]]){
    await task.fill(command);
    await page.getByText("Auftrag senden").click();
    await page.getByText(label,{exact:true}).waitFor();
    assert.equal(await page.getByText(/F03 mit diesem Auftrag/).count(),0);
   }
  }
  await page.getByLabel("Öffentliche GitHub-URL").fill("https://github.com/example/other");
  assert.equal(await prompt.count(),0);
  assert.deepEqual(errors,[]);assert.deepEqual(post,[]);
  console.log("PASS",width,"Originalauftrag, Testplan, Projektwechsel, keine POSTs (GitHub-Fixture)");
  await page.close();
 }
}finally{await b.close()}
