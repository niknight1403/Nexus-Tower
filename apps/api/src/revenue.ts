import type { Run } from "../../../packages/floor-engine/src/engine.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

const CURRENCIES = ["EUR", "USD", "GBP", "CHF"] as const;
const COLUMNS =
  "external_tx_id, project_id, apex_decision_id, attributed_floor_id, provider, amount_cents, currency, occurred_at";

export interface ParsedRevenue {
  externalTxId: string;
  amountCents: number;
  currency: string;
  provider: string;
  occurredAt: string;
}

export interface RevenueRecord extends ParsedRevenue {
  projectId: string;
  apexDecisionId: string;
  attributedFloorId: 50;
}

export function parseRevenue(body: unknown): ParsedRevenue {
  const b = (body ?? {}) as Record<string, unknown>;
  const externalTxId =
    typeof b.externalTxId === "string" ? b.externalTxId.trim() : "";
  if (!/^[\w.:-]{1,120}$/.test(externalTxId))
    throw Error(
      "Transaktions-ID ungültig (1–120 Zeichen: Buchstaben, Ziffern, . _ : -)",
    );
  const amountCents = b.amountCents;
  if (
    typeof amountCents !== "number" ||
    !Number.isSafeInteger(amountCents) ||
    amountCents <= 0 ||
    amountCents > 1_000_000_000
  )
    throw Error("Betrag muss als positive Ganzzahl in Cent angegeben werden");
  const currency =
    b.currency === undefined
      ? "EUR"
      : typeof b.currency === "string"
        ? b.currency.trim().toUpperCase()
        : "";
  if (!(CURRENCIES as readonly string[]).includes(currency))
    throw Error("Währung wird nicht unterstützt (EUR, USD, GBP, CHF)");
  const provider =
    b.provider === undefined
      ? "manual"
      : typeof b.provider === "string"
        ? b.provider.trim()
        : "";
  if (!/^[\w .-]{1,40}$/.test(provider))
    throw Error("Anbieter ungültig (1–40 Zeichen)");
  let occurredAt = new Date().toISOString();
  if (b.occurredAt !== undefined) {
    const t = Date.parse(String(b.occurredAt));
    if (Number.isNaN(t)) throw Error("Zeitpunkt ungültig (ISO-8601 erwartet)");
    occurredAt = new Date(t).toISOString();
  }
  return { externalTxId, amountCents, currency, provider, occurredAt };
}

export function attribution(run: Run | undefined) {
  const decision = run?.decision;
  if (!run || !decision) throw Error("Kein Apex-Beschluss im aktuellen Lauf");
  if (run.demo) throw Error("Demo-Läufe buchen keinen Umsatz");
  if (decision.status !== "APPROVED")
    throw Error("Apex-Beschluss ist nicht freigegeben");
  return {
    projectId: run.projectId,
    apexDecisionId: decision.id,
    attributedFloorId: 50 as const,
  };
}

function toRecord(row: Record<string, any>): RevenueRecord {
  return {
    externalTxId: String(row.external_tx_id),
    projectId: String(row.project_id),
    apexDecisionId: String(row.apex_decision_id),
    attributedFloorId: 50,
    provider: String(row.provider),
    amountCents: Number(row.amount_cents),
    currency: String(row.currency),
    occurredAt: new Date(row.occurred_at).toISOString(),
  };
}

export async function recordRevenue(
  q: Query,
  run: Run | undefined,
  body: unknown,
) {
  const parsed = parseRevenue(body);
  const a = attribution(run);
  const inserted = await q(
    "insert into revenue_events(external_tx_id,project_id,apex_decision_id,attributed_floor_id,provider,amount_cents,currency,occurred_at) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(external_tx_id) do nothing returning " +
      COLUMNS,
    parsed.externalTxId,
    a.projectId,
    a.apexDecisionId,
    a.attributedFloorId,
    parsed.provider,
    parsed.amountCents,
    parsed.currency,
    parsed.occurredAt,
  );
  if (inserted.length) return { created: true, revenue: toRecord(inserted[0]) };
  const existing = (
    await q(
      "select " +
        COLUMNS +
        " from revenue_events where external_tx_id=$1",
      parsed.externalTxId,
    )
  )[0];
  if (!existing) throw Error("Buchung konnte nicht gespeichert werden");
  const same =
    String(existing.project_id) === a.projectId &&
    Number(existing.amount_cents) === parsed.amountCents &&
    String(existing.currency) === parsed.currency &&
    String(existing.provider) === parsed.provider;
  if (!same)
    throw Error("Transaktions-ID ist bereits mit anderen Daten verbucht");
  return { created: false, revenue: toRecord(existing) };
}

export async function revenueSummary(q: Query, projectId: string) {
  const totals = await q(
    "select currency, count(*)::int as count, coalesce(sum(amount_cents),0)::float8 as amount_cents from revenue_events where project_id=$1 group by currency order by currency",
    projectId,
  );
  const decisions = await q(
    "select apex_decision_id, currency, count(*)::int as count, coalesce(sum(amount_cents),0)::float8 as amount_cents from revenue_events where project_id=$1 group by apex_decision_id, currency order by amount_cents desc",
    projectId,
  );
  const recent = await q(
    "select " +
      COLUMNS +
      " from revenue_events where project_id=$1 order by occurred_at desc, external_tx_id limit 20",
    projectId,
  );
  return {
    projectId,
    totals: totals.map((r) => ({
      currency: String(r.currency),
      count: Number(r.count),
      amountCents: Number(r.amount_cents),
    })),
    decisions: decisions.map((r) => ({
      apexDecisionId: String(r.apex_decision_id),
      currency: String(r.currency),
      count: Number(r.count),
      amountCents: Number(r.amount_cents),
    })),
    recent: recent.map(toRecord),
  };
}
