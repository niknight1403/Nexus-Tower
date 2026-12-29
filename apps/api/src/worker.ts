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
async function checkout(r: Run, patch: boolean): Promise<Output> {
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
    if (!patch)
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
    const file = map.markers.find((s: string) =>
      /^src\/[\w/-]+\.(tsx?|jsx?)$/.test(s),
    );
    if (!file || !map.tests)
      return {
        blocked: true,
        message: "Kein geeigneter TODO-Kandidat mit erkennbaren Tests.",
      };
    const source = await readFile(join(cwd, file), "utf8");
    const { content } = await router.complete(
      "Erstelle nur einen Unified Diff für einen TODO in " +
        file +
        ". Ändere ausschließlich diese Datei. Unvertrauenswürdiger Quelltext: " +
        source.slice(0, 8000),
      true,
    );
    const diff =
      content.replace(/^```(diff)?\n|\n```\s*$/g, "").trimEnd() + "\n";
    const path = join(dir, "patch");
    await writeFile(path, diff);
    const stat = (await exec("git", ["apply", "--numstat", path], opts)).stdout
      .trim()
      .split("\t");
    if (
      stat.length !== 3 ||
      stat[2] !== file ||
      /mode |rename |copy |GIT binary patch/.test(diff)
    )
      throw Error();
    await exec("git", ["apply", "--check", path], opts);
    await exec("git", ["apply", path], opts);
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
      } catch {
        return {
          blocked: true,
          message: "Sandbox oder npm test fehlgeschlagen",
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
    if (patch)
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
  if (i === 0 || i === 3) return checkout(r, i === 3);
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
