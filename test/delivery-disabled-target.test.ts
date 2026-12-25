/** Wartende Zustellungen eines ausgeschalteten Ziels halten die der anderen Ziele nicht auf */
import { expect, it } from "vitest";
import { accounts, deliveries, invoices, webhooks } from "../src/server/db/schema.ts";
import { storeInvoiceFile } from "../src/server/storage.ts";
import { runService } from "./run-helpers.ts";

it("stellt an ein Ziel zu, auch wenn 51 ältere Zustellungen eines ausgeschalteten warten", async () => {
  const sent: string[] = [];
  const s = await runService(undefined, {
    fetch: (async (url: string) => {
      sent.push(String(url));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch,
  });
  const { db } = s;
  const file = await storeInvoiceFile(
    s.dir,
    "beispiel",
    "r",
    "pdf",
    new TextEncoder().encode("%PDF-1.4\n%%EOF\n"),
  );
  db.insert(accounts).values({ id: "a", recipeId: "beispiel", name: "Privat" }).run();
  db.insert(webhooks)
    .values([
      { id: "aus", name: "Aus", url: "https://aus.example/", enabled: false },
      { id: "an", name: "An", url: "https://an.example/" },
    ])
    .run();
  for (let i = 0; i < 52; i++) {
    db.insert(invoices)
      .values({
        id: `i${i}`,
        recipeId: "beispiel",
        accountId: "a",
        invoiceId: `r${i}`,
        date: "2026-11-01",
        kind: "pdf",
        path: file.path,
        sha256: file.sha256,
        size: file.size,
      })
      .run();
    db.insert(deliveries)
      .values({
        id: `d${i}`,
        webhookId: i < 51 ? "aus" : "an",
        invoiceId: `i${i}`,
        nextAttemptAt: i < 51 ? "2026-01-01T00:00:00.000Z" : "2026-02-01T00:00:00.000Z",
      })
      .run();
  }
  await s.service.processDueDeliveries();
  expect(sent).toEqual(["https://an.example/"]);
  await s.cleanup();
});
