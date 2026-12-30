import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import {execFileSync} from "node:child_process";
assert.doesNotMatch(fs.readFileSync("dist/NexusTower.html","utf8"),/FilePolicy.java|Entwickle DateiAgent/);
execFileSync(process.execPath,["build.mjs","--test-project"]);
const b = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(6000);
  await p.goto(pathToFileURL("dist/test-project.html").href);
  await p.getByRole("button", { name: "Entwicklungsstudio" }).click();
  await p.getByRole("button", { name: /Entwickle DateiAgent/ }).click();
  await p.getByText("Auftrag senden").click();
  await p.getByText("FilePolicy.java · Quellcode").click();
  const d = p.waitForEvent("download");
  await p.getByText("Java herunterladen").click();
  const src = fs.readFileSync(await (await d).path(), "utf8");
  assert.match(src, /target.sha256.equals/);
  assert.match(src, /copy.sort/);
  const path = "tests/projects/dateiagent/src/FilePolicy.java";
  if (process.argv.includes("--generate")) fs.writeFileSync(path, src);
  else assert.equal(fs.readFileSync(path, "utf8"), src);
  console.log("Chat → Java OK");
  await p.getByLabel("DeepAgent Auftrag").fill("doch nach Datum und nur lesen");
  await p.getByText("Auftrag senden").click();
  assert.match(await p.locator(".studio section textarea").inputValue(), /nach datum/);
  assert.match(await p.locator(".studio pre").innerText(), /return false/);
  if (process.env.NEXUS_SMITHY_ENABLED === "1") {
    await p.goto("http://127.0.0.1:4330");
    await p.getByRole("button", { name: "Entwicklungsstudio" }).click();
    await p.getByText("Schmiede Inventur", { exact: true }).click();
    await p.getByText("Auftrag senden").click();
    await p.getByText(/json-check · .*"tool"/).waitFor();
    console.log("Studio → Schmiede OK");
  }
} finally {
  await b.close();
  fs.rmSync("dist/test-project.html",{force:true});
}
