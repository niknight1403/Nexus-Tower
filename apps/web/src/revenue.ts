export interface RevenueSummary {
  projectId: string;
  totals: { currency: string; count: number; amountCents: number }[];
  decisions: {
    apexDecisionId: string;
    currency: string;
    count: number;
    amountCents: number;
  }[];
  recent: {
    externalTxId: string;
    projectId: string;
    apexDecisionId: string;
    attributedFloorId: 50;
    provider: string;
    amountCents: number;
    currency: string;
    occurredAt: string;
  }[];
}

export async function loadRevenue(): Promise<RevenueSummary> {
  const res = await fetch("/api/tower/revenue/summary");
  const data = await res.json();
  if (!res.ok)
    throw Error(data?.error ?? "Umsatzübersicht nicht verfügbar");
  return data as RevenueSummary;
}

export async function bookRevenue(input: {
  externalTxId: string;
  amountCents: number;
  provider: string;
}) {
  const res = await fetch("/api/tower/revenue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data?.error ?? "Buchung fehlgeschlagen");
  return data as {
    created: boolean;
    revenue: RevenueSummary["recent"][number];
  };
}
