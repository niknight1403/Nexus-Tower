import {detectRuntime} from "./buildFactory.ts";
import {discoverLocal} from "../../../packages/llm-router/src/router.ts";
import {inspectMesh,runSmithy} from "./swarm.ts";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
const exec=promisify(execFile);
async function installed(binary:string){
 try{return (await exec(binary,["--version"],{timeout:3000,maxBuffer:16384})).stdout.trim().split("\n")[0].slice(0,100)}
 catch{return "nicht verfügbar"}
}
export async function toolCheck(){
 const [model,runtime,git,python,mesh,smithy]=await Promise.all([
 discoverLocal(),detectRuntime(),installed("git"),installed("python3"),inspectMesh(),
 process.env.NEXUS_SMITHY_ENABLED==="1"?runSmithy("inventory").then(()=>"Inventur ausgeführt").catch(()=>"Inventur fehlgeschlagen"):"deaktiviert"]);
 let sandbox="Laufzeit oder node:22-alpine fehlt";
 if(runtime!=="none"){
   sandbox=await exec(runtime,["image","inspect","node:22-alpine"],{timeout:5000}).then(()=>runtime+" · Testimage vorhanden").catch(()=>runtime+" · Testimage fehlt");
 }
 return [
 ["Git",git,"lokal lesen"],["Python",python,"Dateibaum prüfen"],
 ["Ollama",model?"Modell gefunden · "+model:"kein Modell gefunden","lokale Entwürfe"],
 ["F09",sandbox,"ohne Netzwerk"],["OmniMesh / Free Route Hunter",mesh,"externe Anfrage nur nach Freigabe"],
 ["Schmiede",smithy,"festgelegtes Verzeichnis"],["F46","gesperrt","keine Veröffentlichung"]
 ].map(([tool,state,permission])=>({tool,state,permission}));
}
