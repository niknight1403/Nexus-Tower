import {log,type Run} from "../../../packages/floor-engine/src/engine.ts";
export function control(source:Run,action:string,revision:number) {
  if(source.revision!==revision||source.demo)throw Error("Veralteter Stand");
  const r=structuredClone(source);
  if(action==="pause"&&r.queue.length){
    r.paused=r.queue.splice(0);
    log(r,r.paused[0],"BLOCKED","Lauf angehalten. Der nächste Schritt ist gespeichert.");
  }else if(action==="resume"&&r.paused?.length&&!r.queue.length){
    r.queue=r.paused;
    delete r.paused;
    log(r,r.queue[0],"QUEUED","Vom Checkpoint fortgesetzt");
  }else if(action==="open"&&!r.queue.length&&!r.paused){
    log(r,0,"IDLE","Gespeicherten Lauf geöffnet");
  }else throw Error("Ungültiger Übergang");
  return r;
}
