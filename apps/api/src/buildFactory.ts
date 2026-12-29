import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile,realpath,stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { FloorId } from "../../../packages/shared-types/src/tower.ts";
import type {
  BuildArtifact,
  BuildJob,
  BuildJobStatus,
  BuildStepName,
  BuildStepResult,
  SprintFinding,
} from "../../../packages/shared-types/src/sprints.ts";
import { evidence, finding, matches, report } from "./sprintCommon.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;
const exec = promisify(execFile);

/** The step allowlist is fixed in code; a request cannot name its own command. */
export const STEPS: Record<BuildStepName, string[]> = {
  CHECK: ["run", "check"],
  TEST: ["test"],
  BUILD: ["run", "build"],
};
const MAX_STEPS = 3;
const STEP_TIMEOUT_MS = 300000;
const MAX_OUTPUT = 500000;

export function parseSteps(value: unknown): BuildStepName[] {
  if (value === undefined) return ["CHECK", "TEST", "BUILD"];
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_STEPS)
    throw Error("SCHRITTE_UNGUELTIG");
  const steps = value.map((s) => String(s).toUpperCase());
  if (steps.some((s) => !(s in STEPS)) || new Set(steps).size !== steps.length)
    throw Error("SCHRITTE_UNGUELTIG");
  return steps as BuildStepName[];
}

export async function detectRuntime(
  probe: (runtime: "podman" | "docker") => Promise<boolean> = async (runtime) => {
    try {
      await exec(runtime, ["info"], { timeout: 5000 });
      await exec(runtime, ["image","inspect","node:22-alpine"], {timeout:5000});
      return true;
    } catch {
      return false;
    }
  },
) {
  for (const runtime of ["docker", "podman"] as const)
    if (await probe(runtime)) return runtime;
  return "none" as const;
}

/** Environment handed to a build step: no tokens, no credentials, no config. */
export function cleanEnv(home: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: home,
    CI: "1",
    NODE_ENV: "test",
    npm_config_offline: "true",
    npm_config_audit: "false",
    npm_config_fund: "false",
    GIT_TERMINAL_PROMPT: "0",
  };
}

export function artifactDigest(content: string | Buffer) {
  return createHash("sha256").update(content).digest("hex");
}

/**
 * A build job runs only the allowlisted npm scripts in the given directory.
 * Missing test scripts, non-zero exits and timeouts all end as FAILED; nothing
 * is retried automatically and no result is upgraded to a pass.
 */
export async function runBuildJob(input: {
  projectId: string;
  cwd: string;
  commit: string;
  steps?: unknown;
  runtime?: "none" | "docker" | "podman";
  artifacts?: string[];
  run?: (
    args: string[],
    cwd: string,
  ) => Promise<{ code: number | null; stdout: string; stderr: string }>;
}): Promise<BuildJob> {
  const steps = parseSteps(input.steps);
  const cwd = resolve(input.cwd);
  if (!isAbsolute(cwd)) throw Error("ARBEITSVERZEICHNIS_UNGUELTIG");
  const job: BuildJob = {
    id: crypto.randomUUID(),
    projectId: input.projectId,
    commit: input.commit,
    runtime: input.runtime ?? "none",
    networkAllowed: false,
    status: "RUNNING",
    steps: [],
    artifacts: [],
    startedAt: new Date().toISOString(),
  };
  const run =
    input.run ??
    (async (args: string[], dir: string) => {
      const runtime=job.runtime;
      if(runtime!=="docker"&&runtime!=="podman")throw Error("CONTAINER_FEHLT");
      const name="nexus-build-"+crypto.randomUUID();
      try {
        const result = await exec(runtime, [
          "run","--rm","--pull=never","--name",name,"--network=none",
          "--read-only","--user=65534:65534","--cap-drop=ALL","--security-opt=no-new-privileges",
          "--pids-limit=100","--memory=512m","--cpus=1","--tmpfs","/tmp:size=128m",
          "-v",dir+":/src:ro","-w","/src","node:22-alpine","sh","-ec",
          'cp -R /src/. /tmp/work && cd /tmp/work && export HOME=/tmp && exec npm "$@"',"npm",...args
        ], {
          timeout: STEP_TIMEOUT_MS,
          maxBuffer: MAX_OUTPUT,
        });
        return { code: 0, stdout: result.stdout, stderr: result.stderr };
      } catch (error) {
        const e = error as { code?: number; stdout?: string; stderr?: string };
        return {
          code: typeof e.code === "number" ? e.code : null,
          stdout: String(e.stdout ?? ""),
          stderr: String(e.stderr ?? ""),
        };
      } finally {
        await exec(runtime,["rm","-f",name],{timeout:5000}).catch(()=>{});
      }
    });

  for (const step of steps) {
    const started = Date.now();
    const args = [...STEPS[step]];
    const result = await run(args, cwd);
    const passed = result.code === 0;
    const stepResult: BuildStepResult = {
      step,
      command: "npm " + args.join(" "),
      exitCode: result.code,
      passed,
      durationMs: Date.now() - started,
      outputDigest: artifactDigest(result.stdout + result.stderr),
    };
    job.steps.push(stepResult);
    if (!passed) {
      job.status = "FAILED";
      job.finishedAt = new Date().toISOString();
      return job;
    }
  }
  for (const name of input.artifacts ?? []) {
    if (!/^[\w./-]{1,120}$/.test(name) || name.includes("..")) continue;
    try {
      const file=join(cwd,name);
      if(await realpath(file)!==file||(await stat(file)).size>50000000)continue;
      const content = await readFile(file);
      const artifact: BuildArtifact = {
        name,
        bytes: content.byteLength,
        sha256: artifactDigest(content),
      };
      job.artifacts.push(artifact);
    } catch {
      continue;
    }
  }
  job.status = "PASSED";
  job.finishedAt = new Date().toISOString();
  return job;
}

export function buildEvidence(job: BuildJob) {
  return {
    passed: job.status === "PASSED",
    steps: job.steps.map((s) => s.step + "=" + (s.passed ? "PASS" : "FAIL")),
    artifacts: job.artifacts.map((a) => a.name + ":" + a.sha256.slice(0, 12)),
    commit: job.commit,
  };
}

export async function saveJob(q: Query, job: BuildJob) {
  await q(
    "insert into build_jobs(id,project_id,commit,status,state) values($1,$2,$3,$4,$5) on conflict(id) do update set status=excluded.status,state=excluded.state",
    job.id,
    job.projectId,
    job.commit,
    job.status,
    JSON.stringify(job),
  );
  return job;
}

export async function listJobs(q: Query, projectId: string) {
  const rows = await q(
    "select state from build_jobs where project_id=$1 order by created_at desc limit 20",
    projectId,
  );
  return rows.map((r) => r.state as BuildJob);
}

export const statusOf = (job: BuildJob): BuildJobStatus => job.status;

// ---- Floor 17 (CI/CD pipelines) ----------------------------------------------------

export function buildFactoryFloor(_floorId: number, source: unknown) {
  const map = evidence(source);
  const out: SprintFinding[] = [];
  const push = (kind: SprintFinding["kind"], statement: string, ev: string[] = []) =>
    out.push(finding(17 as FloorId, kind, statement, ev));
  const workflows = matches(map, /^\.github\/workflows\//i, 8);
  push(
    workflows.length ? "EVIDENCE" : "GAP",
    workflows.length ? workflows.length + " Workflow-Dateien" : "Kein Workflow erkannt",
    workflows,
  );
  const lock = matches(map, /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i, 2);
  push(
    lock.length ? "EVIDENCE" : "RISK",
    lock.length
      ? "Lockfile vorhanden; Schritte sind reproduzierbar"
      : "Ohne Lockfile ist ein CI-Lauf nicht reproduzierbar",
    lock,
  );
  push(
    "ACTION",
    "Nur die Schritte " +
      Object.keys(STEPS).join(", ") +
      " laufen; jeder andere Befehl wird abgelehnt",
  );
  return { ...report(out), sprint: 8, steps: Object.keys(STEPS) };
}
