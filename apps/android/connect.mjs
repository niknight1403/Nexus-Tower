// Run from the project root. Only one authorized USB device is supported.
import {spawn,execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {once} from "node:events";
import {setTimeout as delay} from "node:timers/promises";
const port="4331", socket="tcp:"+port, session=randomBytes(32).toString("hex");
const adb=(...args)=>execFileSync("adb",args,{timeout:15000,stdio:["ignore","pipe","pipe"]}).toString().trim();
if(adb("get-state")!=="device")throw Error("Genau ein autorisiertes Android-Gerät verbinden.");
const server=spawn(process.execPath,["apps/api/src/server.ts"],{
 env:{...process.env,PORT:port,NEXUS_DEVICE_TOKEN:session},stdio:"inherit"
});
let connected=false;
function stop(){
 if(connected){connected=false;try{adb("reverse","--remove",socket)}catch{}}
 server.kill();
}
process.once("SIGINT",stop);process.once("SIGTERM",stop);
try {
 let ready=false;
 for(let i=0;i<120&&server.exitCode===null;i++){
   try{
     const url="http://127.0.0.1:"+port+"/api/tower/capabilities";
     const denied=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(1000)});
     if(denied.status!==401)throw Error("USB-Port belegt");
     const res=await fetch(url,{redirect:"error",headers:{Cookie:"nexus_device="+session},signal:AbortSignal.timeout(1000)});
     if(res.ok&&(await res.json()).server===true){ready=true;break}
   }catch{}
   await delay(500);
 }
 if(!ready)throw Error("USB-Server nicht verfügbar. Server und Port 4331 prüfen.");
 adb("reverse","--no-rebind",socket,socket);connected=true;
 // Do not log adb's arguments or stdout, including on failure.
 try {
 const out=adb("shell","am","start","-S","-n","de.niknight.nexustower.preview052/de.niknight.nexustower.MainActivity","--es","nexus_session",session);
 if(out.includes("Error"))throw Error();
 }catch{throw Error("NexusTower Preview konnte nicht gestartet werden. APK prüfen.")}
 console.log("USB-Sitzung aktiv. Strg+C beendet die Verbindung.");
 if(server.exitCode===null)await once(server,"exit");
}finally{stop()}
