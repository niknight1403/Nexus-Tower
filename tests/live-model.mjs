import {Router,discoverLocal} from "../packages/llm-router/src/router.ts";
import assert from "node:assert/strict";
const model=await discoverLocal();
assert.ok(model,"Kein lokales Modell gefunden");
for(let i=1;i<=2;i++){
 const reply=await new Router().complete("Return just the number. What is "+(6+i)+" plus 11?",true);
 assert.equal(reply.provider,"ollama"); assert.ok(reply.content.trim());
 console.log("Ollama",model,"Inferenz",i,"Ausgabezeichen",reply.content.length,"Rechenprobe",reply.content.trim()===String(17+i));
}
