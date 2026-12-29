import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start, type Run } from "../packages/floor-engine/src/engine.ts";
import {
  parseRevenue,
  attribution,
  recordRevenue,
  revenueSummary,
  type Query,
} from "../apps/api/src/revenue.ts";

function approvedRun(): Run {
  const r = start("https://github.com/niknight1403/Nexus-Tower", false, true);
  r.decision = {
    id: crypto.randomUUID(),
    proposalId: crypto.randomUUID(),
    decisionType: "DELEGATE_PIPELINE",
    targetFloors: [31, 38, 49, 46],
    rationale: "Test",
    snapshot: [],
    requiresApproval: false,
    status: "APPROVED",
  };
  return r;
}

test("Umsatz-Eingabe: Standardwerte und Ablehnung ungültiger Daten", () => {
  const parsed = parseRevenue({ externalTxId: " tx-1 ", amountCents: 9900 });
  assert.equal(parsed.externalTxId, "tx-1");
  assert.equal(parsed.amountCents, 9900);
  assert.equal(parsed.currency, "EUR");
  assert.equal(parsed.provider, "manual");
  assert.match(parsed.occurredAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(
    parseRevenue({
      externalTxId: "tx-2",
      amountCents: 100,
      currency: "usd",
      provider: "Stripe",
      occurredAt: "2026-12-01T10:00:00Z",
    }).currency,
    "USD",
  );
  for (const bad of [
    {},
    { externalTxId: "a b", amountCents: 100 },
    { externalTxId: "tx-1", amountCents: 0 },
    { externalTxId: "tx-1", amountCents: 10.5 },
    { externalTxId: "tx-1", amountCents: "100" },
    { externalTxId: "tx-1", amountCents: 100, currency: "JPY" },
    { externalTxId: "tx-1", amountCents: 100, provider: "<script>" },
    { externalTxId: "tx-1", amountCents: 100, occurredAt: "gestern" },
  ])
    assert.throws(() => parseRevenue(bad));
});

test("Umsatz-Attribution verlangt freigegebenen Apex-Beschluss", () => {
  assert.throws(() => attribution(undefined));
  assert.throws(() => attribution(start("", true, true)));
  const demo = start("", true, true);
  demo.decision = approvedRun().decision;
  assert.throws(() => attribution(demo), /Demo/);
  const pending = approvedRun();
  pending.decision!.status = "PENDING";
  assert.throws(() => attribution(pending), /nicht freigegeben/);
  const ok = approvedRun();
  assert.deepEqual(attribution(ok), {
    projectId: ok.projectId,
    apexDecisionId: ok.decision!.id,
    attributedFloorId: 50,
  });
});

test("Umsatz-Schnittstelle: Idempotenz und Konflikt mit In-Memory-Ablage", async () => {
  const rows = new Map<string, any>();
  const q: Query = async (sql, ...args) => {
    if (sql.startsWith("insert into revenue_events")) {
      if (rows.has(String(args[0]))) return [];
      const row = {
        external_tx_id: args[0],
        project_id: args[1],
        apex_decision_id: args[2],
        attributed_floor_id: args[3],
        provider: args[4],
        amount_cents: args[5],
        currency: args[6],
        occurred_at: args[7],
      };
      rows.set(String(args[0]), row);
      return [row];
    }
    if (
      sql.includes("from revenue_events where external_tx_id") &&
      args.length === 1
    )
      return rows.has(String(args[0])) ? [rows.get(String(args[0]))] : [];
    throw Error("unerwartete Abfrage: " + sql);
  };
  const r = approvedRun();
  const first = await recordRevenue(q, r, {
    externalTxId: "tx-1",
    amountCents: 9900,
    provider: "stripe",
  });
  assert.equal(first.created, true);
  assert.equal(first.revenue.apexDecisionId, r.decision!.id);
  assert.equal(first.revenue.attributedFloorId, 50);
  const second = await recordRevenue(q, r, {
    externalTxId: "tx-1",
    amountCents: 9900,
    provider: "stripe",
  });
  assert.equal(second.created, false);
  assert.equal(second.revenue.amountCents, 9900);
  await assert.rejects(
    recordRevenue(q, r, {
      externalTxId: "tx-1",
      amountCents: 1200,
      provider: "stripe",
    }),
    /bereits mit anderen Daten/,
  );
});

test("Umsatz-Zusammenfassung: Summen je Währung und Beschluss", async () => {
  const q: Query = async (sql) => {
    if (sql.includes("group by currency"))
      return [{ currency: "EUR", count: 2, amount_cents: 14800 }];
    if (sql.includes("group by apex_decision_id"))
      return [
        {
          apex_decision_id: "dec-1",
          currency: "EUR",
          count: 2,
          amount_cents: 14800,
        },
      ];
    if (sql.includes("order by occurred_at"))
      return [
        {
          external_tx_id: "tx-2",
          project_id: "p-1",
          apex_decision_id: "dec-1",
          attributed_floor_id: 50,
          provider: "stripe",
          amount_cents: 4900,
          currency: "EUR",
          occurred_at: "2026-12-02T10:00:00Z",
        },
      ];
    throw Error("unerwartete Abfrage: " + sql);
  };
  assert.deepEqual(await revenueSummary(q, "p-1"), {
    projectId: "p-1",
    totals: [{ currency: "EUR", count: 2, amountCents: 14800 }],
    decisions: [
      { apexDecisionId: "dec-1", currency: "EUR", count: 2, amountCents: 14800 },
    ],
    recent: [
      {
        externalTxId: "tx-2",
        projectId: "p-1",
        apexDecisionId: "dec-1",
        attributedFloorId: 50,
        provider: "stripe",
        amountCents: 4900,
        currency: "EUR",
        occurredAt: "2026-12-02T10:00:00.000Z",
      },
    ],
  });
});

test("PGlite: Verbuchung, Idempotenz und Zusammenfassung", async () => {
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tower-revenue-"));
  const { q, save } = await import("../apps/api/src/store.ts");
  const { recordRevenue, revenueSummary } = await import(
    "../apps/api/src/revenue.ts"
  );
  const r = approvedRun();
  await save(r);
  const first = await recordRevenue(q, r, {
    externalTxId: "tx-1001",
    amountCents: 9900,
    provider: "stripe",
    occurredAt: "2026-12-01T10:00:00Z",
  });
  assert.equal(first.created, true);
  assert.equal(first.revenue.attributedFloorId, 50);
  assert.equal(first.revenue.projectId, r.projectId);
  assert.equal(first.revenue.apexDecisionId, r.decision!.id);
  const repeat = await recordRevenue(q, r, {
    externalTxId: "tx-1001",
    amountCents: 9900,
    provider: "stripe",
  });
  assert.equal(repeat.created, false);
  await recordRevenue(q, r, {
    externalTxId: "tx-1002",
    amountCents: 4900,
    currency: "EUR",
    provider: "digistore24",
    occurredAt: "2026-12-02T10:00:00Z",
  });
  await assert.rejects(
    recordRevenue(q, r, {
      externalTxId: "tx-1001",
      amountCents: 1200,
      provider: "stripe",
    }),
    /bereits mit anderen Daten/,
  );
  const summary = await revenueSummary(q, r.projectId);
  assert.deepEqual(summary.totals, [
    { currency: "EUR", count: 2, amountCents: 14800 },
  ]);
  assert.equal(summary.decisions.length, 1);
  assert.equal(summary.decisions[0].apexDecisionId, r.decision!.id);
  assert.equal(summary.recent.length, 2);
  assert.equal(summary.recent[0].externalTxId, "tx-1002");
});
