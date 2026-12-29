import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
mkdirSync("dist", { recursive: true });
const css = execFileSync("node_modules/.bin/tailwindcss", [
  "-i",
  "apps/web/src/style.css",
  "--content",
  "apps/web/src/*.tsx",
  "--minify",
]);
const fixture = process.argv.includes("--test-project");
const js = (
  await build({
    entryPoints: ["apps/web/src/main.tsx"],
    bundle: true,
    define: {TEST_PROJECT:String(fixture)},
    target: "chrome104",
    minify: true,
    write: false,
  })
).outputFiles[0].text;
for (const offline of (fixture?[true]:[true, false]))
  writeFileSync(
    fixture ? "dist/test-project.html" : offline ? "dist/NexusTower.html" : "dist/index.html",
    `<!doctype html><html lang="de" ${offline ? "data-offline" : ""}><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NexusTower OS</title><style>${css}</style><div id="root"></div><script>${js}</script></html>`,
  );
