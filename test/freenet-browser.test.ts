/**
 * Rezept freenet-de im echten Chromium gegen eine erfundene Seite von
 * www.freenet.de, die ein Auth0-Token im localStorage ablegt, und erfundene APIs. Alle Werte sind erfunden.
 */
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe, { type FreenetInvoice, WAITS } from "../recipes/de/freenet/recipe.ts";
import { LoginRequiredError, RecipeStepError } from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

const PDF = "https://api.md.de/v1/invoice/invoices/MC.X0000000001/pdf";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

interface Fake {
  invoices: FreenetInvoice[];
  /** Einträge im localStorage: Schlüssel-Mitte und Ablauf in Sekunden ab jetzt */
  tokens: { audience: string; token: string; expiresIn: number }[];
}

async function openFake(
  fake: Fake,
): Promise<{ page: Page; context: BrowserContext; seen: string[] }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const seen: string[] = [];
  const cors = {
    "access-control-allow-origin": "https://www.freenet.de",
    "access-control-allow-headers": "authorization, content-type, accept",
    "access-control-allow-methods": "GET, POST",
  };
  await context.route("https://graphql.mobilcom-debitel.services/**", async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: cors });
    seen.push(route.request().headers().authorization ?? "");
    const body = route.request().postDataJSON() as { query: string };
    const data = body.query.includes("AbgeholtInvoices")
      ? { me: { billingAccounts: [{ invoices: { nodes: fake.invoices } }] } }
      : { me: { id: "x" } };
    return route.fulfill({
      contentType: "application/json",
      headers: cors,
      body: JSON.stringify({ data }),
    });
  });
  await context.route("https://www.freenet.de/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><main>Rechnungen</main><script>
        const now = Math.floor(Date.now() / 1000);
        for (const t of ${JSON.stringify(fake.tokens)}) {
          localStorage.setItem("@@auth0spajs@@::client::" + t.audience + "::openid", JSON.stringify({
            body: { access_token: t.token }, expiresAt: now + t.expiresIn,
          }));
        }
      </script>`,
    }),
  );
  return { page, context, seen };
}

function ctxFor(page: Page, context: BrowserContext) {
  return browserContext(baseContext(recipe, { secrets: {} }), page, context);
}

const good = (over: Partial<FreenetInvoice> = {}): FreenetInvoice => ({
  id: "MC.X0000000001",
  invoiceDate: "2026-12-04T00:00:00.000Z",
  taxIncludedTotal: "7.99",
  documentReferences: [{ type: "Rechnung", url: PDF, contentType: "pdf" }],
  ...over,
});

describe("Rezept freenet-de im Browser: Fehlerbericht nennt den Schritt", () => {
  it("meldet eine Rechnung ohne PDF in einem benannten Schritt, nicht als „unbekannt“", async () => {
    const { page, context } = await openFake({
      invoices: [good({ documentReferences: [] })],
      tokens: [{ audience: "default", token: "tok-default", expiresIn: 1800 }],
    });
    try {
      const error = await recipe.listInvoices(ctxFor(page, context), { since: "2020-01-01" }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/kein PDF/);

      // Ein Fehler außerhalb von step() hieße im Fehlerbericht „unbekannt“
      expect(error).toBeInstanceOf(RecipeStepError);
    } finally {
      await context.close();
    }
  });
});

describe("Rezept freenet-de im Browser: Token", () => {
  it("nutzt das Token der Seite (Audience default), solange es gilt", async () => {
    const { page, context, seen } = await openFake({
      invoices: [good()],
      tokens: [
        { audience: "https://other.example", token: "tok-other", expiresIn: 1800 },
        { audience: "default", token: "tok-default", expiresIn: 1800 },
      ],
    });
    try {
      const list = await recipe.listInvoices(ctxFor(page, context), { since: "2020-01-01" });
      expect(list).toHaveLength(1);
      expect(seen.at(-1)).toBe("Bearer tok-default");
    } finally {
      await context.close();
    }
  });
});

describe("Rezept freenet-de im Browser: Download", () => {
  it("meldet eine fremde PDF-Adresse im Download in einem benannten Schritt", async () => {
    const { page, context } = await openFake({ invoices: [], tokens: [] });
    try {
      const error = await recipe
        .download(ctxFor(page, context), {
          id: "MC.X0000000001",
          date: "2026-12-04",
          data: { pdf: "https://evil.example/x.pdf" },
        })
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect((error as Error).message).toMatch(/unerwartete Adresse/);
      expect(error).toBeInstanceOf(RecipeStepError);
    } finally {
      await context.close();
    }
  });

  it("liefert ein großes PDF Byte für Byte (Base64 aus der Seite)", async () => {
    const { page, context } = await openFake({
      invoices: [],
      tokens: [{ audience: "default", token: "tok-default", expiresIn: 1800 }],
    });
    const bytes = Buffer.alloc(200_000);
    bytes.write("%PDF-1.7\n");
    for (let i = 9; i < bytes.length; i++) bytes[i] = (i * 7919) % 256;
    await context.route("https://api.md.de/**", (route) =>
      route.request().method() === "OPTIONS"
        ? route.fulfill({
            status: 204,
            headers: {
              "access-control-allow-origin": "https://www.freenet.de",
              "access-control-allow-headers": "authorization, accept",
            },
          })
        : route.fulfill({
            contentType: "application/pdf",
            headers: { "access-control-allow-origin": "https://www.freenet.de" },
            body: bytes,
          }),
    );
    try {
      await page.goto("https://www.freenet.de/onlineservice/meine-rechnungen");
      const file = await recipe.download(ctxFor(page, context), {
        id: "MC.X0000000001",
        date: "2026-12-04",
        data: { pdf: PDF },
      });
      expect(Buffer.from(file.bytes).equals(bytes)).toBe(true);
      expect(file.filename).toBe("freenet-MC.X0000000001.pdf");
    } finally {
      await context.close();
    }
  });
});

describe("Rezept freenet-de im Browser: Anmeldung prüfen", () => {
  /** isLoggedIn gegen eine GraphQL-API, die mit `status` und `body` antwortet */
  async function isLoggedInWith(status: number, body: unknown): Promise<boolean | Error> {
    const { page, context } = await openFake({
      invoices: [],
      tokens: [{ audience: "default", token: "tok-default", expiresIn: 1800 }],
    });
    // Später angemeldete Routen gehen vor (Playwright)
    await context.route("https://graphql.mobilcom-debitel.services/**", (route) =>
      route.request().method() === "OPTIONS"
        ? route.fallback()
        : route.fulfill({
            status,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "https://www.freenet.de" },
            body: JSON.stringify(body),
          }),
    );
    try {
      return await recipe.isLoggedIn(ctxFor(page, context)).catch((e: Error) => e);
    } finally {
      await context.close();
    }
  }

  it("meldet ein abgelehntes Token als abgemeldet", async () => {
    expect(await isLoggedInWith(401, {})).toBe(false);
    expect(await isLoggedInWith(403, {})).toBe(false);
    const unauthenticated = {
      errors: [{ message: "Unauthorized", extensions: { code: "UNAUTHENTICATED" } }],
    };
    expect(await isLoggedInWith(200, unauthenticated)).toBe(false);
  });

  it("meldet einen Ausfall der API als Fehler, nicht als abgemeldet", async () => {
    expect(await isLoggedInWith(500, {})).toBeInstanceOf(Error);
    const other = { errors: [{ message: "Internal", extensions: { code: "INTERNAL" } }] };
    expect(await isLoggedInWith(200, other)).toBeInstanceOf(Error);
    expect(await isLoggedInWith(200, { data: { me: null } })).toBeInstanceOf(Error);
    // Gegenprobe: mit Kundenkennung angemeldet
    expect(await isLoggedInWith(200, { data: { me: { id: "x" } } })).toBe(true);
  });
});

/**
 * Seite, die ihr Token wie auth0-spa-js beim Öffnen erneuert: nur wenn es in weniger als 60 Sekunden abläuft
 * (auth0-spa-js, src/Auth0Client.ts, `_getEntryFromCache`: „get a new token if within 60 seconds of expiring“).
 */
async function openRenewing(): Promise<{
  page: Page;
  context: BrowserContext;
  pdfAuth: string[];
  /** Setzt das Token der Seite auf `token`, das in `seconds` abläuft */
  setToken(token: string, seconds: number): Promise<void>;
}> {
  const { page, context } = await openFake({ invoices: [], tokens: [] });
  const key = "@@auth0spajs@@::client::default::openid";
  await context.route("https://www.freenet.de/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><main>Rechnungen</main><script>
        const now = Math.floor(Date.now() / 1000);
        const entry = JSON.parse(localStorage.getItem(${JSON.stringify(key)}) ?? "null");
        if (!entry || entry.expiresAt - 60 < now) {
          localStorage.setItem(${JSON.stringify(key)}, JSON.stringify({
            body: { access_token: "tok-new" }, expiresAt: now + 1800,
          }));
        }
      </script>`,
    }),
  );
  const pdfAuth: string[] = [];
  const cors = {
    "access-control-allow-origin": "https://www.freenet.de",
    "access-control-allow-headers": "authorization, accept",
  };
  await context.route("https://api.md.de/**", (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: cors });
    pdfAuth.push(route.request().headers().authorization ?? "");
    return route.fulfill({
      contentType: "application/pdf",
      headers: cors,
      body: Buffer.from("%PDF-1.7\n%%EOF\n"),
    });
  });
  await page.goto("https://www.freenet.de/onlineservice/meine-rechnungen");
  const setToken = (token: string, seconds: number) =>
    page.evaluate(
      ({ key, token, seconds }) => {
        localStorage.setItem(
          key,
          JSON.stringify({
            body: { access_token: token },
            expiresAt: Math.floor(Date.now() / 1000) + seconds,
          }),
        );
      },
      { key, token, seconds },
    );
  return { page, context, pdfAuth, setToken };
}

const ref = (pdf = PDF) => ({ id: "MC.X0000000001", date: "2026-12-04", data: { pdf } });

describe("Rezept freenet-de im Browser: Token erneuern", () => {
  it("öffnet die Seite neu, wenn das Token gleich abläuft, und nimmt das neue", async () => {
    const fake = await openRenewing();
    try {
      await fake.setToken("tok-old", 10);
      const file = await recipe.download(ctxFor(fake.page, fake.context), ref());
      expect(new TextDecoder().decode(file.bytes.slice(0, 5))).toBe("%PDF-");
      expect(fake.pdfAuth).toEqual(["Bearer tok-new"]);
    } finally {
      await fake.context.close();
    }
  });

  it("nimmt ein Token, das die Seite noch nicht erneuert (90 Sekunden übrig)", async () => {
    const fake = await openRenewing();
    try {
      await fake.setToken("tok-old", 90);
      const file = await recipe.download(ctxFor(fake.page, fake.context), ref());
      expect(new TextDecoder().decode(file.bytes.slice(0, 5))).toBe("%PDF-");
      expect(fake.pdfAuth).toEqual(["Bearer tok-old"]);
    } finally {
      await fake.context.close();
    }
  });

  it("scheitert, wenn der PDF-Server kein PDF liefert", async () => {
    const fake = await openRenewing();
    await fake.context.route("https://api.md.de/**", (route) =>
      route.request().method() === "OPTIONS"
        ? route.fallback()
        : route.fulfill({
            contentType: "text/html",
            headers: { "access-control-allow-origin": "https://www.freenet.de" },
            body: "<!doctype html><p>Wartung</p>",
          }),
    );
    try {
      const error = await recipe
        .download(ctxFor(fake.page, fake.context), ref())
        .catch((e: unknown) => e);
      expect((error as Error).message).toMatch(/kein PDF/);
    } finally {
      await fake.context.close();
    }
  });
});

describe("Rezept freenet-de im Browser: Sitzung läuft mitten im Abruf ab", () => {
  /** Der Fehler des Rezepts, auch wenn ein Schritt (`ctx.step`) ihn verpackt */
  async function failure(promise: Promise<unknown>): Promise<Error> {
    const error = await promise.then(
      () => expect.unreachable("der Abruf sollte scheitern"),
      (e: Error) => e,
    );
    return error instanceof RecipeStepError ? (error.cause as Error) : error;
  }

  /** Seite ohne Token, die auf den Login von freenet umleitet */
  async function openSignedOut() {
    const { page, context } = await openFake({ invoices: [], tokens: [] });
    // Nichts geht ins Netz: Was an keinen erfundenen Host geht, bricht ab (später angemeldete Routen gehen vor)
    const fake = ["www.freenet.de", "id.freenet.de", "graphql.mobilcom-debitel.services"];
    await context.route(
      (url) => !fake.includes(url.host),
      (route) => route.abort(),
    );
    // Per Skript: Eine Umleitung mit Status 302 ginge an `route` vorbei ins Netz
    await context.route("https://www.freenet.de/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<script>location.replace("https://id.freenet.de/login")</script>`,
      }),
    );
    await context.route("https://id.freenet.de/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Anmelden</h1>" }),
    );
    return { page, context };
  }

  it("meldet die Umleitung auf den Login in der Liste als Anmeldung nötig, sonst steht das Konto auf fehlgeschlagen und niemand meldet sich an", async () => {
    const { page, context } = await openSignedOut();
    try {
      const error = await failure(
        recipe.listInvoices(ctxFor(page, context), { since: "2026-01-01" }),
      );
      expect(error).toBeInstanceOf(LoginRequiredError);
      expect(error.message).toContain("bitte erneut anmelden");
    } finally {
      await context.close();
    }
  });

  it("meldet die Umleitung auf den Login beim Download als Anmeldung nötig, sonst lädt der Abruf mit abgelaufener Sitzung weiter", async () => {
    const { page, context } = await openSignedOut();
    try {
      const error = await failure(recipe.download(ctxFor(page, context), ref()));
      expect(error).toBeInstanceOf(LoginRequiredError);
    } finally {
      await context.close();
    }
  });

  it("meldet eine Umleitung auf den Login, die erst in der letzten Wartezeit kommt, als Anmeldung nötig, sonst hieße sie Zeitüberschreitung", async () => {
    const { page, context } = await openSignedOut();
    // Die Seite leitet erst nach 300 ms um, also während der einzigen Wartezeit
    await context.route("https://www.freenet.de/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<script>setTimeout(() => location.replace("https://id.freenet.de/login"), 300)</script>`,
      }),
    );
    const before = { ...WAITS };
    Object.assign(WAITS, { tokenMs: 1_000 });
    try {
      const error = await failure(
        recipe.listInvoices(ctxFor(page, context), { since: "2026-01-01" }),
      );
      expect(error).toBeInstanceOf(LoginRequiredError);
    } finally {
      Object.assign(WAITS, before);
      await context.close();
    }
  });

  it("meldet eine Seite, die kein Token anlegt und nicht umleitet, als gewöhnlichen Fehler, sonst hieße eine Zeitüberschreitung „Anmeldung nötig“", async () => {
    const { page, context } = await openFake({ invoices: [], tokens: [] });
    const before = { ...WAITS };
    Object.assign(WAITS, { tokenMs: 2_000 });
    try {
      const error = await failure(
        recipe.listInvoices(ctxFor(page, context), { since: "2026-01-01" }),
      );
      expect(error).not.toBeInstanceOf(LoginRequiredError);
      expect(error.message).toContain("kein gültiges Token");
    } finally {
      Object.assign(WAITS, before);
      await context.close();
    }
  });
});
