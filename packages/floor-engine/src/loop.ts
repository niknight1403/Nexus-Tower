import type { Run, Output } from "./engine.ts";
export function repairLimit(value: unknown) {
  if (value === undefined) return 2;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 3
  )
    throw Error("Korrekturlimit 0–3");
  return value;
}
export function advance(r: Run, i: 3 | 9 | 10, out: Output) {
  const drafts = r.artifacts.filter((a) => [3, 10].includes(a.sourceFloorId));
  const used = drafts.filter((a) => a.sourceFloorId === 10).length;
  const limit = repairLimit(r.maxRepairs);
  out.round = used + (i === 10 ? 1 : 0);
  const stop = (reason: string, message: string) => {
    out.blocked = true;
    out.reason = reason;
    out.message = message;
    out.loopState = "STOPPED";
  };
  if (i !== 9) {
    if (out.blocked || typeof out.diff !== "string" || !out.diff.trim())
      return stop("NO_PATCH", out.blocked ? out.message : "Kein Patch erzeugt");
    if (drafts.some((a) => a.content.diff === out.diff))
      return stop(
        "DUPLICATE",
        "Identischer Patch bereits geprüft. Schleife gestoppt.",
      );
    out.loopState = "VERIFY";
    r.queue.unshift(9);
    return;
  }
  const draft = drafts.at(-1);
  out.draftId = draft?.id;
  if (!draft || draft.content.diff !== out.diff)
    return stop(
      "UNVERIFIED",
      out.blocked ? out.message : "Patch-Zuordnung fehlt",
    );
  if (!out.blocked && out.testsPassed === true && out.exitCode === 0) {
    out.loopState = "PASSED";
    return;
  }
  if (!out.blocked || out.reason !== "TEST_FAILED")
    return stop(
      String(out.reason ?? "UNVERIFIED"),
      out.blocked ? out.message : "Testnachweis fehlt",
    );
  if (used >= limit)
    return stop("LIMIT", "Test fehlgeschlagen. Korrekturlimit erreicht.");
  out.loopState = "REPAIR";
  out.message += " · Korrektur " + (used + 1) + " von " + limit;
  r.queue.unshift(10);
}
