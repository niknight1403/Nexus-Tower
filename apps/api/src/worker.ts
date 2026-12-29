import {runBuildJob,detectRuntime} from "./buildFactory.ts";
import {audit,signals} from "../../../packages/floor-engine/src/audit.ts";
import { generateGroup, targets, candidates, classifyFailure } from "./engineering.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile, readFile, lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Router } from "../../../packages/llm-router/src/router.ts";
import type { Run, Output } from "../../../packages/floor-engine/src/engine.ts";
import { floors } from "../../../packages/floor-engine/src/engine.ts";
const exec = promisify(execFile);
// Injectable dependencies are used by integration tests; production uses GitHub and Ollama.
type WorkerDependencies = {
  clone?: (url: string, destination: string) => Promise<void>;
  router?: Pick<Router, "complete">;
  runtimes?: Array<"podman" | "docker">;
};
async function checkout(
  r: Run,
  stage: number,
  dependencies: WorkerDependencies,
  router: Pick<Router, "complete">,
): Promise<Output> {
  const dir = await mkdtemp(join(tmpdir(), "tower-")),
    cwd = join(dir, "src");
  const opts = {
    cwd,
    timeout: 15000,
    env: {
      PATH: process.env.PATH,
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      HOME: dir,
    },
  };
  try {
    if (dependencies.clone) await dependencies.clone(r.githubUrl, cwd);
    else
      await exec(
        "git",
        [
          "-c",
          "http.followRedirects=false",
          "clone",
          "--depth=1",
          "--",
          r.githubUrl,
          cwd,
        ],
        { ...opts, cwd: dir, timeout: 60000 },
      );
    const sha = (await exec("git", ["rev-parse", "HEAD"], opts)).stdout.trim();
    if(stage===0&&r.expectedSha&&r.expectedSha!==sha){
      r.queue=[];
      return {blocked:true,sha,message:"Commit seit der Schnellprüfung geändert. Bitte neu prüfen."};
    }
    const map = JSON.parse(
      (
        await exec("python3", [resolve("apps/worker/src/scan.py"), cwd], {
          ...opts,
          maxBuffer: 1500000,
        })
      ).stdout,
    );
    if (stage === 0)
      return {
        ...map,
        sha,
        message:
          map.files.length +
          " Dateien und " +
          map.dependencies.length +
          " JS-Abhängigkeiten erfasst",
      };
    if (sha !== r.artifacts[0].content.sha)
      return {
        blocked: true,
        message: "Repository wurde zwischenzeitlich geändert.",
      };
    if(stage===9&&r.operation){
      const runtime=await detectRuntime();
      if(runtime==="none")return {blocked:true,sha,message:"Laufzeit oder Testimage node:22-alpine fehlt. Kein Skript ausgeführt."};
      await rm(join(cwd,".git"),{recursive:true,force:true});
      const job=await runBuildJob({cwd,projectId:r.projectId,commit:sha,steps:[r.operation],runtime});
      const ok=job.status==="PASSED";
      return {job,sha,exitCode:job.steps[0]?.exitCode,blocked:!ok,loopState:ok?"PASSED":"STOPPED",message:job.steps[0]?.command+" · "+(ok?"erfolgreich":"fehlgeschlagen")+" · "+sha.slice(0,8)};
    }
    const plan = candidates(map.files, map.markers, r.goal ?? "");
    let selected:string[];
    try {selected=targets(map.files,map.markers,r.goal??"")}catch(e){return {blocked:true,sha,message:(e as Error).message}}
    const file=selected[0];
    if (!file)
      return {
        blocked: true,
        message: "Keine passende Quelldatei. Nenne den Dateinamen im Auftrag.",
      };
    if (stage === 3)
      return {
        ...(await generateGroup(cwd, selected, r.goal ?? "", router)),
        sha,
        plan,
      };
    const original = r.artifacts.findLast((a) =>
      [3, 10].includes(a.sourceFloorId),
    )?.content;
    if (!original?.diff || original.sha !== sha || original.file !== file)
      return { blocked: true, message: "Kein passender Entwurf" };
    const candidate = original;
    if (stage === 10) {
      const report = r.artifacts.findLast(
        (a) => a.sourceFloorId === 9,
      )?.content;
      if (report?.reason !== "TEST_FAILED")
        return { blocked: true, message: "Kein reparierbarer Testfehler" };
      const repair = await generateGroup(
        cwd,
        selected,
        r.goal ?? "",
        router,
        "Erstelle eine neue Lösung relativ zum unveränderten Original. Testfeedback: " +
          report.message +
          ". Voriger Patch: " +
          String(original.diff).slice(0, 3000),
      );
      return { ...repair, file, sha };
    }
    const diff = candidate.diff;
    if (!map.tests)
      return { blocked: true, message: "Keine Testdateien erkannt", diff, sha };
    const manifest=join(cwd,"package.json");
    let build=false;
    if((await lstat(manifest).catch(()=>null))?.isFile() && (await lstat(manifest)).size<=250000){
      const pkg=JSON.parse(await readFile(manifest,"utf8"));
      build=typeof pkg?.scripts?.build==="string";
    }
    const path = join(dir, "patch");
    await writeFile(path, String(diff));
    await exec("git", ["apply", "--check", path], opts);
    // The test container must not receive repository metadata or credentials.
    // git apply works without .git; the patch was checked against the cloned commit.
    await rm(join(cwd, ".git"), { recursive: true, force: true });
    for (const runtime of dependencies.runtimes ?? ["docker", "podman"]) {
      try {
        await exec(runtime, ["info"], { timeout: 5000 });
      await exec(runtime, ["image","inspect","node:22-alpine"], {timeout:5000});
      } catch {
        continue;
      }
      async function runSandbox(mode:"test"|"build"="test") {
        const name = "tower-" + crypto.randomUUID();
        try {
          await exec(
            runtime,
            [
              "run", "--rm", "--pull=never", "--name", name,
              "--user=65534:65534", "--network=none", "--read-only",
              "--cap-drop=ALL", "--security-opt=no-new-privileges",
              "--cpus=1", "--memory=512m", "--pids-limit=100",
              "--tmpfs", "/tmp:size=64m", "-v", cwd + ":/src:ro",
              "-w", "/src", "node:22-alpine",
              ...(mode==="test"?["npm","test"]:["sh","-ec","cp -R /src/. /tmp/work && cd /tmp/work && npm run build"]),
            ],
            { timeout: 90000, maxBuffer: 500000 },
          );
          return { passed: true as const };
        } catch (error) {
          return { passed: false as const, failure: classifyFailure(error) };
        } finally {
          await exec(runtime, ["rm", "-f", name], { timeout: 5000 }).catch(
            () => {},
          );
        }
      }
      const baseline = await runSandbox();
      if (!baseline.passed && baseline.failure.reason !== "TEST_FAILED")
        return {
          ...baseline.failure,
          message: "Ausgangstest nicht auswertbar. Patch ungeprüft.",
          baselineStatus: "UNAVAILABLE", runtime, sha, diff,
        };
      const baselineStatus = baseline.passed ? "PASSED" : "FAILED";
      await exec("git", ["apply", "--", path], opts);
      if(build){
        const result=await runSandbox("build");
        if(!result.passed)return {...result.failure,reason:"BUILD_FAILED",buildStatus:"FAILED",message:"Isolierter Build fehlgeschlagen · "+result.failure.message,baselineStatus,runtime,sha,diff};
      }
      const buildStatus=build?"PASSED":"NO_SCRIPT";
      const patched = await runSandbox();
      if (!patched.passed)
        return { ...patched.failure, buildStatus, baselineStatus, runtime, sha, diff };
      return {
        message: baseline.passed
          ? "Tests vorher und nachher erfolgreich; Wirkung nicht belegt."
          : "Ausgangstest fehlgeschlagen; nach Patch erfolgreich. Wirkung prüfen.",
        baselineStatus,buildStatus,
        testsPassed: true,
        exitCode: 0,
        diff,
        sha,
        runtime,
      };
    }
    return {
      blocked: true,
      message: "Keine Container-Laufzeit mit node:22-alpine. Patch ungeprüft.",
      diff,
    };
  } catch {
    if (stage !== 0)
      return {
        blocked: true,
        message:
          "Kein validierter Patch. Lokales Modell, Commit und Diff prüfen.",
      };
    throw Error(
      "GitHub-Import fehlgeschlagen. Öffentlichen Zugriff, Netzwerk und Projektgröße prüfen.",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export function createWorker(dependencies: WorkerDependencies = {}) {
  const router = dependencies.router ?? new Router();
  return async function worker(r: Run, i: number): Promise<Output> {
    if ([0, 3, 9, 10].includes(i))
      return checkout(r, i, dependencies, router);
    if (signals[i]) return audit(i,r.artifacts.find(a=>a.sourceFloorId===0)?.content);
    const m = r.artifacts[0].content;
    if (i === 2)
      return {
        message: [
          !m.tests && "P1: Tests fehlen im Dateimuster",
          !m.ci && "P2: Keine GitHub Workflows",
          typeof m.invalidManifests === "number" && m.invalidManifests > 0 &&
            "P2: " + m.invalidManifests + " fehlerhafte package.json-Dateien übersprungen",
          String((m.markers as string[]).length) +
            " Dateien mit offenen Markierungen",
        ]
          .filter(Boolean)
          .join(" · "),
        markers: m.markers,
        plan: candidates(
          m.files as string[],
          m.markers as string[],
          r.goal ?? "",
        ),
      };
    const tech = [
      "react",
      "expo",
      "fastify",
      "express",
      "stripe",
      "next",
      "drizzle-orm",
      "vue",
      "pg",
    ].filter((x) => (m.dependencies as string[]).includes(x));
    const summary = JSON.stringify({
      tech,
      files: (m.files as string[]).length,
      dependencies: (m.dependencies as string[]).length,
      tests: m.tests,
      ci: m.ci,
    });
    try {
      const a = await router.complete(
        floors[i].systemPrompt +
          " Nur Hypothesen auf Basis dieser Statistik: " +
          summary,
      );
      return { message: a.content, provider: a.provider, model: a.model };
    } catch {
      return {
        blocked: true,
        message:
          "Kein Modell verfügbar. " +
          (i === 1
            ? "Vor dem Pilotbetrieb Testabdeckung und Zielgruppe prüfen."
            : "Kampagnenentwurf ausstehend."),
      };
    }
  }
}

export const worker = createWorker();
