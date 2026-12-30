import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  for (const offline of [true, false]) {
    const page = await browser.newPage({
      viewport: offline
        ? { width: 390, height: 844 }
        : { width: 1280, height: 840 },
    });
    page.setDefaultTimeout(18000);
    page.on("pageerror", console.error);
    await page.goto(
      offline
        ? pathToFileURL("dist/NexusTower.html").href
        : "http://127.0.0.1:4330",
    );
    if (!offline)
      await page.getByText("API VERBUNDEN", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Mehr" }).click();
    await page.locator("#tower > summary").click();
    assert.equal(await page.locator(".shaft button").count(), 51);
    assert.equal(await page.locator(".floor-card .floor-agent").count(), 51);
    await page.screenshot({ path: "/tmp/tower" + offline + ".png" });
    const floors=JSON.parse((await import("node:fs")).readFileSync("packages/floor-engine/src/floors.json","utf8"));
    for (const f of floors) {
      await page.locator("#b"+f.floorId).click();
      assert.equal(await page.locator("#floor-detail h3").innerText(),f.name);
      assert.equal(await page.locator("#b"+f.floorId).getAttribute("aria-pressed"),"true");
      assert.equal(await page.locator(".agent-detail .capability-list").count(),1);
      assert.equal(await page.getByText(f.code+" · Webrecherche",{exact:true}).count(),1);
    }
    await page.locator("#b3").click();
    await page.getByRole("heading", { name: "Feature-Synthese" }).waitFor();
    await page.getByRole("heading", { name: "Autonomous Feature Builder" }).waitFor();
    await page.locator(".agent-detail .capability-list").getByText("Patch bearbeiten", { exact: true }).waitFor();
    await page.locator("#b3 .worker-state").getByText("Worker vorhanden", { exact: true }).waitFor();
    await page.locator("#b0").click();
    await page.getByRole("heading", { name: "GitHub-Lobby" }).waitFor();
    if (!offline) await page.getByText("Autopilot ○ Aus").click();
    await page.getByText("▷ Demo starten").click();
    if (offline) {
      await page.getByText("Freigeben", { exact: true }).first().click();
      await page.getByText("Ablehnen", { exact: true }).click();
      await page.getByText("Freigabe erforderlich", { exact: true }).waitFor();
      await page.getByText("Freigeben", { exact: true }).click();
    }
    await page.getByText(/Release gesperrt/).waitFor();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    console.log("OK", page.url());
    if (!offline) {
      await page.route("**/api/tower/events/stream", (route) =>
        route.fulfill({
          contentType: "text/event-stream",
          body:
            "data: " +
            JSON.stringify({
              demo: false,
              githubUrl: "https://github.com/a/cart",
              goal: "cart.ts",
              queue: [],
              events: [],
              proposals: [],
              artifacts: [
                { sourceFloorId: 3, content: { diff: "fixture-patch" } },
              ],
            }) +
            "\n\n",
        }),
      );
      await page.reload();
      await page.getByRole("button", { name: "Mehr" }).click();
      await page.locator("#tower > summary").click();
      await page.getByText("AI Engineering · Entwicklungsauftrag").click();
      await page.getByLabel(/Loop Engineering/).selectOption("3");
      await page.getByLabel("Entwicklungsauftrag").fill("cart.ts prüfen");
      await page
        .getByRole("button", { name: /F03 Feature-Synthese.*Status Ausstehend/ })
        .click();
      const download = page.waitForEvent("download");
      await page.getByText(/Patch zur Prüfung/).click();
      const item = await download;
      assert.equal(item.suggestedFilename(), "F03.patch");
      assert.equal(
        (await import("node:fs")).readFileSync(await item.path(), "utf8"),
        "fixture-patch",
      );
      console.log("Patch-Download mit SSE-Fixture OK");
    }
    await page.close();
  }
} finally {
  await browser.close();
}
