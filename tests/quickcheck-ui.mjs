import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const b=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/chromium',args:['--no-sandbox']});
const commit='a'.repeat(40),tree='b'.repeat(40),other='c'.repeat(40);
try{
 const page=await b.newPage({viewport:{width:390,height:844}});
 const calls=[];
 await page.route('https://api.github.com/repos/**',async route=>{
  const u=new URL(route.request().url());calls.push(u.pathname);
  let body;
  if(u.pathname.endsWith('/commits/main'))body={sha:commit,commit:{tree:{sha:tree}}};
  else if(u.pathname.endsWith('/git/trees/'+tree))body={sha:tree,truncated:false,tree:[{type:'blob',path:'README.md'}]};
  else if(u.pathname.endsWith('/actions/runs')){
   assert.equal(u.searchParams.get('head_sha'),commit);assert.equal(u.searchParams.get('branch'),'main');
   body={workflow_runs:[{head_sha:other,head_branch:'main',status:'completed',conclusion:'success'},{head_sha:commit,head_branch:'main',status:'completed',conclusion:'failure'}]};
  }else if(u.pathname.endsWith('/repos/niknight1403/Nexus-Tower'))body={default_branch:'main',archived:false,language:'TypeScript'};
  else return route.abort();
  await route.fulfill({json:body,headers:{'access-control-allow-origin':'*'}});
 });
 await page.goto(pathToFileURL('dist/NexusTower.html').href);
 await page.getByRole('button',{name:'Entwicklungsstudio'}).click();
 await page.getByRole('button',{name:'Schnellprüfung starten ↗'}).click();
 await page.getByText('Commit aaaaaaaa · Baum bbbbbbbb',{exact:true}).waitFor();
 await page.getByText('CI zum geprüften Commit: completed · failure · main.',{exact:true}).waitFor();
 assert.equal(await page.getByText('CI zum geprüften Commit: completed · success · main.',{exact:true}).count(),0);
 assert.equal(calls.length,4);
 console.log('PASS real mobile Chromium QuickCheck with controlled GitHub HTTP fixture: exact commit failure, foreign green ignored.');
}finally{await b.close()}
