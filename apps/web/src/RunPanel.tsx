import React,{useEffect,useState} from "react";
import type {Run} from "../../../packages/floor-engine/src/engine.ts";
type Row={trace:string;repo:string;sha?:string;revision:number;time:string;paused:boolean};
export function RunPanel({run,select}:{run?:Run;select:(v:string)=>void}){
 const [rows,list]=useState<Row[]>([]),[error,fail]=useState(""),[busy,lock]=useState(false);
 useEffect(()=>{
   const c=new AbortController();
   fetch("/api/tower/history",{signal:c.signal}).then(async res=>{
     if(!res.ok)throw Error("Verlauf nicht verfügbar");
     const data=await res.json(); if(!c.signal.aborted)list(data);
   }).catch(()=>{if(!c.signal.aborted)fail("Verlauf nicht verfügbar")});
   return ()=>c.abort();
 },[run?.traceId,run?.revision]);
 async function act(action:string,trace:string,revision:number,repo:string){
   lock(true);fail("");
   try{
    const res=await fetch("/api/tower/control",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,trace,revision})});
    if(!res.ok)throw Error((await res.json()).error);
    if(action!=="pause")select(repo);
   }catch(e){fail(String(e))}finally{lock(false)}
 }
 return <details className="history mb-3">
  <summary>Projektverlauf · {rows.length} Läufe</summary>
  {error&&<p role="alert">{error}</p>}
  {run&&!run.demo&&run.queue.length>0&&<button disabled={busy} onClick={()=>act("pause",run.traceId,run.revision,run.githubUrl)}>Lauf nach diesem Schritt abbrechen</button>}
  {!rows.length&&<p>Gespeicherte Serverläufe erscheinen hier.</p>}
  {rows.map(x=><button key={x.trace} disabled={busy||!!run?.queue.length} onClick={()=>act(x.paused?"resume":"open",x.trace,x.revision,x.repo)}>
   {x.repo.replace("https://github.com/","")} · {x.sha?.slice(0,8)||"Import offen"}<br/>
   <small>{new Date(x.time).toLocaleString("de-DE")} · {x.trace.slice(0,8)}</small><br/>
   {x.paused?"Fortsetzen":"Öffnen"}
  </button>)}
 </details>
}
