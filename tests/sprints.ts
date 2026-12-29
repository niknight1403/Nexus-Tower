import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import {
  SPRINTS,
  sprintForFloor,
  sprintFloors,
} from "../packages/shared-types/src/sprints.ts";
import {
  registerFloorHandler,
  start,
  step,
  floors,
  handledFloors,
} from "../packages/floor-engine/src/engine.ts";
import { registerSprintFloors, sprintFloorCount } from "../apps/api/src/sprintFloors.ts";
import {
  answer,
  advanceSession,
  createSession,
  planTasks,
} from "../apps/api/src/deepAgent.ts";
import {
  createIntegration,
  ingestEvent,
  parseIntegration,
  sign,
} from "../apps/api/src/integrator.ts";
import { runSwarm } from "../apps/api/src/agentSwarm.ts";
import { catalog, execute, plan } from "../apps/api/src/omniMesh.ts";
import {
  addDraft,
  createJob,
  evaluateGate,
} from "../apps/api/src/engineeringJobs.ts";
import { decide, openRecord, record } from "../apps/api/src/loopTelemetry.ts";
import {
  STEPS,
  cleanEnv,
  parseSteps,
  runBuildJob,
} from "../apps/api/src/buildFactory.ts";
import {
  parseManifest,
  preflight,
  createBuild,
} from "../apps/api/src/mobileStudio.ts";
import { approve, evaluate } from "../apps/api/src/releaseEngine.ts";

const fixture = {
  files: [
    "README.md",
    "package.json",
    "src/app.ts",
    "src/app.test.ts",
    "apps/android/AndroidManifest.xml",
    ".github/workflows/ci.yml",
    "docs/setup.md",
  ],
  dependencies: ["react", "fastify", "typescript"],
  envKeys: ["DATABASE_URL", "OLLAMA_MODEL"],
  markers: ["src/app.ts"],
  tests: true,
  ci: true,
  invalidManifests: 0,
  sha: "a".repeat(40),
};

test("Sprint-Registry: neun Sprints, 45 Etagen, keine Überschneidung", () => {
  assert.equal(SPRINTS.length, 9);
  assert.deepEqual(
    SPRINTS.map((s) => s.sprint),
    [2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
  const all = SPRINTS.flatMap((s) => s.floors as number[]);
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, 45);
  assert.equal(sprintForFloor(46)?.sprint, 10);
  assert.equal(sprintForFloor(23), undefined);
  // Every floor is either sprint-owned or one of the six existing core floors.
  const core = [0, 23, 31, 38, 49, 50];
  assert.equal(new Set([...all, ...core]).size, 51);
  assert.equal(sprintFloors().size, 45);
});

test("Sprint 2: Plan ist deterministisch, belegt und priorisiert nach Auftrag", () => {
  const a = planTasks("Tests absichern", fixture);
  const b = planTasks("Tests absichern", fixture);
  assert.deepEqual(a.map((t) => t.title), b.map((t) => t.title));
  // Fixture has tests and CI, so no test/CI task; markers and env keys remain.
  assert.ok(a.some((t) => t.floorId === 3));
  assert.ok(a.some((t) => t.floorId === 22));
  assert.ok(a.every((t) => t.status === "OPEN" && t.id.startsWith("t-")));
  const gap = planTasks("x", { ...fixture, tests: false, ci: false });
  assert.equal(gap[0].floorId, 9, "fehlender Test hat höchste Priorität");
  assert.equal(gap[1].floorId, 17);
  assert.ok(gap.length <= 8);
});

test("Sprint 2: Antworten bleiben an Belege gebunden", () => {
  const session = createSession("p", "Ziel", fixture);
  assert.match(answer(session, "Wie viele Dateien?", fixture).message, /7 Dateien/);
  assert.match(answer(session, "Was ist offen?", fixture).message, /Nächster Schritt/);
  const empty = { ...fixture, files: [], tests: false, ci: false, markers: [], envKeys: [] };
  const s2 = createSession("p", "", empty);
  assert.match(answer(s2, "Sicherheit?", empty).message, /kein Nachweis/i);
  assert.match(answer(s2, "Testabdeckung", empty).message, /keine Testdateien/i);
  const task = session.tasks[0];
  advanceSession(session, task.id);
  assert.equal(session.tasks[0].status, "DONE");
  assert.equal(session.notes.at(-1)?.kind, "DECISION");
  assert.throws(() => advanceSession(session, task.id), /NICHT_OFFEN/);
});

test("Sprint 3: Webhook-Signatur, Ablehnung und Doppel-Erkennung", () => {
  assert.throws(() => parseIntegration({ kind: "webhook", name: "x", secret: "kurz" }), /TOO_SHORT/);
  assert.throws(() => parseIntegration({ kind: "unbekannt", name: "x", secret: "x".repeat(32) }), /KIND/);
  assert.throws(
    () => parseIntegration({ kind: "webhook", name: "x", endpoint: "http://example.com", secret: "x".repeat(32) }),
    /ENDPOINT/,
  );
  const integration = createIntegration("p", {
    kind: "stripe",
    name: "Zahlungen",
    endpoint: "https://example.com/hook",
    secret: "s3cr3t-value-with-length",
    scopes: ["events:read"],
  });
  assert.match(integration.secretSha256, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(integration).includes("s3cr3t-value"));
  const raw = '{"id":"evt_1","amount":100}';
  const header = sign(integration.secretSha256, raw);
  assert.equal(ingestEvent(integration, raw, header).status, "ACCEPTED");
  assert.equal(ingestEvent(integration, raw, "sha256=" + "0".repeat(64)).status, "REJECTED");
  assert.equal(ingestEvent(integration, raw, undefined).status, "REJECTED");
  const digest = ingestEvent(integration, raw, header).digest;
  assert.equal(ingestEvent(integration, raw, header, [digest]).status, "DUPLICATE");
  const paused = { ...integration, status: "PAUSED" as const };
  assert.equal(ingestEvent(paused, raw, header).status, "REJECTED");
});

test("Sprint 4: Rollenpipeline respektiert Budget und meldet Widerspruch", () => {
  const full = runSwarm({ projectId: "p", brief: "Pilot vorbereiten", source: fixture });
  assert.equal(full.roles.length, 4);
  assert.equal(full.consensus, 1);
  assert.ok(full.roles.every((r) => r.findings.length > 0));
  const small = runSwarm({ projectId: "p", brief: "x", source: fixture, budget: 2 });
  assert.deepEqual(small.roles.map((r) => r.role), ["STRATEGY", "DEVELOPMENT"]);
  assert.throws(() => runSwarm({ projectId: "p", brief: "x", source: fixture, budget: 9 }), /BUDGET/);
  const risky = runSwarm({
    projectId: "p",
    brief: "x",
    source: { ...fixture, ci: false, envKeys: [] },
  });
  assert.ok(risky.dissent.length > 0);
  assert.ok(risky.roles.every((r) => r.status === "SUCCESS"));
});

test("Sprint 5: Nur kostenfreie, konfigurierte Routen werden geplant", async () => {
  const caps = catalog({ OLLAMA_MODEL: "llama3.2:3b" } as NodeJS.ProcessEnv);
  const planned = plan("Test", caps, true);
  assert.equal(planned.routes.length, 1);
  assert.equal(planned.routes[0].provider, "ollama");
  assert.ok(planned.rejected.some((r) => r.provider === "openrouter"));
  const paid = [{ provider: "paid", models: ["x"], free: false, requiresKey: true, available: true }];
  assert.equal(plan("Test", paid, true).routes.length, 0);
  assert.equal(plan("Test", paid, false).routes.length, 1);
  const blocked = await execute(planned, undefined);
  assert.equal(blocked.status, "BLOCKED");
  assert.match(blocked.message, /Keine Ausführungsfunktion/);
  const done = await execute(planned, async () => "Antwort");
  assert.equal(done.status, "COMPLETED");
  assert.equal(done.digest.length, 64);
  assert.equal((await execute(plan("Test", [], true), async () => "x")).status, "BLOCKED");
});

test("Sprint 6: Freigabe öffnet nur bei Syntax, Geheimnisfreiheit und neuem Diff", () => {
  const job = createJob("p", "cart.ts absichern", fixture);
  assert.equal(evaluateGate(job).applyAllowed, false);
  addDraft(job, { file: "src/app.ts", diff: "+a\n-b", syntaxOk: false });
  assert.equal(job.status, "DRAFT");
  assert.ok(job.gate.reasons.includes("Syntaxprüfung fehlgeschlagen"));
  addDraft(job, { file: "src/app.ts", diff: "+c\n-d", syntaxOk: true });
  assert.equal(job.gate.applyAllowed, true);
  assert.equal(job.status, "VERIFIED");
  addDraft(job, { file: "src/app.ts", diff: "+c\n-d", syntaxOk: true });
  assert.equal(job.gate.applyAllowed, false);
  assert.ok(job.gate.reasons.some((r) => /Identischer Diff/.test(r)));
  addDraft(job, { file: "src/app.ts", diff: 'const api_key = "abcdefgh12345"', syntaxOk: true });
  assert.equal(job.drafts.at(-1)?.secretFree, false);
  assert.ok(job.gate.reasons.includes("Mögliches Geheimnis im Entwurf"));
  assert.throws(() => addDraft(job, { file: "", diff: "x", syntaxOk: true }), /DATEI/);
});

test("Sprint 7: Schleife stoppt bei Budget, Doppel-Patch und fehlendem Nachweis", () => {
  const ledger = openRecord("job", 2);
  assert.equal(ledger.budget, 2);
  assert.equal(decide({ ledger, draftDiff: "" }).state, "STOPPED");
  assert.equal(
    decide({ ledger, draftDiff: "+a", previousDiffs: ["+a"] }).state,
    "STOPPED",
  );
  assert.equal(
    decide({ ledger, draftDiff: "+a", testsPassed: true, exitCode: 0 }).state,
    "PASSED",
  );
  assert.equal(decide({ ledger, draftDiff: "+a", testsPassed: true, exitCode: 1 }).state, "STOPPED");
  assert.equal(
    decide({ ledger, draftDiff: "+a", testsPassed: false, failureReason: "SANDBOX_FAILED" }).state,
    "STOPPED",
  );
  const first = decide({ ledger, draftDiff: "+a", testsPassed: false, failureReason: "TEST_FAILED" });
  assert.equal(first.state, "REPAIR");
  record(ledger, 10, "REPAIR", first.message);
  assert.equal(ledger.used, 1);
  const second = decide({ ledger, draftDiff: "+b", testsPassed: false, failureReason: "TEST_FAILED" });
  assert.equal(second.state, "REPAIR");
  record(ledger, 10, "REPAIR", second.message);
  const third = decide({ ledger, draftDiff: "+c", testsPassed: false, failureReason: "TEST_FAILED" });
  assert.equal(third.state, "STOPPED");
  assert.equal("reason" in third && third.reason, "LIMIT");
  assert.equal(ledger.rounds.length, 2);
});

test("Sprint 8: Baujob führt nur erlaubte Schritte aus und meldet Fehler ehrlich", async () => {
  assert.deepEqual(parseSteps(undefined), ["CHECK", "TEST", "BUILD"]);
  assert.throws(() => parseSteps(["DEPLOY"]), /SCHRITTE/);
  assert.throws(() => parseSteps(["TEST", "TEST"]), /SCHRITTE/);
  assert.ok(!("GITHUB_TOKEN" in cleanEnv("/tmp")));
  assert.ok(!Object.keys(cleanEnv("/tmp")).some((k) => /token|secret|key/i.test(k)));

  const passed = await runBuildJob({
    projectId: "p",
    cwd: process.cwd(),
    commit: "abc",
    steps: ["CHECK", "TEST"],
    run: async () => ({ code: 0, stdout: "ok", stderr: "" }),
  });
  assert.equal(passed.status, "PASSED");
  assert.equal(passed.steps.length, 2);
  assert.equal(passed.networkAllowed, false);
  assert.equal(passed.steps[0].command, "npm run check");

  const failed = await runBuildJob({
    projectId: "p",
    cwd: process.cwd(),
    commit: "abc",
    steps: ["CHECK", "TEST", "BUILD"],
    run: async () => ({ code: 1, stdout: "", stderr: "boom" }),
  });
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.steps.length, 1, "nach dem ersten Fehler wird nicht weitergebaut");
  assert.equal(Object.keys(STEPS).length, 3);
});

test("Sprint 9: Manifest, Vorprüfung und Keystore außerhalb des Repositories", () => {
  const xml = `<manifest package="de.niknight.nexustower.preview" android:versionCode="7" android:versionName="0.5.2-preview"></manifest>`;
  const manifest = parseManifest(xml);
  assert.deepEqual(manifest, {
    packageName: "de.niknight.nexustower.preview",
    versionCode: 7,
    versionName: "0.5.2-preview",
  });
  assert.throws(() => parseManifest('<manifest package="Falsch" android:versionCode="1" android:versionName="1.0"/>'), /PAKETNAME/);
  assert.throws(() => parseManifest('<manifest package="a.b" android:versionCode="0" android:versionName="1.0"/>'), /VERSIONSCODE/);

  const inside = preflight({
    manifest,
    repoRoot: "/work/repo",
    keystore: "/work/repo/release.jks",
    jdk: "/usr/lib/jvm/21",
    androidSdk: "/opt/android",
  });
  assert.equal(inside.ready, false);
  assert.ok(inside.blockers.includes("Keystore liegt im Repository"));

  const outside = preflight({
    manifest,
    repoRoot: "/work/repo",
    keystore: "/keys/release.jks",
    jdk: "/usr/lib/jvm/21",
    androidSdk: "/opt/android",
  });
  assert.equal(outside.ready, true);
  assert.equal(outside.keystoreExternal, true);
  const missing = preflight({ manifest, repoRoot: "/work/repo" });
  assert.equal(missing.ready, false);
  assert.equal(missing.blockers.length, 3);

  const build = createBuild({ projectId: "p", preflight: outside, apkSha256: "b".repeat(64) });
  assert.equal(build.status, "QUEUED");
  const blockedBuild = createBuild({ projectId: "p", preflight: missing, apkSha256: "c".repeat(64) });
  assert.equal(blockedBuild.status, "BLOCKED");
});

test("Sprint 10: Release-Gate sperrt bei fehlendem Nachweis und verlangt Freigeber", () => {
  const locked = evaluate({ projectId: "p", version: "1.0.0", commit: "abc", source: fixture });
  assert.equal(locked.gate, "LOCKED");
  assert.ok(locked.checks.some((c) => c.kind === "BUILD" && c.status === "UNKNOWN"));
  assert.throws(() => approve(locked, "Heinz"), /FREIGABE_GESPERRT/);
  assert.throws(
    () => evaluate({ projectId: "p", version: "../etc", commit: "abc", source: fixture }),
    /VERSION/,
  );

  const build = {
    id: "b",
    projectId: "p",
    commit: "abc",
    runtime: "none" as const,
    networkAllowed: false as const,
    status: "PASSED" as const,
    steps: [],
    artifacts: [{ name: "dist/index.html", bytes: 10, sha256: "d".repeat(64) }],
    startedAt: new Date().toISOString(),
  };
  const mobile = createBuild({
    projectId: "p",
    preflight: preflight({
      manifest: parseManifest('<manifest package="a.b" android:versionCode="1" android:versionName="1.0"/>'),
      repoRoot: "/work/repo",
      keystore: "/keys/release.jks",
      jdk: "/jdk",
      androidSdk: "/sdk",
    }),
    apkSha256: "e".repeat(64),
  });
  const ready = evaluate({
    projectId: "p",
    version: "1.0.0",
    commit: "abc",
    source: {
      ...fixture,
      files: [
        ...fixture.files,
        "docs/privacy.md",
        "docs/rollback.md",
        "src/security/scan.ts",
        "src/pricing/checkout.ts",
      ],
    },
    build,
    testsPassed: true,
    mobile,
  });
  assert.equal(ready.gate, "OPEN");
  assert.ok(ready.checks.every((c) => c.status === "PASS"));
  assert.equal(ready.manifestSha256.length, 64);
  assert.throws(() => approve(ready, ""), /FREIGEBER/);
  approve(ready, "Heinz");
  assert.equal(ready.gate, "APPROVED");
  assert.equal(ready.approvedBy, "Heinz");
});

test("Sprint 2-10 Etagen: jeder Handler liefert Belege statt Erfolgsbehauptung", async () => {
  const registered = registerSprintFloors(registerFloorHandler);
  assert.equal(registered, sprintFloorCount);
  assert.equal(sprintFloorCount, 42, "3, 9 und 10 bleiben beim echten Patch-Worker");
  assert.ok(!handledFloors().includes(3));
  assert.ok(!handledFloors().includes(9));
  for (const floorId of handledFloors()) {
    const r = start("https://github.com/example/project", false, false);
    r.queue = [floorId as (typeof r.queue)[number]];
    r.goal = "Pilot vorbereiten";
    r.artifacts.push({
      projectId: r.projectId,
      id: crypto.randomUUID(),
      version: 1,
      sourceFloorId: 0,
      artifactType: "fixture",
      createdAt: new Date().toISOString(),
      checksumSha256: "fixture",
      content: fixture,
    });
    await step(r);
    const event = r.events[0];
    assert.equal(event.sourceFloor, floorId);
    assert.ok(event.message.length > 0);
    assert.ok(["SUCCESS", "BLOCKED"].includes(event.status), `${floorId}: ${event.status}`);
    const artifact = r.artifacts.at(-1)!;
    assert.equal(artifact.sourceFloorId, floorId);
    assert.ok(Array.isArray(artifact.content.findings));
    assert.ok((artifact.content.findings as unknown[]).length > 0);
    assert.equal(floors[floorId].floorId, floorId);
  }
});

test("Sprint 2-10: Persistenz in echtem PGlite ohne Datenverlust", async () => {
  const db = new PGlite({ extensions: { vector } });
  const q = async (sql: string, ...args: unknown[]) =>
    (await db.query(sql, args)).rows as any[];
  try {
    await db.exec(readFileSync("db/schema.sql", "utf8"));
    await db.exec(readFileSync("db/schema_sprints.sql", "utf8"));
    const project = "9f8f8f8f-8f8f-4f8f-8f8f-8f8f8f8f8f8f";
    await q("insert into projects(id,github_url) values($1,$2)", project, "https://github.com/a/b");

    const session = createSession(project, "Ziel", fixture);
    await q(
      "insert into deep_agent_sessions(id,project_id,goal,commit,state) values($1,$2,$3,$4,$5)",
      session.id,
      project,
      session.goal,
      session.commit,
      JSON.stringify(session),
    );
    const stored = (await q("select state from deep_agent_sessions where id=$1", session.id))[0];
    assert.equal(stored.state.tasks.length, session.tasks.length);

    const integration = createIntegration(project, {
      kind: "webhook",
      name: "Hook",
      secret: "another-long-secret-value",
    });
    await q(
      "insert into integrations(id,project_id,kind,name,endpoint,secret_sha256,scopes,status) values($1,$2,$3,$4,$5,$6,$7,$8)",
      integration.id,
      project,
      integration.kind,
      integration.name,
      integration.endpoint,
      integration.secretSha256,
      JSON.stringify(integration.scopes),
      integration.status,
    );
    const event = ingestEvent(integration, "{}", sign(integration.secretSha256, "{}"));
    await q(
      "insert into integration_events(id,integration_id,digest,signature_valid,status,received_at) values($1,$2,$3,$4,$5,$6)",
      event.id,
      integration.id,
      event.digest,
      event.signatureValid,
      event.status,
      event.receivedAt,
    );
    const duplicate = ingestEvent(integration, "{}", sign(integration.secretSha256, "{}"), [
      event.digest,
    ]);
    assert.equal(duplicate.status, "DUPLICATE");

    const job = createJob(project, "Brief", fixture);
    addDraft(job, { file: "src/app.ts", diff: "+x\n-y", syntaxOk: true });
    await q(
      "insert into engineering_jobs(id,project_id,brief,commit,state) values($1,$2,$3,$4,$5)",
      job.id,
      project,
      job.brief,
      job.commit,
      JSON.stringify(job),
    );
    assert.equal(job.gate.applyAllowed, true);

    const release = evaluate({ projectId: project, version: "0.1.0", commit: "abc", source: fixture });
    await q(
      "insert into releases(id,project_id,version,commit,gate,state) values($1,$2,$3,$4,$5,$6)",
      release.id,
      project,
      release.version,
      release.commit,
      release.gate,
      JSON.stringify(release),
    );
    assert.equal((await q("select count(*)::int as n from releases"))[0].n, 1);
    assert.equal(
      (await q("select count(*)::int as n from integration_events"))[0].n,
      1,
    );
  } finally {
    await db.close();
  }
});
