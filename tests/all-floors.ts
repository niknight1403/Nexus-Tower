import {signals} from "../packages/floor-engine/src/audit.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { start, step, floors, executableFloors } from "../packages/floor-engine/src/engine.ts";
import type { FloorId } from "../packages/shared-types/src/tower.ts";

test("Alle 51 Etagen: implementiert oder ausdrücklich blockiert", async t => {
  for (const f of floors) await t.test(`${f.code} ${f.name}`, async () => {
    const r = start("https://github.com/example/project",false,false);
    r.queue = [f.floorId];
    r.artifacts.push({projectId:r.projectId,id:crypto.randomUUID(),version:1,sourceFloorId:0,artifactType:"fixture",createdAt:new Date().toISOString(),checksumSha256:"fixture",content:{tests:true,ci:true,markers:[],files:[],dependencies:[]}});
    if (f.floorId === 50) r.proposals.push({id:"p",title:"Fixture",summary:"Test",kind:"TARGETED_PATCH",confidence:0.5,effortScore:20,expectedRoiScore:10,status:"APPROVED"});
    let called=false;
    await step(r,async () => {called=true; return {message:"Test-Fixture"};});
    const event=r.events[0];
    assert.equal(event.sourceFloor,f.floorId);
    assert.ok(typeof event.message === 'string' && event.message.length > 0);
    if (signals[f.floorId]) {assert.equal(called,false);assert.equal(event.status,"SUCCESS");assert.match(event.message,/Namensprüfung/);} else if (!executableFloors.has(f.floorId)) {
      assert.equal(event.status,"BLOCKED"); assert.equal(called,false); assert.match(event.message,/nicht implementiert/); assert.equal(r.queue.length,0);
    } else if (f.floorId === 46) { assert.equal(event.status,"BLOCKED"); assert.match(event.message,/Release gesperrt/); }
    else if ([3,5,9,10,50].includes(f.floorId)) assert.equal(event.status,"BLOCKED");
    else assert.equal(event.status,"SUCCESS");
    assert.equal(r.artifacts.at(-1)?.sourceFloorId,f.floorId);
  });
});
test("Nicht existierende Demo-Testworker melden nicht irrtümlich Erfolg",async () => {
 for (const i of [9,10]) { const r=start('',true,true);r.queue=[i as FloorId];await step(r);assert.equal(r.events[0].status,'BLOCKED'); }
});
