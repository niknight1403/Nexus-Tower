import type { Run, Output } from "../../../packages/floor-engine/src/engine.ts";
import {candidates} from "./engineering.ts";
import {evidence} from "./sprintCommon.ts";
import { deepAgentFloor } from "./deepAgent.ts";
import { integratorFloor } from "./integrator.ts";
import { swarmFloor } from "./agentSwarm.ts";
import { meshFloor } from "./omniMesh.ts";
import { engineeringFloor } from "./engineeringJobs.ts";
import { loopFloor } from "./loopTelemetry.ts";
import { buildFactoryFloor } from "./buildFactory.ts";
import { mobileStudioFloor } from "./mobileStudio.ts";
import { releaseFloor } from "./releaseEngine.ts";

/**
 * Sprint 2-10 floor handlers. Each handler reads only the scanned repository
 * evidence of the current run, so a floor can never report on another project.
 */
const handlers: Record<number, (r: Run) => Output> = {
  1: (r) => deepAgentFloor(1, r.goal ?? "", r.artifacts[0]?.content),
  2: (r) => {
    const data=evidence(r.artifacts[0]?.content);
    return {...deepAgentFloor(2,r.goal??"",data),plan:candidates(data.files,data.markers,r.goal??"")};
  },
  4: (r) => deepAgentFloor(4, r.goal ?? "", r.artifacts[0]?.content),
  25: (r) => deepAgentFloor(25, r.goal ?? "", r.artifacts[0]?.content),
  27: (r) => deepAgentFloor(27, r.goal ?? "", r.artifacts[0]?.content),
  28: (r) => deepAgentFloor(28, r.goal ?? "", r.artifacts[0]?.content),
  16: (r) => integratorFloor(16, r.artifacts[0]?.content),
  18: (r) => integratorFloor(18, r.artifacts[0]?.content),
  19: (r) => integratorFloor(19, r.artifacts[0]?.content),
  20: (r) => integratorFloor(20, r.artifacts[0]?.content),
  21: (r) => integratorFloor(21, r.artifacts[0]?.content),
  22: (r) => integratorFloor(22, r.artifacts[0]?.content),
  30: (r) => integratorFloor(30, r.artifacts[0]?.content),
  42: (r) => integratorFloor(42, r.artifacts[0]?.content),
  5: (r) => swarmFloor(5, r.goal ?? "", r.artifacts[0]?.content),
  41: (r) => swarmFloor(41, r.goal ?? "", r.artifacts[0]?.content),
  43: (r) => swarmFloor(43, r.goal ?? "", r.artifacts[0]?.content),
  48: (r) => swarmFloor(48, r.goal ?? "", r.artifacts[0]?.content),
  6: (r) => meshFloor(6, r.artifacts[0]?.content),
  7: (r) => meshFloor(7, r.artifacts[0]?.content),
  8: (r) => meshFloor(8, r.artifacts[0]?.content),
  14: (r) => meshFloor(14, r.artifacts[0]?.content),
  26: (r) => meshFloor(26, r.artifacts[0]?.content),
  11: (r) => engineeringFloor(11, r.artifacts[0]?.content),
  13: (r) => engineeringFloor(13, r.artifacts[0]?.content),
  24: (r) => engineeringFloor(24, r.artifacts[0]?.content),
  29: (r) => engineeringFloor(29, r.artifacts[0]?.content),
  39: (r) => loopFloor(39, r.artifacts[0]?.content),
  40: (r) => loopFloor(40, r.artifacts[0]?.content),
  // Floors 3, 9 and 10 are intentionally absent: they run the real patch and
  // verify/repair workers, and the sprint modules serve them through their APIs.
  17: (r) => buildFactoryFloor(17, r.artifacts[0]?.content),
  15: (r) => mobileStudioFloor(15, r.artifacts[0]?.content),
  12: (r) => releaseFloor(12, r.artifacts[0]?.content),
  32: (r) => releaseFloor(32, r.artifacts[0]?.content),
  33: (r) => releaseFloor(33, r.artifacts[0]?.content),
  34: (r) => releaseFloor(34, r.artifacts[0]?.content),
  35: (r) => releaseFloor(35, r.artifacts[0]?.content),
  36: (r) => releaseFloor(36, r.artifacts[0]?.content),
  37: (r) => releaseFloor(37, r.artifacts[0]?.content),
  44: (r) => releaseFloor(44, r.artifacts[0]?.content),
  45: (r) => releaseFloor(45, r.artifacts[0]?.content),
  46: (r) => releaseFloor(46, r.artifacts[0]?.content),
  47: (r) => releaseFloor(47, r.artifacts[0]?.content),
};

export function sprintFloorHandler(floorId: number) {
  return handlers[floorId];
}

export function registerSprintFloors(
  register: (floorId: number, handler: (r: Run) => Promise<Output>) => void,
) {
  for (const [floorId, handler] of Object.entries(handlers))
    register(Number(floorId), async (r: Run) => handler(r));
  return Object.keys(handlers).length;
}

export const sprintFloorCount = Object.keys(handlers).length;
