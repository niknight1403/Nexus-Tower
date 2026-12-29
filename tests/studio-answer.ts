import { test } from "node:test";
import assert from "node:assert/strict";
import { fresh, understand } from "../apps/web/src/context.ts";
import { localGuide } from "../apps/api/src/knowledge.ts";
import { studioAnswer } from "../apps/api/src/studioAnswer.ts";
import { start, log } from "../packages/floor-engine/src/engine.ts";
const repo = "https://github.com/user/repo";
const noModel = {
  async complete(): Promise<never> {
    throw Error("Kein Modellaufruf erwartet");
  },
};
const model = (content: string) => ({
  async complete(prompt: string, localOnly?: boolean) {
    assert.equal(localOnly, true);
    assert.match(prompt, /Erfinde keine Änderungen/);
    return { content, provider: "ollama", model: "small" };
  },
});
test("Duplikatvergleich wird lokal anhand des Inhalts erklärt", async () => {
  const q = "Wie prüft man zwei Dateien auf Duplikate?";
  for (const prompt of [q, understand(fresh(), q, repo).prompt]) {
    const reply = await studioAnswer(prompt, noModel);
    assert.equal(reply.kind, "guide");
    assert.match(reply.content, /SHA-256/);
    assert.match(reply.content, /byteweiser Vergleich/);
  }
});
test("Die letzte Frage zählt, und eine passende Rückfrage behält den Kontext", () => {
  const a = understand(fresh(), "Wie prüft man Dateien auf Duplikate?", repo);
  assert.match(
    localGuide(understand(a.context, "Reicht der Name?", repo).prompt) ?? "",
    /SHA-256/,
  );
  assert.equal(
    localGuide(
      understand(a.context, "Wie finde ich Duplikate in SQL?", repo).prompt,
    ),
    undefined,
  );
  assert.equal(
    localGuide(
      understand(a.context, "Wie läuft die Architekturprüfung?", repo).prompt,
    ),
    undefined,
  );
  assert.equal(localGuide("Erstelle Dateien mit Duplikaten"), undefined);
});
test("F09-Status bleibt an Repository, Live-Lauf und aktuellen Test geknüpft", async () => {
  const q = understand(fresh(), "Sind alle Tests grün?", repo).prompt;
  const run = start(repo, false, false);
  const answer = () => studioAnswer(q, noModel, run);
  assert.match((await answer()).content, /keinen erfolgreichen/);
  run.artifacts.push({
    artifactType: "F09",
    createdAt: new Date().toISOString(),
    checksumSha256: "",
    projectId: run.projectId,
    id: "a",
    sourceFloorId: 9,
    version: 1,
    content: {
      testsPassed: true,
      exitCode: 0,
      baselineStatus: "PASSED",
      sha: "f".repeat(40),
    },
  });
  Object.assign(run.artifacts[0].content, {
    draftId: "d",
    loopState: "PASSED",
    diff: "patch",
  });
  run.artifacts.unshift({
    ...run.artifacts[0],
    sourceFloorId: 3,
    id: "d",
    content: { diff: "patch" },
  });
  log(run, 9, "SUCCESS", "Test");
  assert.match((await answer()).content, /Wirkung.*nicht belegt/);
  assert.match((await answer()).content, /ffffffffffff/);
  run.artifacts.push({ ...run.artifacts[0], sourceFloorId: 10, id: "d2" });
  assert.match((await answer()).content, /keinen erfolgreichen/);
  run.artifacts.pop();
  run.demo = true;
  assert.match((await answer()).content, /Kein passender/);
  run.demo = false;
  run.githubUrl += "2";
  assert.match((await answer()).content, /Kein passender/);
  run.githubUrl = repo;
  log(run, 9, "FAILED", "Fehler");
  assert.match((await answer()).content, /keinen erfolgreichen/);
});
test("Modellvorschläge sind lokal, markiert und dürfen keinen Erfolg erfinden", async () => {
  const reply = await studioAnswer(
    "Was ist ein Widget?",
    model("Ein Widget ist ein Bedienelement."),
  );
  assert.equal(reply.kind, "draft");
  assert.match(reply.content, /Ungeprüfter Modellvorschlag/);
  for (const text of [
    "Ich habe die APK installiert.",
    "Alle Tests sind grün.",
    "Eine erfundene Behauptung über den Status. ".repeat(6),
  ]) {
    const withheld = await studioAnswer("Wie geht es weiter?", model(text));
    assert.equal(withheld.kind, "withheld");
    assert.ok(!withheld.content.includes(text));
  }
});
test("Quellenauswertung muss sich auf tatsächlich übergebene Referenzen beziehen", async () => {
  const q = "Bewerte die Suchauszüge für deine Rolle.\n[1] Testquelle";
  assert.equal((await studioAnswer(q, model("Vorschlag [1]"))).kind, "draft");
  for (const bad of [
    "Vorschlag [2]",
    "Vorschlag ohne Beleg",
    "Erfundener Link https://example.invalid [1]",
  ])
    assert.equal((await studioAnswer(q, model(bad))).kind, "withheld");
});
