/** Ab wann ein Abruf ohne ausdrückliches `since` Rechnungen holt. */
import { and, asc, eq } from "drizzle-orm";
import { runs } from "../db/schema.ts";
import type { accountRow } from "./accounts.ts";
import type { Ctx } from "./context.ts";

/**
 * Beim ersten Abruf das Startdatum des Kontos (ohne Startdatum ein Jahr vor `at`), danach 31 Tage vor dem Abruf
 * `covered`, bis zu dem lückenlos geholt ist, aber nie vor dem Startdatum.
 */
function windowStart(startDate: string | null, covered: string | null, at: string): string {
  if (!covered && startDate) return startDate;
  const d = new Date(covered ?? at);
  // Nach einem erfolgreichen Abruf 31 Tage zurück (Rechnungen erscheinen manchmal verspätet),
  // beim ersten Abruf ein Jahr; schon Abgeholtes überspringt der Abruf ohnehin
  d.setUTCDate(d.getUTCDate() - (covered ? 31 : 365));
  const since = d.toISOString().slice(0, 10);
  return startDate && startDate > since ? startDate : since;
}

/**
 * Nur erfolgreiche Abrufe zählen, die keine Lücke lassen: `since` nicht später als das Standardfenster an ihrer Stelle
 * oder als der Tag des vorigen gezählten Abrufs. Sonst verschiebt ein selbst gesetztes `since` (API, MCP) nichts.
 * Läufe von vor dieser Regel (`gapRule` false) zählen alle, wie damals.
 */
export function defaultSince(c: Ctx, account: ReturnType<typeof accountRow>): string {
  const covered = c.db
    .select({ startedAt: runs.startedAt, since: runs.since, gapRule: runs.gapRule })
    .from(runs)
    .where(and(eq(runs.accountId, account.id), eq(runs.status, "ok")))
    .orderBy(asc(runs.startedAt))
    .all()
    .reduce<string | null>(
      (last, run) =>
        !run.gapRule ||
        run.since <= windowStart(account.startDate, last, run.startedAt) ||
        (last !== null && run.since <= last.slice(0, 10))
          ? run.startedAt
          : last,
      null,
    );
  return windowStart(account.startDate, covered, c.iso());
}
