import {test} from "node:test";
import assert from "node:assert/strict";
import {deviceGuard} from "../apps/api/src/device.ts";
test("USB: fehlende, abgelaufene und verfälschte Cookies ablehnen",()=>{
 const key="b".repeat(64),env={NEXUS_DEVICE_TOKEN:key};
 const allow=deviceGuard(env);
 assert.equal(env.NEXUS_DEVICE_TOKEN,undefined);
 for(const header of [undefined,"","nexus_device="+"c".repeat(64),"nexus_device="+key+"x","old_nexus_device="+key])assert.equal(allow(header),false);
 assert.ok(allow("example=1; nexus_device="+key));
 assert.throws(()=>deviceGuard({NEXUS_DEVICE_TOKEN:""}));
 assert.ok(deviceGuard({})());
});
import {chooseLocal} from "../packages/llm-router/src/router.ts";
test("Modellauswahl beachtet explizite Vorgaben und überspringt Embeddings",()=>{
 assert.equal(chooseLocal(["nomic-embed-text","nexuslocal:latest"]),"nexuslocal:latest");
 assert.equal(chooseLocal(["model","test-coder:7b"]),"test-coder:7b");
 assert.equal(chooseLocal(["model","test-coder:7b"],"model"),"model");
 assert.equal(chooseLocal(["model"],"unavailable"),undefined);
 assert.equal(chooseLocal(["text-embedding:latest"]),undefined);
});
