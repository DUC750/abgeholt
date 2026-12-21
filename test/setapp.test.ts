/**
 * Rezept setapp ohne Portal: Umwandlung der Quittungen aus `user-api.setapp.com/v1/invoices` und der Weg zur
 * Paddle-Rechnungsseite. Alle Werte sind erfunden.
 */
import type { APIRequestContext, BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vitest";
import recipe, {
  receiptUrl,
  type SetappInvoice,
  signInWithCode,
  toInvoices,
} from "../recipes/global/setapp/recipe.ts";
import { LoginRequiredError, RecipeStepError } from "../src/recipe/contract.ts";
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
      post: async () => answer({ accessToken: "t", expiresAt: 0 }),
      get: async () => answer({ data: [receipt({ amount: undefined as unknown as number })] }),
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

describe("Rezept setapp: Sitzung läuft mitten im Abruf ab", () => {
  /** Kontext, dessen Sitzung (`/api/session/access-token`) mit `status` und `body` antwortet */
  function ctxWithSession(status: number, body: unknown) {
    const request = {
      post: async () => ({
        ok: () => status < 400,
        status: () => status,
        json: async () => body,
      }),
    };
    return {
      ...baseContext(recipe, { secrets: {} }),
      page: {} as Page,
      context: { request } as unknown as BrowserContext,
      download: async () => ({ bytes: new Uint8Array() }),
      fetchFile: async () => ({ status: 200, contentType: "", bytes: new Uint8Array() }),
    };
  }

  /** Der Fehler des Rezepts, auch wenn ein Schritt (`ctx.step`) ihn verpackt */
  async function failure(promise: Promise<unknown>): Promise<Error> {
    const error = await promise.then(
      () => expect.unreachable("der Abruf sollte scheitern"),
      (e: Error) => e,
    );
    return error instanceof RecipeStepError ? (error.cause as Error) : error;
  }

  it("meldet eine Sitzung ohne Token als Anmeldung nötig, in der Liste und beim Download, sonst steht das Konto auf fehlgeschlagen und niemand meldet sich an", async () => {
    // So antwortet Setapp ohne Anmeldung: 401 ohne Token
    const ctx = ctxWithSession(401, {});
    const listed = await failure(recipe.listInvoices(ctx, { since: SINCE }));
    expect(listed).toBeInstanceOf(LoginRequiredError);
    expect(listed.message).toContain("please log in again");
    const downloaded = await failure(
      recipe.download(ctx, { id: "SA0000000X1", date: "2026-12-01" }),
    );
    expect(downloaded).toBeInstanceOf(LoginRequiredError);
  });

  it("meldet eine Sitzung, die mit 200 eine Seite statt JSON liefert, als gewöhnlichen Fehler, sonst hieße eine Wartungsseite „Anmeldung nötig“", async () => {
    const request = {
      post: async () => ({
        ok: () => true,
        status: () => 200,
        json: async () => {
          throw new SyntaxError("Unexpected token \x27<\x27");
        },
      }),
    };
    const ctx = { ...ctxWithSession(200, {}), context: { request } as unknown as BrowserContext };
    const error = await failure(recipe.listInvoices(ctx, { since: SINCE }));
    expect(error).not.toBeInstanceOf(LoginRequiredError);
  });

  it("meldet 403 als gewöhnlichen Fehler: so antwortet Setapp ohne `origin`, angemeldet oder nicht", async () => {
    const error = await failure(recipe.listInvoices(ctxWithSession(403, {}), { since: SINCE }));
    expect(error).not.toBeInstanceOf(LoginRequiredError);
    expect(error.message).toContain("HTTP 403");
  });

  it("schickt beim Holen des Tokens `origin` mit, sonst lehnt Setapp auch eine gültige Sitzung ab", async () => {
    const sent: unknown[] = [];
    const request = {
      post: async (_url: string, options?: { headers?: Record<string, string> }) => {
        sent.push(options?.headers?.origin);
        return { ok: () => false, status: () => 401, json: async () => ({}) };
      },
    };
    const ctx = { ...ctxWithSession(401, {}), context: { request } as unknown as BrowserContext };
    await failure(recipe.listInvoices(ctx, { since: SINCE }));
    expect(sent).toEqual(["https://account.setapp.com"]);
  });

  it("meldet eine Sitzung, die mit 200 ohne Token antwortet, als Anmeldung nötig", async () => {
    const error = await failure(recipe.listInvoices(ctxWithSession(200, {}), { since: SINCE }));
    expect(error).toBeInstanceOf(LoginRequiredError);
  });

  it("meldet einen Serverfehler der Sitzung als gewöhnlichen Fehler, sonst hieße ein Ausfall „Anmeldung nötig“", async () => {
    const error = await failure(recipe.listInvoices(ctxWithSession(500, {}), { since: SINCE }));
    expect(error).not.toBeInstanceOf(LoginRequiredError);
    expect(error.message).toContain("HTTP 500");
  });
});

describe("Rezept setapp: Passwort oder Einmalcode", () => {
  it("meldet mit Code an, wenn im Passwortfeld nichts oder „code“ steht, sonst probierte es ein falsches Passwort bei MacPaw ID", () => {
    expect(signInWithCode("")).toBe(true);
    expect(signInWithCode("  ")).toBe(true);
    expect(signInWithCode("code")).toBe(true);
    expect(signInWithCode(" Code ")).toBe(true);
  });

  it("nimmt ein anderes Passwort als Passwort, auch wenn es „code“ enthält", () => {
    expect(signInWithCode("erfunden-123")).toBe(false);
    expect(signInWithCode("codeword")).toBe(false);
  });
});
