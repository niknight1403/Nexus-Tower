type Range<N extends number, A extends number[] = []> = A["length"] extends N
  ? A[number]
  : Range<N, [...A, A["length"]]>;
export type FloorId = Range<51>;
export type FloorStatus =
  "IDLE" | "QUEUED" | "RUNNING" | "BLOCKED" | "FAILED" | "SUCCESS";
export interface FloorDefinition {
  floorId: FloorId;
  code: string;
  name: string;
  cluster: string;
  agentRole: string;
  allowedTools: string[];
  roiWeight: number;
  policyVersion: number;
  systemPrompt: string;
  inputSchema: object;
  outputSchema: object;
  status: FloorStatus;
}
export interface FloorRunContext {
  projectId: string;
  traceId: string;
  githubUrl: string;
  autopilot: boolean;
  demo: boolean;
}
export interface ProjectArtifact {
  sourceFloorId: FloorId;
  artifactType: string;
  content: Record<string, unknown>;
  checksumSha256: string;
  version: number;
  projectId: string;
  id: string;
  createdAt: string;
}
export interface SwarmProposal {
  id: string;
  title: string;
  kind: "TARGETED_PATCH" | "NEW_PRODUCT" | "ARCHITECTURE_PIVOT";
  summary: string;
  expectedRoiScore: number;
  confidence: number;
  effortScore: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
}
export interface ApexDecision {
  id: string;
  proposalId: string;
  rationale: string;
  targetFloors: FloorId[];
  status: SwarmProposal["status"];
  requiresApproval: boolean;
  decisionType: "DELEGATE_PIPELINE";
  snapshot: string[];
}
export interface TowerEventEnvelope {
  eventId: string;
  traceId: string;
  sourceFloor: FloorId;
  targetFloor: FloorId | null;
  status: FloorStatus;
  message: string;
  timestamp: string;
}
