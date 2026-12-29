import { generate, candidates } from "./engineering.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Router } from "../../../packages/llm-router/src/router.ts";
import type { Run, Output } from "../../../packages/floor-engine/src/engine.ts";
import { floors } from "../../../packages/floor-engine/src/engine.ts";
const exec = promisify(execFile),
  router = new Router();
async function checkout(r: Run, stage: number): Promise<Output> {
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
    const plan = candidates(map.files, map.markers, r.goal ?? "");
    const file = plan[0]?.file;
    if (!file)
      return {
        blocked: true,
        message: "Keine passende Quelldatei. Nenne den Dateinamen im Auftrag.",
      };
    if (stage === 3)
      return {
        ...(await generate(cwd, file, r.goal ?? "", router)),
        sha,
        plan,
      };
    const original = r.artifacts.find((a) => a.sourceFloorId === 3)?.content;
    if (!original?.diff || original.sha !== sha || original.file !== file)
      return { blocked: true, message: "Kein passender Entwurf" };
    let candidate = original;
    if (stage === 10) {
      const report = r.artifacts.find((a) => a.sourceFloorId === 9)?.content;
      if (report?.reason !== "TEST_FAILED")
        return { blocked: true, message: "Kein reparierbarer Testfehler" };
      candidate = await generate(
        cwd,
        file,
        r.goal ?? "",
        router,
        "Voriger Versuch scheiterte bei npm test. Wähle eine andere Lösung. Voriger Patch: " +
          String(original.diff).slice(0, 3000),
      );
      if (!candidate.diff) return candidate as Output;
    } else {
      const path = join(dir, "patch");
      await writeFile(path, String(original.diff));
      await exec("git", ["apply", "--check", path], opts);
      await exec("git", ["apply", path], opts);
    }
    const diff = candidate.diff;
    if (!map.tests)
      return { blocked: true, message: "Keine Testdateien erkannt", diff };
    await rm(join(cwd, ".git"), { recursive: true, force: true });
    for (const runtime of ["podman", "docker"]) {
      try {
        await exec(runtime, ["info"], { timeout: 5000 });
      } catch {
        continue;
      }
      const name = "tower-" + crypto.randomUUID();
      try {
        await exec(
          runtime,
          [
            "run",
            "--rm",
            "--pull=never",
            "--name",
            name,
            "--user=65534:65534",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--cpus=1",
            "--memory=512m",
            "--pids-limit=100",
            "--tmpfs",
            "/tmp:size=64m",
            "-v",
            cwd + ":/src:ro",
            "-w",
            "/src",
            "node:22-alpine",
            "npm",
            "test",
          ],
          { timeout: 90000, maxBuffer: 500000 },
        );
        return {
          message: "Patch angewendet und npm test erfolgreich",
          diff,
          sha,
          runtime,
        };
      } catch (error) {
        const code = (error as { code?: number }).code;
        const failed = typeof code === "number" && code > 0 && code < 125;
        return {
          reason: failed ? "TEST_FAILED" : "SANDBOX_FAILED",
          exitCode: code,
          blocked: true,
          message: failed
            ? "npm test fehlgeschlagen"
            : "Container konnte Test nicht abschließen",
          diff,
        };
      } finally {
        await exec(runtime, ["rm", "-f", name], { timeout: 5000 }).catch(
          () => {},
        );
      }
    }
    return {
      blocked: true,
      message: "Keine Container-Laufzeit. Patch ungeprüft.",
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
export async function worker(r: Run, i: number): Promise<Output> {
  if ([0, 3, 9, 10].includes(i)) return checkout(r, i);
  const m = r.artifacts[0].content;
  if (i === 2)
    return {
      message: [
        !m.tests && "P1: Tests fehlen im Dateimuster",
        !m.ci && "P2: Keine GitHub Workflows",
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
