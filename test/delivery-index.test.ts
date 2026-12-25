/** Zustellungen werden je Rechnung gesucht (Liste, Verwerfen, Löschen): dafür gibt es einen Index */
import { expect, it } from "vitest";
import { runService } from "./run-helpers.ts";

it("sucht Zustellungen einer Rechnung über einen Index", async () => {
  const s = await runService();
  const plan = s.db.$client
    .query("EXPLAIN QUERY PLAN SELECT * FROM deliveries WHERE invoice_id = 'x'")
    .all() as { detail: string }[];
  expect(plan.map((p) => p.detail).join()).toContain("deliveries_invoice_idx");
  await s.cleanup();
});
