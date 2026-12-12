/**
 * Rezept setapp ohne Portal: Umwandlung der Quittungen aus `user-api.setapp.com/v1/invoices` und der Weg zur
 * Paddle-Rechnungsseite. Alle Werte sind erfunden.
 */
import type { APIRequestContext, BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vitest";
import recipe, {
  receiptUrl,
  type SetappInvoice,
  toInvoices,
} from "../recipes/global/setapp/recipe.ts";
import { RecipeStepError } from "../src/recipe/contract.ts";
import { baseContext } from "../src/recipe/execute.ts";

const SINCE = "2020-01-01";

const receipt = (over: Partial<SetappInvoice> = {}): SetappInvoice => ({
  id: "SA0000000X1",
  payment_date: 1_796_083_200, // 2026-12-01T00:00:00Z
  amount: 11.89,
  currency: "usd",
  status: "paid",
  ...over,
});

/** Antwortet auf jede Anfrage mit Status und Location; merkt sich die Anfragen */
function fakeRequest(status: number, location?: string) {
  const calls: {
    url: string;
    headers: Record<string, string> | undefined;
    maxRedirects: number | undefined;
  }[] = [];
  const request = {
    get: async (
      url: string,
      options?: { headers?: Record<string, string>; maxRedirects?: number },
    ) => {
      calls.push({ url, headers: options?.headers, maxRedirects: options?.maxRedirects });
      return {
        status: () => status,
        headers: () => (location ? { location } : {}),
      };
    },
  } as unknown as APIRequestContext;
  return { request, calls };
}

describe("Rezept setapp: Liste", () => {
  it("wandelt eine bezahlte Quittung in Datum, Cent und Währung", () => {
    expect(toInvoices([receipt()], SINCE)).toEqual([
      {
        id: "SA0000000X1",
        date: "2026-12-01",
        total: 1189,
        currency: "USD",
        title: "Setapp membership",
      },
    ]);
  });

  it("rundet Beträge auf ganze Cent", () => {
    expect(toInvoices([receipt({ amount: 9.99 })], SINCE)[0]?.total).toBe(999);
    expect(toInvoices([receipt({ amount: 0.29 })], SINCE)[0]?.total).toBe(29);
  });

  it("überspringt Quittungen, die nicht bezahlt sind", () => {
    expect(
      toInvoices([receipt({ status: "refunded" }), receipt({ id: "SA0000000X2" })], SINCE),
    ).toHaveLength(1);
  });

  it("überspringt Quittungen vor since", () => {
    expect(toInvoices([receipt()], "2026-12-02")).toEqual([]);
  });

  it("lässt eine ausdrücklich leere Liste leer", () => {
    expect(toInvoices([], SINCE)).toEqual([]);
  });

  it("scheitert an einer Quittung im Zeitraum ohne Kennung, Datum, Betrag oder Währung", () => {
    const broken = (over: Record<string, unknown>) => [receipt(over as Partial<SetappInvoice>)];
    expect(() => toInvoices(broken({ id: "" }), SINCE)).toThrow(/no ID/);
    expect(() => toInvoices(broken({ payment_date: undefined }), SINCE)).toThrow(/no date/);
    expect(() => toInvoices(broken({ amount: undefined }), SINCE)).toThrow(/no amount/);
    expect(() => toInvoices(broken({ currency: undefined }), SINCE)).toThrow(/no currency/);
  });
});

describe("Rezept setapp: Weg zur Paddle-Seite", () => {
  it("folgt der Umleitung zu Paddle und schickt das Token als Header, nicht in der Adresse", async () => {
    const paddle = "https://my.paddle.com/receipt/1-2/3-abc";
    const { request, calls } = fakeRequest(301, paddle);
    expect(await receiptUrl(request, "SA0000000X1", "secret-token")).toBe(paddle);
    expect(calls[0]?.url).not.toContain("secret-token");
    expect(calls[0]?.headers?.authorization).toBe("Bearer secret-token");
  });

  it("folgt der Umleitung nicht selbst, damit das Token nicht zu Paddle geht", async () => {
    const { request, calls } = fakeRequest(302, "https://my.paddle.com/receipt/1-2/3-abc");
    await receiptUrl(request, "SA0000000X1", "secret-token");
    expect(calls[0]?.maxRedirects).toBe(0);
  });

  it("scheitert ohne Token in der Meldung, wenn Setapp nicht zu Paddle umleitet", async () => {
    const { request } = fakeRequest(401);
    await expect(receiptUrl(request, "SA0000000X1", "secret-token")).rejects.toThrow(
      /^Receipt does not lead to Paddle \(HTTP 401\)$/,
    );
  });

  it("lehnt eine Umleitung zu einem anderen Host ab", async () => {
    const { request } = fakeRequest(302, "https://example.com/receipt");
    await expect(receiptUrl(request, "SA0000000X1", "t")).rejects.toThrow(/Paddle/);
  });
});

describe("Rezept setapp: Abruf der Liste", () => {
  it("meldet eine Quittung ohne Betrag im Schritt „Read receipts“, nicht als unbekannten Schritt", async () => {
    const answer = (body: unknown) => ({
      ok: () => true,
      status: () => 200,
      json: async () => body,
    });
    const request = {
      get: async (url: string) =>
        url.endsWith("/api/auth/session")
          ? answer({ accessToken: "t" })
          : answer({ data: [receipt({ amount: undefined as unknown as number })] }),
    };
    const base = baseContext(recipe, { secrets: {} });
    const ctx = {
      ...base,
      page: {} as Page,
      context: { request } as unknown as BrowserContext,
      download: async () => ({ bytes: new Uint8Array() }),
      fetchFile: async () => ({ status: 200, contentType: "", bytes: new Uint8Array() }),
    };
    const error = await recipe.listInvoices(ctx, { since: SINCE }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RecipeStepError);
    expect((error as RecipeStepError).step).toBe("Read receipts");
    expect((error as RecipeStepError).message).toMatch(/no amount/);
  });
});
