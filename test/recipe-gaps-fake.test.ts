/**
 * Rezepte melden fehlende Belege als Fehler statt „ok“: Antworten der Portale nachgestellt, ohne Browser und ohne
 * Netz. Alle Werte sind erfunden. Die Rezepte im Browser prüft recipe-gaps-browser.test.ts.
 */
import { describe, expect, it } from "vitest";
import bambulab from "../recipes/de/bambulab/recipe.ts";
import handyvertrag from "../recipes/de/handyvertrag/recipe.ts";
import cloudflare from "../recipes/global/cloudflare/recipe.ts";
import { baseContext } from "../src/recipe/execute.ts";

interface Answer {
  status?: number;
  type?: string;
  url?: string;
}

const SHOW_ALL = "https://service.handyvertrag.de/mytariff/invoice/showAll";

/** handyvertrag.de: die Links der Liste und je PDF-Adresse eine Antwort */
function handy(answers: Record<string, Answer | Error>, session = SHOW_ALL) {
  const links = Object.keys(answers).map((id) => ({
    id: `2026-11-01-${id}`,
    date: "2026-11-01",
    title: "Rechnung",
    url: `/mytariff/invoice/showPDF/${id}`,
  }));
  const fetch = async (url: string) => {
    const answer: Answer | Error =
      url === SHOW_ALL ? { url: session, type: "text/html" } : answers[url.split("/").pop()!]!;
    if (answer instanceof Error) throw answer;
    return {
      status: () => answer.status ?? 200,
      headers: () => ({ "content-type": answer.type ?? "application/pdf" }),
      url: () => answer.url ?? url,
    };
  };
  const page = { goto: async () => null, evaluate: async () => links, request: { fetch } };
  const ctx = { ...baseContext(handyvertrag, { secrets: {} }), page, context: {} };
  return handyvertrag.listInvoices(ctx as never, { since: "2026-01-01" });
}

const html: Answer = { type: "text/html" };

describe("Rezept handyvertrag-de: Fehlerseite statt PDF", () => {
  it.each([500, 503, 429, 403])(
    "scheitert an HTTP %i, statt die Rechnung wegzulassen",
    async (s) => {
      await expect(handy({ a: {}, b: { status: s, type: "text/html" } })).rejects.toThrow(`${s}`);
    },
  );

  it("scheitert an einem Netzfehler", async () => {
    await expect(handy({ a: {}, b: new Error("socket hang up") })).rejects.toThrow("socket");
  });

  it("meldet eine abgelaufene Sitzung als Anmeldung nötig", async () => {
    const error = await handy({ a: {}, b: html }, "https://service.handyvertrag.de/").catch(
      (e: unknown) => e as Error & { cause?: Error },
    );
    expect((error as { cause?: Error }).cause?.name).toBe("LoginRequiredError");
  });

  it("scheitert, wenn keine Rechnung im Zeitraum ein PDF ist", async () => {
    await expect(handy({ a: html, b: html })).rejects.toThrow(/PDF/);
  });

  it("überspringt einzelne tote Links (HTML oder 404) neben echten PDFs", async () => {
    const found = await handy({ a: {}, b: html, c: { status: 404, type: "text/html" } });
    expect(found.map((i) => i.id)).toEqual(["2026-11-01-a"]);
  });

  it("ein Konto ohne Rechnungen bleibt ok", async () => {
    expect(await handy({})).toEqual([]);
  });
});

/** Bambu-Store, der immer noch eine Seite Bestellungen hat */
function bambu(since: string) {
  const order = (n: number) => ({
    orderCode: `O${n}`,
    createTime: Date.parse("2026-11-01"),
    netPayment: 1,
    invoice: [],
  });
  const data = { total: 10_000, records: [order(1)] };
  const request = { postData: () => "{}", headers: () => ({}) };
  const page = {
    goto: async () => null,
    waitForResponse: async () => ({ request: () => request, json: async () => ({ data }) }),
  };
  const post = async () => ({ ok: () => true, json: async () => ({ data }) });
  const ctx = {
    ...baseContext(bambulab, { secrets: {} }),
    page,
    context: { request: { post } },
  };
  return bambulab.listInvoices(ctx as never, { since });
}

describe("Rezept bambulab-de: Obergrenze beim Blättern", () => {
  it("scheitert, wenn sie vor dem Stichtag erreicht ist", async () => {
    await expect(bambu("2026-01-01")).rejects.toThrow(/Seiten/);
  });
});

const item = {
  id: "h",
  occurred_at: "2026-10-01T10:00:00Z",
  amount: 1,
  currency: "usd",
  receipt_id: "IN-1",
  invoice_id: "i-1",
};

/** Cloudflare mit `accountPages` Seiten Konten und `historyPages` Seiten Historie je Konto */
function cf(accountPages: number, historyPages: number) {
  const fetch = (async (input: URL) => {
    const page = Number(input.searchParams.get("page") ?? 1);
    const history = input.pathname.endsWith("/billing/history");
    const total_pages = history ? historyPages : accountPages;
    const result = history ? [item] : [{ id: `konto-${page}`, name: "Beispiel" }];
    return Response.json({ success: true, result, result_info: { page, total_pages } });
  }) as unknown as typeof globalThis.fetch;
  const ctx = { ...baseContext(cloudflare, { secrets: { token: "erfunden" } }), fetch };
  return cloudflare.listInvoices(ctx, { since: "2026-01-01" });
}

describe("Rezept cloudflare: Blättern", () => {
  it("liest auch die Konten hinter der ersten Seite", async () => {
    const found = await cf(2, 1);
    expect(found.map((i) => (i.data as { accountId: string }).accountId)).toEqual([
      "konto-1",
      "konto-2",
    ]);
  });

  it("scheitert an der Obergrenze der Konten und der Historie", async () => {
    await expect(cf(1000, 1)).rejects.toThrow(/pages/);
    await expect(cf(1, 1000)).rejects.toThrow(/pages/);
  });
});
