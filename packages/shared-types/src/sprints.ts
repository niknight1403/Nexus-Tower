import type { FloorId, FloorStatus } from "./tower.ts";

// Sprints 2-10 own the remaining tower floors. One sprint owns one capability
// module; a floor is served by exactly one sprint so evidence stays traceable.
export type SprintId = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export interface SprintDefinition {
  sprint: SprintId;
  code: string;
  name: string;
  floors: FloorId[];
  capabilities: string[];
}

const f = (ids: number[]) => ids as FloorId[];

export const SPRINTS: readonly SprintDefinition[] = [
  {
    sprint: 2,
    code: "DEEPAGENT",
    name: "DeepAgent",
    floors: f([1, 2, 3, 4, 25, 27, 28]),
    capabilities: ["project_session", "goal_plan", "next_task", "grounded_answer"],
  },
  {
    sprint: 3,
    code: "INTEGRATOR",
    name: "Integrator",
    floors: f([16, 18, 19, 20, 21, 22, 30, 42]),
    capabilities: ["integration_registry", "signed_webhook", "delivery_log"],
  },
  {
    sprint: 4,
    code: "SCHWARM",
    name: "Agentenschwarm",
    floors: f([5, 41, 43, 48]),
    capabilities: ["role_pipeline", "budget", "consensus"],
  },
  {
    sprint: 5,
    code: "OMNIMESH",
    name: "OmniMesh",
    floors: f([6, 7, 8, 14, 26]),
    capabilities: ["capability_catalog", "free_route_plan", "execution_ledger"],
  },
  {
    sprint: 6,
    code: "ENGINEERING",
    name: "AI Engineering",
    floors: f([11, 13, 24, 29]),
    capabilities: ["job_queue", "draft_gate", "version_history"],
  },
  {
    sprint: 7,
    code: "LOOP",
    name: "Loop Engineering",
    floors: f([9, 10, 39, 40]),
    capabilities: ["round_ledger", "repair_budget", "stop_reasons"],
  },
  {
    sprint: 8,
    code: "BUILDFACTORY",
    name: "Build Factory",
    floors: f([17]),
    capabilities: ["step_allowlist", "isolated_run", "artifact_digest"],
  },
  {
    sprint: 9,
    code: "MOBILESTUDIO",
    name: "Mobile Studio",
    floors: f([15]),
    capabilities: ["preflight", "apk_metadata", "device_session"],
  },
  {
    sprint: 10,
    code: "RELEASEENGINE",
    name: "Release Engine",
    floors: f([12, 32, 33, 34, 35, 36, 37, 44, 45, 46, 47]),
    capabilities: ["gate_checks", "manifest", "provenance", "approval"],
  },
] as const;

export function sprintForFloor(floor: number): SprintDefinition | undefined {
  return SPRINTS.find((s) => s.floors.includes(floor as FloorId));
}

export function sprintFloors(): Set<number> {
  return new Set(SPRINTS.flatMap((s) => s.floors as number[]));
}

/** Repository map produced by the scanner in floor E. */
export interface RepoEvidence {
  files: string[];
  dependencies: string[];
  envKeys: string[];
  markers: string[];
  tests: boolean;
  ci: boolean;
  invalidManifests: number;
  sha: string;
  contentChecks?: Record<string, unknown>;
}

export type SprintFindingKind = "GAP" | "EVIDENCE" | "RISK" | "ACTION";

export interface SprintFinding {
  floorId: FloorId;
  kind: SprintFindingKind;
  statement: string;
  evidence: string[];
}

// Sprint 2 - DeepAgent
export type DeepAgentTaskStatus = "OPEN" | "DONE" | "BLOCKED";
export interface DeepAgentTask {
  id: string;
  title: string;
  floorId: FloorId;
  status: DeepAgentTaskStatus;
  reason: string;
  evidence: string[];
}
export interface DeepAgentNote {
  id: string;
  kind: "DECISION" | "FINDING" | "RISK";
  text: string;
  createdAt: string;
}
export interface DeepAgentSession {
  id: string;
  projectId: string;
  goal: string;
  commit: string;
  createdAt: string;
  turn: number;
  tasks: DeepAgentTask[];
  notes: DeepAgentNote[];
}
export interface DeepAgentReply {
  message: string;
  source: "RULE" | "MODEL";
  blocked?: boolean;
  tasks?: DeepAgentTask[];
}

// Sprint 3 - Integrator
export type IntegrationKind =
  | "github"
  | "webhook"
  | "stripe"
  | "digistore24"
  | "mail"
  | "generic";
export type IntegrationStatus = "ACTIVE" | "PAUSED" | "REVOKED";
export interface Integration {
  id: string;
  projectId: string;
  kind: IntegrationKind;
  name: string;
  endpoint: string;
  secretSha256: string;
  scopes: string[];
  status: IntegrationStatus;
  createdAt: string;
  lastEventAt?: string;
}
export interface IntegrationEvent {
  id: string;
  integrationId: string;
  digest: string;
  signatureValid: boolean;
  status: "ACCEPTED" | "REJECTED" | "DUPLICATE";
  receivedAt: string;
}

// Sprint 4 - Agentenschwarm
export type SwarmRole = "STRATEGY" | "DEVELOPMENT" | "SECURITY" | "REVIEW";
export interface SwarmRoleResult {
  role: SwarmRole;
  status: FloorStatus;
  message: string;
  findings: SprintFinding[];
  blocked?: boolean;
}
export interface SwarmRun {
  id: string;
  projectId: string;
  brief: string;
  commit: string;
  budget: number;
  roles: SwarmRoleResult[];
  consensus: number;
  dissent: string[];
  createdAt: string;
}

// Sprint 5 - OmniMesh
export interface MeshCapability {
  provider: string;
  models: string[];
  free: boolean;
  requiresKey: boolean;
  available: boolean;
}
export interface MeshRoute {
  provider: string;
  model: string;
  free: boolean;
  rank: number;
}
export interface MeshPlan {
  planId: string;
  brief: string;
  freeOnly: boolean;
  routes: MeshRoute[];
  rejected: { provider: string; reason: string }[];
}
export interface MeshExecution {
  planId: string;
  route: MeshRoute | null;
  status: "COMPLETED" | "BLOCKED";
  digest: string;
  message: string;
}

// Sprint 6 - AI Engineering
export type EngineeringJobStatus =
  | "QUEUED"
  | "DRAFT"
  | "VERIFIED"
  | "BLOCKED"
  | "FAILED";
export interface EngineeringDraft {
  id: string;
  version: number;
  file: string;
  diff: string;
  checksumSha256: string;
  syntaxOk: boolean;
  secretFree: boolean;
  createdAt: string;
}
export interface EngineeringGate {
  applyAllowed: boolean;
  reasons: string[];
}
export interface EngineeringJob {
  id: string;
  projectId: string;
  brief: string;
  commit: string;
  status: EngineeringJobStatus;
  drafts: EngineeringDraft[];
  gate: EngineeringGate;
  createdAt: string;
}

// Sprint 7 - Loop Engineering
export type LoopState = "VERIFY" | "REPAIR" | "PASSED" | "STOPPED";
export interface LoopRound {
  round: number;
  floorId: FloorId;
  state: LoopState;
  reason?: string;
  message: string;
  at: string;
}
export interface LoopRecord {
  jobId: string;
  budget: number;
  used: number;
  rounds: LoopRound[];
  stopped?: string;
}

// Sprint 8 - Build Factory
export type BuildStepName = "CHECK" | "TEST" | "BUILD";
export type BuildJobStatus = "QUEUED" | "RUNNING" | "PASSED" | "FAILED" | "BLOCKED";
export interface BuildArtifact {
  name: string;
  bytes: number;
  sha256: string;
}
export interface BuildStepResult {
  step: BuildStepName;
  command: string;
  exitCode: number | null;
  passed: boolean;
  durationMs: number;
  outputDigest: string;
}
export interface BuildJob {
  id: string;
  projectId: string;
  commit: string;
  runtime: "none" | "docker" | "podman";
  networkAllowed: false;
  status: BuildJobStatus;
  steps: BuildStepResult[];
  artifacts: BuildArtifact[];
  startedAt: string;
  finishedAt?: string;
}

// Sprint 9 - Mobile Studio
export interface MobilePreflight {
  packageName: string;
  versionCode: number;
  versionName: string;
  keystoreExternal: boolean;
  jdk: string | null;
  androidSdk: string | null;
  ready: boolean;
  blockers: string[];
}
export interface MobileBuild {
  id: string;
  projectId: string;
  packageName: string;
  versionCode: number;
  versionName: string;
  apkSha256: string;
  preflight: MobilePreflight;
  status: BuildJobStatus;
  deviceSessions: number;
  createdAt: string;
}

// Sprint 10 - Release Engine
export type ReleaseCheckKind =
  | "BUILD"
  | "TESTS"
  | "SECURITY"
  | "MOBILE"
  | "PRIVACY"
  | "ROLLBACK"
  | "COMMERCE";
export interface ReleaseCheck {
  kind: ReleaseCheckKind;
  status: "PASS" | "FAIL" | "UNKNOWN";
  evidence: string;
}
export type ReleaseGate = "OPEN" | "LOCKED" | "APPROVED";
export interface ReleaseRecord {
  id: string;
  projectId: string;
  version: string;
  commit: string;
  checks: ReleaseCheck[];
  gate: ReleaseGate;
  manifestSha256: string;
  provenance: string;
  approvedBy?: string;
  createdAt: string;
}
