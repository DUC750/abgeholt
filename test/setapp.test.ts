/**
 * Rezept setapp ohne Portal: Umwandlung der Quittungen aus `user-api.setapp.com/v1/invoices` und der Weg zur
 * Paddle-Rechnungsseite. Alle Werte sind erfunden.
 */
import { type APIRequestContext, type BrowserContext, chromium, type Page } from "playwright";
import { describe, expect, it } from "vitest";
import recipe, {
  receiptUrl,
  type SetappInvoice,
  toInvoices,
} from "../recipes/global/setapp/recipe.ts";
import { type Credentials, LoginRequiredError, RecipeStepError } from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

const SINCE = "2020-01-01";

/** Anmeldeseite wie bei MacPaw ID, nur mit dem, was das Rezept bedient; nach Erfolg geht es zurück zu Setapp */
const MACPAW_PAGE = `<!doctype html><html lang="en"><body>
<div role="region" aria-label="Privacy"><button onclick="this.parentElement.remove()">Close</button></div>
<main><input type="email" placeholder="Email" aria-label="Email"><button id="next">Continue</button></main>
<script>
  const main = document.querySelector("main");
  const home = () => { location.href = "https://account.setapp.com/"; };
  document.querySelector("#next").onclick = () => {
    main.innerHTML = '<input type="password"><button id="in">Sign in</button><button id="code">Use sign-in code</button>';
    document.querySelector("#in").onclick = async () => {
      const field = document.querySelector("[type=password]");
      await sendPassword(field.value);
      if (field.value === "richtig") home(); else field.setAttribute("aria-invalid", "true");
    };
    document.querySelector("#code").onclick = () => {
      main.innerHTML = '<input autocomplete="one-time-code">';
      const field = document.querySelector("input");
      field.oninput = async () => { if (field.value.length === 6) { await sendCode(field.value); home(); } };
    };
  };
</script></body></html>`;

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

describe("Rezept setapp: Anmeldewege", () => {
  /** MacPaw ID als Attrappe: E-Mail, dann Passwort oder Code; jedes Passwort außer „richtig“ wird abgelehnt */
  async function signIn(
    credentials: Credentials,
    portal: {
      macpaw?: string;
      foreign?: string;
      staleToken?: boolean;
      signedInAtMacPaw?: boolean;
    } = {},
  ) {
    const browser = await chromium.launch();
    const passwords: string[] = [];
    const codes: string[] = [];
    let mailsRead = 0;
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.exposeFunction("sendPassword", (value: string) => passwords.push(value));
      await page.exposeFunction("sendCode", (value: string) => codes.push(value));
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/signin")
          // Kein 302: Umgeleitete Anfragen sieht page.route nicht, sie gingen ans echte Portal
          return route.fulfill({
            contentType: "text/html",
            body: '<script>location.replace("https://id.macpaw.com/sign-in")</script>',
          });
        if (url.host === "id.macpaw.com")
          return route.fulfill({ contentType: "text/html", body: portal.macpaw ?? MACPAW_PAGE });
        if (url.host === "sso.example.org")
          return route.fulfill({ contentType: "text/html", body: portal.foreign });
        return route.fulfill({ contentType: "text/html", body: "<h1>Setapp</h1>" });
      });
      const signedIn = () =>
        portal.signedInAtMacPaw || codes.includes("123456") || passwords.includes("richtig");
      const tokenGiven = () => signedIn() || portal.staleToken;
      context.request.post = (async () => ({
        ok: tokenGiven,
        status: () => (tokenGiven() ? 200 : 401),
        json: async () => ({ accessToken: "t" }),
      })) as unknown as typeof context.request.post;
      context.request.get = (async () => ({
        ok: signedIn,
      })) as unknown as typeof context.request.get;
      const base = baseContext(recipe, {
        secrets: {},
        mailCode: async () => {
          mailsRead++;
          return "123456";
        },
      });
      const error = await recipe.login!(browserContext(base, page, context), credentials).then(
        () => null,
        (e: Error) => e,
      );
      return { error, passwords, codes, mailsRead };
    } finally {
      await browser.close();
    }
  }

  it("meldet mit Code per E-Mail an, ohne ein Passwort zu probieren", async () => {
    const result = await signIn({ method: "email-code", username: "u@example.com", password: "" });
    expect(result).toEqual({ error: null, passwords: [], codes: ["123456"], mailsRead: 1 });
  });

  it("meldet mit Passwort an, auch wenn es „code“ heißt, und fordert keinen Code an", async () => {
    const ok = await signIn({ method: "password", username: "u@example.com", password: "richtig" });
    expect(ok).toEqual({ error: null, passwords: ["richtig"], codes: [], mailsRead: 0 });
    const word = await signIn({ method: "password", username: "u@example.com", password: "code" });
    expect(word.passwords).toEqual(["code"]);
  });

  it("nennt ein abgelehntes Passwort und wechselt nicht still zum Code", async () => {
    const result = await signIn({
      method: "password",
      username: "u@example.com",
      password: "falsch",
    });
    expect(result.error?.message).toContain("rejected the password");
    expect(result).toMatchObject({ passwords: ["falsch"], codes: [], mailsRead: 0 });
  });

  it("meldet neu an, wenn Setapp noch ein abgelaufenes Token liefert, statt fertig zu melden", async () => {
    const result = await signIn(
      { method: "password", username: "u@example.com", password: "richtig" },
      { staleToken: true },
    );
    expect(result).toMatchObject({ error: null, passwords: ["richtig"] });
  });

  it("gibt nichts ein, wenn die Sitzung bei MacPaw ID noch gilt und die Seite gleich zurückkehrt", async () => {
    const back = `<script>setTimeout(() => location.replace("https://account.setapp.com/"), 800)</script>`;
    const result = await signIn(
      { method: "password", username: "u@example.com", password: "richtig" },
      { macpaw: back, signedInAtMacPaw: true },
    );
    expect(result).toMatchObject({ error: null, passwords: [] });
  });

  it("gibt das Passwort keiner anderen Seite, auf die MacPaw ID umleitet", async () => {
    const elsewhere = MACPAW_PAGE.replace(
      'main.innerHTML = \'<input type="password">',
      "if (location.host === 'id.macpaw.com') return location.replace('https://sso.example.org/'); main.innerHTML = '<input type=\"password\">",
    );
    expect(elsewhere).not.toBe(MACPAW_PAGE);
    const foreign = `<input type="password"><button onclick="sendPassword(document.querySelector('input').value)">Sign in</button>`;
    const result = await signIn(
      { method: "password", username: "u@example.com", password: "geheim" },
      { macpaw: elsewhere, foreign },
    );
    expect(result.error?.message).toContain("Not on MacPaw ID but on sso.example.org");
    expect(result.passwords).toEqual([]);
  });
});
