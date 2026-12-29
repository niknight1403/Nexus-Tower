import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import {
  LoginThrottle,
  authenticate,
  createAccount,
  findAccount,
  hashPassword,
  normaliseEmail,
  parseLogin,
  setDisabled,
  verifyPassword,
} from "../apps/api/src/localAuth.ts";

async function store() {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(readFileSync("db/schema.sql", "utf8"));
  await db.exec(readFileSync("db/schema_sprints.sql", "utf8"));
  const q = async (sql: string, ...args: unknown[]) =>
    (await db.query(sql, args)).rows as any[];
  return { db, q };
}

const PASSWORD = "Ein-langes-Testpasswort-1";

test("Passwort: scrypt-Hash, kein Klartext, konstante Prüfung", async () => {
  const hash = await hashPassword(PASSWORD);
  assert.match(hash, /^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  assert.ok(!hash.includes(PASSWORD));
  assert.equal(await verifyPassword(PASSWORD, hash), true);
  assert.equal(await verifyPassword(PASSWORD + "x", hash), false);
  assert.equal(await verifyPassword(PASSWORD, "kaputt"), false);
  assert.equal(await verifyPassword(PASSWORD, undefined), false);
  // The same password hashes differently every time (random salt).
  assert.notEqual(hash, await hashPassword(PASSWORD));
  await assert.rejects(hashPassword("kurz"), /PASSWORT_UNGENUEGEND/);
});

test("Konto: E-Mail-Normalisierung und Rollen", async () => {
  assert.equal(normaliseEmail("  Niko.Oeben@Gmail.com "), "niko.oeben@gmail.com");
  assert.throws(() => normaliseEmail("keine-mail"), /EMAIL_UNGUELTIG/);
  assert.throws(() => parseLogin({ email: "a@b.de", password: "" }), /PASSWORT/);
  const { db, q } = await store();
  try {
    const account = await createAccount(q, {
      email: "Admin@Example.de",
      password: PASSWORD,
      role: "owner",
    });
    assert.equal(account.email, "admin@example.de");
    assert.equal(account.role, "owner");
    const again = await createAccount(q, { email: "admin@example.de", password: PASSWORD + "2" });
    assert.equal(again.id, account.id, "ein zweites Seeding ersetzt das Konto nicht");
    const found = await findAccount(q, "admin@example.de");
    assert.equal(await verifyPassword(PASSWORD + "2", found?.hash), true);
  } finally {
    await db.close();
  }
});

test("Anmeldung: richtiges Passwort, falsches Passwort, unbekannt, deaktiviert", async () => {
  const { db, q } = await store();
  try {
    await createAccount(q, { email: "chef@example.de", password: PASSWORD, role: "owner" });
    const ok = await authenticate(q, { email: "chef@example.de", password: PASSWORD }, "127.0.0.1");
    assert.equal(ok.email, "chef@example.de");
    assert.equal(ok.role, "owner");

    await assert.rejects(
      authenticate(q, { email: "chef@example.de", password: PASSWORD + "falsch" }, "127.0.0.1"),
      /ANMELDUNG_FEHLGESCHLAGEN/,
    );
    // An unknown account yields the same message as a wrong password.
    await assert.rejects(
      authenticate(q, { email: "niemand@example.de", password: PASSWORD }, "127.0.0.1"),
      /ANMELDUNG_FEHLGESCHLAGEN/,
    );
    await setDisabled(q, "chef@example.de", true);
    await assert.rejects(
      authenticate(q, { email: "chef@example.de", password: PASSWORD }, "127.0.0.1"),
      /ANMELDUNG_FEHLGESCHLAGEN/,
    );
  } finally {
    await db.close();
  }
});

test("Anmeldung: fünf Fehlversuche sperren für 15 Minuten", async () => {
  const { db, q } = await store();
  try {
    await createAccount(q, { email: "sperre@example.de", password: PASSWORD });
    let clock = 1_000_000;
    const throttle = new LoginThrottle(() => clock);
    for (let i = 0; i < 5; i++)
      await assert.rejects(
        authenticate(q, { email: "sperre@example.de", password: "falsch-falsch-falsch" }, "10.0.0.1", throttle),
        /ANMELDUNG_FEHLGESCHLAGEN/,
      );
    await assert.rejects(
      authenticate(q, { email: "sperre@example.de", password: PASSWORD }, "10.0.0.1", throttle),
      /ZU_VIELE_VERSUCHE/,
    );
    // Another address is unaffected, and the window expires.
    assert.equal(
      (await authenticate(q, { email: "sperre@example.de", password: PASSWORD }, "10.0.0.2", throttle)).email,
      "sperre@example.de",
    );
    clock += 15 * 60 * 1000 + 1;
    assert.equal(
      (await authenticate(q, { email: "sperre@example.de", password: PASSWORD }, "10.0.0.1", throttle)).email,
      "sperre@example.de",
    );
  } finally {
    await db.close();
  }
});
