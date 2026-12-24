/** Stand für die Punkte in der Navigation. Teil von createService (../service.ts). */
import { desc, eq } from "drizzle-orm";
import { deliveries, runs } from "../db/schema.ts";
import type { Ctx } from "./context.ts";
import { accountsWithQuestion } from "./held-invoices.ts";

/** Was Handeln braucht, für die Punkte in der Navigation */
export function overview(c: Ctx) {
  const latest = c.db
    .select({ accountId: runs.accountId, status: runs.status, startedAt: runs.startedAt })
    .from(runs)
    .orderBy(desc(runs.startedAt))
    .all();
  const seen = new Set<string>();
  // Ein Konto mit offener Frage „An die Ziele senden?“ (#84) braucht Handeln wie eines mit Fehler, zählt aber einmal
  const attention = new Set(accountsWithQuestion(c));
  for (const run of latest) {
    if (seen.has(run.accountId)) continue;
    seen.add(run.accountId);
    if (run.status === "failed" || run.status === "login_required" || run.status === "waiting")
      attention.add(run.accountId);
  }
  const failedDeliveries = c.db
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(eq(deliveries.status, "failed"))
    .all().length;
  return {
    accountsNeedingAttention: attention.size,
    failedDeliveries,
    fetchingAll: c.state.batch !== null,
  };
}
