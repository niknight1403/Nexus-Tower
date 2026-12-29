import { test } from "node:test";
import assert from "node:assert/strict";
import { fresh, understand } from "../apps/web/src/context.ts";
import { generatePolicy } from "./projects/dateiagent/plugin.ts";
const next = (s: string, c = fresh()) => understand(c, s, "Nexus");
test("Kein blindes Weiter ohne Kontext", () => assert.ok(next("weiter").ask));
test("Folgewünsche und Widerruf bleiben erhalten", () => {
  const a = next(
    "Ich möchte einen Dateiagent mit Duplikate löschen und Sortierung nach Name",
  );
  assert.match(generatePolicy(a.spec!), /target.sha256.equals/);
  const b = next("doch nach Datum und nur lesen", a.context);
  const c = next("weiter", b.context);
  assert.match(c.prompt, /nach datum/);
  assert.match(c.prompt, /Nur lesen/);
  assert.match(generatePolicy(c.spec!), /return false/);
  assert.equal(c.context.turns.length, 2);
  assert.equal(next("neues Projekt Reiseplan", c.context).context.files, false);
});
test("Fragen starten keine Aktionen", () =>
  assert.deepEqual(next("Wie lösche ich Duplikate auf GitHub?").steps, []));
test("Offline-Kontext blockiert Mesh und GitHub", () =>
  assert.deepEqual(
    next("GitHub und Schwarm", next("nur lokal").context).steps,
    [],
  ));
test("Eingaben werden kein Java-Code", () =>
  assert.doesNotMatch(generatePolicy("class Evil { }"), /Evil/));
test("Verneinte Werkzeuge werden nicht aktiviert", () => {
  for (const q of [
    "Bitte kein GitHub",
    "Schmiede nicht aufrufen",
    "ohne Schwarm",
    "kein Repository laden",
  ])
    assert.deepEqual(next(q).steps, []);
});
test("Fragen und Weiter erteilen keine neue Löschfreigabe", () => {
  const a = next("Entwickle DateiAgent");
  const b = next(
    "Wie kann ich Duplikate löschen und nach Datum sortieren?",
    a.context,
  );
  assert.deepEqual(next("weiter", b.context).steps, []);
  assert.equal(b.context.del, false);
  assert.equal(b.context.sorted, false);
});
test("Widerruf, Klarstellung und expliziter Themenwechsel", () => {
  const a = next("Entwickle DateiAgent mit Duplikate löschen");
  const b = next("Löschen bitte deaktivieren", a.context);
  assert.equal(b.context.del, false);
  const c = next("Anderes Thema: Entwickle eine Wetter-App", b.context);
  assert.deepEqual(c.steps, ["engineer"]);
  assert.doesNotMatch(c.prompt, /DateiAgent/);
  const d = next("Vergiss alles", c.context);
  assert.ok(d.ask);
  assert.equal(d.context.turns.length, 0);
});
test("Normales Entwicklungsziel lässt sich fortsetzen", () => {
  const a = next("Ich möchte eine mobile App für Rezepte");
  assert.deepEqual(a.steps, ["engineer"]);
  assert.deepEqual(next("weiter", a.context).steps, ["engineer"]);
});
