export type MissionClusterId = "develop" | "analyze" | "agents" | "innovate";

export interface MissionClusterSpec {
  id: MissionClusterId;
  title: string;
  shortTitle: string;
  subtitle: string;
  accent: string;
  representativeFloorId: number;
  floorIds: readonly number[];
  side: "left" | "right";
  topPct: number;
  anchorY: number;
}

/**
 * Maps all 51 real floors in packages/floor-engine/src/floors.json into 4 clear
 * mission clusters so users can orient themselves immediately without losing any
 * underlying floor definition. F46 remains strictly locked inside "analyze".
 */
export const MISSION_CLUSTERS: readonly MissionClusterSpec[] = [
  {
    id: "develop",
    title: "Weiterentwicklung",
    shortTitle: "Weiterentwicklung",
    subtitle: "Code, Architektur, Features",
    accent: "#38bdf8",
    representativeFloorId: 3,
    floorIds: [0, 3, 6, 7, 8, 14, 15, 23, 26, 27, 30],
    side: "left",
    topPct: 20,
    anchorY: 146,
  },
  {
    id: "analyze",
    title: "Verbesserungen & Analyse",
    shortTitle: "Verbesserungen",
    subtitle: "Bugs, Tests, Sicherheit, UX",
    accent: "#2dd4bf",
    representativeFloorId: 9,
    floorIds: [2, 9, 10, 11, 12, 13, 20, 22, 29, 46, 47, 48],
    side: "right",
    topPct: 33,
    anchorY: 192,
  },
  {
    id: "agents",
    title: "Stärkere Projekte & Agenten",
    shortTitle: "Agenten & CI",
    subtitle: "Automatisierung, CI/CD, Orga",
    accent: "#8b5cf6",
    representativeFloorId: 5,
    floorIds: [5, 16, 17, 18, 19, 21, 41, 49, 50],
    side: "left",
    topPct: 54,
    anchorY: 256,
  },
  {
    id: "innovate",
    title: "Innovationen",
    shortTitle: "Innovationen",
    subtitle: "Produktideen, KI, nächster Schritt",
    accent: "#a78bfa",
    representativeFloorId: 4,
    floorIds: [1, 4, 24, 25, 28, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 42, 43, 44, 45],
    side: "right",
    topPct: 67,
    anchorY: 300,
  },
] as const;

export function clusterForFloor(floorId: number): MissionClusterSpec | undefined {
  return MISSION_CLUSTERS.find((c) => c.floorIds.includes(floorId));
}

export type FloorAnalysisStatus = "READY" | "FINDING" | "LOCKED" | "OPEN";

export interface FloorAnalysis {
  floorId: number;
  code: string;
  name: string;
  clusterId: MissionClusterId;
  status: FloorAnalysisStatus;
  summary: string;
  findings: string[];
  files: string[];
  nextSteps: string[];
  matchedCount: number;
  checkedCount: number;
}

export interface MissionClusterReport {
  id: MissionClusterId;
  title: string;
  subtitle: string;
  accent: string;
  representativeFloorId: number;
  floorCount: number;
  readyCount: number;
  findingCount: number;
  lockedCount: number;
  highlights: string[];
  keyFiles: string[];
  nextSteps: string[];
  floorIds: number[];
}

export interface ImportedRepoMetadata {
  description: string | null;
  language: string | null;
  defaultBranch: string;
  archived: boolean;
  stars: number;
  openIssues: number;
  license: string | null;
  htmlUrl: string;
  isPrivate: boolean;
}

export interface ImportedProjectSnapshot {
  repo: string;
  owner: string;
  name: string;
  branch: string;
  commitSha: string;
  treeSha: string;
  importedAt: string;
  focusNote: string;
  metadata: ImportedRepoMetadata;
  filesCount: number;
  treeTruncated: boolean;
  samplePaths: string[];
  readmeExcerpt: string;
  keyFiles: Array<{ path: string; summary: string }>;
  clusters: MissionClusterReport[];
  floors: Record<number, FloorAnalysis>;
  source: "github-api" | "offline-browser";
}

export interface CloudWorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  branch: string;
  sha: string;
  htmlUrl: string;
  event: string;
  createdAt: string;
}

export interface CloudCheckItem {
  id: string;
  label: string;
  status: "ok" | "warn" | "info";
  detail: string;
}

export interface CloudAnalysisReport {
  repo: string | null;
  branch: string | null;
  checkedAt: string;
  durationMs: number;
  mode: "read-only";
  checks: CloudCheckItem[];
}

export interface CloudComputerStatus {
  repo: string | null;
  branch: string | null;
  checkedAt: string;
  codespaces: {
    status: "live" | "needs-repo";
    connected: boolean;
    tokenConfigured: boolean;
    launchUrl: string | null;
    startAllowed?: boolean;
    quotaSummary: string;
    items: CloudCodespaceItem[];
    note: string;
  };
  actions: {
    status: "live" | "needs-repo" | "empty" | "unavailable";
    tokenConfigured: boolean;
    runsUrl: string | null;
    runs: CloudWorkflowRun[];
    note: string;
  };
  analysisWorker: {
    status: "live";
    mode: "read-only";
    lastReport: CloudAnalysisReport | null;
    note: string;
  };
  sandboxAdapter: {
    status: "optional_unconfigured" | "configured";
    provider: string | null;
    label: string;
    supportedProviders: readonly string[];
    note: string;
  };
}

export interface SelectableRepo {
  fullName: string;
  name: string;
  description: string | null;
  language: string | null;
  visibility: "public" | "private";
  defaultBranch: string | null;
  updatedAt: string | null;
  archived: boolean;
  fork: boolean;
}

export interface RepoListResponse {
  owner: string;
  repos: SelectableRepo[];
  source: "github-api" | "github-html" | "offline-browser";
  tokenConfigured: boolean;
  cached: boolean;
  fetchedAt: string;
  note?: string;
}

export interface CloudCodespaceItem {
  name: string;
  displayName: string;
  repository: string | null;
  state: string;
  machine: string | null;
  webUrl: string | null;
  createdAt: string | null;
}
