/**
 * Rezept cloudflare ohne Portal: Die Antworten der API sind erfunden.
 */
import { describe, expect, it } from "vitest";
import recipe from "../recipes/global/cloudflare/recipe.ts";
import { baseContext } from "../src/recipe/execute.ts";

const entry = (over: Record<string, unknown> = {}) => ({
  id: "h1",
  type: "invoice",
  occurred_at: "2026-10-01T10:00:00Z",
  amount: 5.25,
  currency: "usd",
  receipt_id: "IN-00000001",
  invoice_id: "00000000-0000-0000-0000-000000000001",
  ...over,
});

function list(items: unknown[], since = "2026-01-01") {
  const fetch = (async (input: URL) => {
    const history = input.pathname.endsWith("/billing/history");
    const result = history ? items : [{ id: "konto", name: "Beispiel" }];
    return Response.json({ success: true, result });
  }) as unknown as typeof globalThis.fetch;
  const ctx = { ...baseContext(recipe, { secrets: { token: "erfunden" } }), fetch };
  return recipe.listInvoices(ctx, { since });
}

describe("Rezept cloudflare: Betrag", () => {
  it("rechnet den Betrag in Cent, auch 0", async () => {
    const found = await list([entry(), entry({ receipt_id: "IN-00000002", amount: 0 })]);
    expect(found.map((i) => i.total)).toEqual([525, 0]);
  });

  it("scheitert an einem Eintrag im Zeitraum ohne Betrag, statt ihn still wegzulassen", async () => {
    await expect(list([entry(), entry({ amount: undefined })])).rejects.toThrow();
  });

  it("ein Eintrag ohne Betrag vor dem Stichtag oder ohne Dokument stört nicht", async () => {
    const found = await list([
      entry(),
      entry({ amount: undefined, occurred_at: "2025-01-01T00:00:00Z" }),
      entry({ amount: undefined, invoice_id: undefined }),
    ]);
    expect(found).toHaveLength(1);
  });
});
