/**
 * Rezept xentra im echten Chromium, ohne Portal: Die Abrechnung ist eine erfundene Seite, die ihre Liste wie
 * Xentra beim Öffnen des Reiters „Rechnungen“ über `chargebee-invoices` lädt. Alle Werte sind erfunden.
 */
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe, { openBilling } from "../recipes/global/xentra/recipe.ts";
import {
  type BrowserContextForRecipe,
  LoginRequiredError,
  RecipeStepError,
} from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

const GUEST = "Erika Beispielgast";

/** Der Fehler des Rezepts, auch wenn ein Schritt (`ctx.step`) ihn verpackt */
async function failure(promise: Promise<unknown>): Promise<Error> {
  const error = await promise.then(
    () => expect.unreachable("der Abruf sollte scheitern"),
    (e: Error) => e,
  );
  return error instanceof RecipeStepError ? (error.cause as Error) : error;
}

function entry(id: string, date: string, total: number, status = "paid") {
  return {
    id,
    date,
    total,
    currency: "EUR",
    status,
    line_items: [{ description: `Provision Buchung ${GUEST}`, amount: total }],
  };
}

const LIST = {
  success: true,
  subscriptionInvoices: [
    // 23:30 UTC ist in Deutschland schon der Folgetag
    entry("9001", "2026-10-31T23:30:00.000Z", 59.29),
    entry("9002", "2026-10-15T10:00:00.000Z", 20, "voided"),
    entry("9003", "2026-05-01T10:00:00.000Z", 10),
    entry("9005", "2026-10-20T10:00:00.000Z", 30, "pending"),
  ],
  insuranceInvoices: [entry("9004", "2026-10-02T10:00:00.000Z", 4.5, "payment_due")],
  creditNotes: [entry("9001", "2026-10-03T10:00:00.000Z", 5, "refunded")],
};

const BILLING_PAGE = `<!doctype html>
<div role="tablist">
  <button role="tab" id="x-trigger-subscription">Abonnement</button>
  <button role="tab" id="x-trigger-invoices">Rechnungen</button>
</div>
<button>Abonnement kündigen</button>
<script>
  window.clicked = [];
  document.addEventListener("click", (e) => window.clicked.push(e.target.textContent));
  document.getElementById("x-trigger-invoices").onclick = () =>
    fetch("https://api.myxentra.com/functions/v1/chargebee-invoices", {
      method: "POST",
      headers: { authorization: "Bearer erfunden", apikey: "erfunden" },
    });
</script>`;

/** Ohne Sitzung lädt Xentra die Seite und leitet erst danach um */
const REDIRECT_PAGE = `<!doctype html>
<script>setTimeout(() => history.pushState({}, "", "/auth/login"), 300);</script>`;

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

async function openFake(
  html: string,
  list: unknown = LIST,
  listStatus = 200,
): Promise<{ page: Page; context: BrowserContext; ctx: BrowserContextForRecipe; log: string[] }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("https://app.myxentra.com/**", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: html }),
  );
  await page.route("https://api.myxentra.com/**", (route) =>
    route.fulfill({
      status: listStatus,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(list),
    }),
  );
  const log: string[] = [];
  const base = baseContext(recipe, { secrets: {}, log: (line) => log.push(line) });
  return { page, context, ctx: browserContext(base, page, context), log };
}

const PDF_URL =
  "https://cb-prod-eu-c1-downloads.s3.eu-central-1.amazonaws.com/beleg.pdf?token=geheim";

/** Ersetzt die Abrufe mit Sitzung (die gehen an `page.route` vorbei) und merkt sich den Aufruf */
function fakeDownload(
  ctx: BrowserContextForRecipe,
  fetchFile: BrowserContextForRecipe["fetchFile"],
  { status = 200, downloadUrl = PDF_URL } = {},
) {
  const posts: { url: string; headers: unknown; data: unknown }[] = [];
  const context = {
    request: {
      post: async (url: string, options: { headers: unknown; data: unknown }) => {
        posts.push({ url, ...options });
        return {
          ok: () => status < 400,
          status: () => status,
          json: async () => ({ downloadUrl }),
        };
      },
    },
  } as unknown as BrowserContext;
  return { posts, ctx: { ...ctx, context, fetchFile } };
}

describe("Rezept xentra: Anmeldung", () => {
  it("erkennt die Abrechnung als angemeldet und die spätere Umleitung als nicht angemeldet", async () => {
    const signedIn = await openFake(BILLING_PAGE);
    expect(await recipe.isLoggedIn(signedIn.ctx)).toBe(true);
    await signedIn.context.close();

    const signedOut = await openFake(REDIRECT_PAGE);
    expect(await recipe.isLoggedIn(signedOut.ctx)).toBe(false);
    await signedOut.context.close();
  });

  it("meldet einen Fehler, wenn weder der Reiter noch die Anmeldung erscheint", async () => {
    const { page, context } = await openFake("<!doctype html><p>Unterkonto</p>");
    await expect(openBilling(page, 500)).rejects.toThrow("no invoices tab");
    await context.close();
  });
});

describe("Rezept xentra: Liste und PDF", () => {
  it("liest Rechnungen und Gutschriften ab dem Datum, ohne Stornierte, Vorläufige und Gästenamen", async () => {
    const { page, context, ctx, log } = await openFake(BILLING_PAGE);
    const invoices = await recipe.listInvoices(ctx, { since: "2026-10-01" });
    expect(invoices.map(({ id, date, total, title }) => ({ id, date, total, title }))).toEqual([
      { id: "9001", date: "2026-11-01", total: 5929, title: "Xentra invoice 9001" },
      { id: "9004", date: "2026-10-02", total: 450, title: "Xentra insurance 9004" },
      { id: "credit-note-9001", date: "2026-10-03", total: -500, title: "Xentra credit note 9001" },
    ]);
    // Euro ist die Vorgabe der App und bleibt weg
    expect(invoices.map((i) => i.currency)).toEqual([undefined, undefined, undefined]);
    expect(JSON.stringify({ invoices, log })).not.toContain(GUEST);
    expect(await page.evaluate(() => (window as unknown as { clicked: string[] }).clicked)).toEqual(
      ["Rechnungen"],
    );
    await context.close();
  });

  it("meldet einen Fehler statt einer leeren Liste, wenn Xentra keinen Erfolg meldet", async () => {
    const { context, ctx } = await openFake(BILLING_PAGE, { success: false });
    await expect(recipe.listInvoices(ctx, { since: "2026-01-01" })).rejects.toThrow("invoice list");
    await context.close();
  });

  it("meldet einen Fehler statt einer leeren Liste, wenn die Rechnungen in der Antwort fehlen", async () => {
    const { context, ctx } = await openFake(BILLING_PAGE, { success: true });
    await expect(recipe.listInvoices(ctx, { since: "2026-01-01" })).rejects.toThrow("invoice list");
    await context.close();
  });

  it("meldet einen Fehler statt einer leeren Liste, wenn Einträgen die Nummer fehlt", async () => {
    // Etwa wenn Xentra das Feld umbenennt: Chargebee vergibt jeder Rechnung und Gutschrift eine Nummer
    const renamed = LIST.subscriptionInvoices.map(({ id, ...rest }) => ({ number: id, ...rest }));
    const { context, ctx, log } = await openFake(BILLING_PAGE, {
      success: true,
      subscriptionInvoices: renamed,
    });
    const error = await recipe.listInvoices(ctx, { since: "2026-01-01" }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("without a number");
    expect(JSON.stringify({ message: (error as Error).message, log })).not.toContain(GUEST);
    await context.close();
  });

  it("meldet Anmeldung nötig, wenn Xentra beim Lesen der Liste auf die Anmeldung umleitet, sonst steht das Konto auf fehlgeschlagen und niemand meldet sich an", async () => {
    const { context, ctx } = await openFake(REDIRECT_PAGE);
    const error = await failure(recipe.listInvoices(ctx, { since: "2026-01-01" }));
    expect(error).toBeInstanceOf(LoginRequiredError);
    expect(error.message).toContain("Session expired");
    await context.close();
  });

  it("meldet einen Serverfehler bei der Liste als gewöhnlichen Fehler, sonst hieße ein Ausfall „Anmeldung nötig“", async () => {
    const { context, ctx } = await openFake(BILLING_PAGE, { message: "Internal" }, 500);
    const error = await failure(recipe.listInvoices(ctx, { since: "2026-01-01" }));
    expect(error).not.toBeInstanceOf(LoginRequiredError);
    expect(error.message).toContain("HTTP 500");
    await context.close();
  });

  it("meldet den HTTP-Status, wenn Xentra die Liste ablehnt", async () => {
    const { context, ctx } = await openFake(BILLING_PAGE, { message: "Unauthorized" }, 401);
    await expect(recipe.listInvoices(ctx, { since: "2026-01-01" })).rejects.toThrow("HTTP 401");
    await context.close();
  });

  it("verlangt beim PDF eine neue Anmeldung bei 401, nicht bei 403 (kein Zugriff), und ruft keine fremde Adresse auf", async () => {
    const { context, ctx } = await openFake(BILLING_PAGE);
    const [invoice] = await recipe.listInvoices(ctx, { since: "2026-10-01" });
    const called: string[] = [];
    const fetchFile = async (url: string) => {
      called.push(url);
      return { status: 200, contentType: "application/pdf", bytes: new Uint8Array() };
    };
    const rejected = fakeDownload(ctx, fetchFile, { status: 401 });
    const expired = await failure(recipe.download(rejected.ctx, invoice!));
    expect(expired).toBeInstanceOf(LoginRequiredError);
    expect(expired.message).toContain("log in again");
    // Sonst hieße „kein Zugriff“ „Anmeldung nötig“, und eine neue Anmeldung änderte nichts
    const forbidden = fakeDownload(ctx, fetchFile, { status: 403 });
    const denied = await failure(recipe.download(forbidden.ctx, invoice!));
    expect(denied).not.toBeInstanceOf(LoginRequiredError);
    expect(denied.message).toContain("HTTP 403");
    const foreign = fakeDownload(ctx, fetchFile, { downloadUrl: "https://example.org/a.pdf" });
    await expect(recipe.download(foreign.ctx, invoice!)).rejects.toThrow("unexpected address");
    expect(called).toEqual([]);
    await context.close();
  });

  it("lädt das PDF mit den Anmeldedaten der Seite und nennt die befristete Adresse in keinem Fehler", async () => {
    const { context, ctx } = await openFake(BILLING_PAGE);
    const invoices = await recipe.listInvoices(ctx, { since: "2026-10-01" });
    const pdf = new TextEncoder().encode("%PDF-1.4 erfunden");

    const working = fakeDownload(ctx, async () => ({
      status: 200,
      contentType: "application/pdf",
      bytes: pdf,
    }));
    const file = await recipe.download(working.ctx, invoices[0]!);
    await recipe.download(working.ctx, invoices[2]!);
    expect(file).toEqual({ bytes: pdf, filename: "xentra-9001.pdf" });
    expect(working.posts.map((p) => p.data)).toEqual([
      { invoiceId: "9001" },
      { creditNoteId: "9001" },
    ]);
    expect(working.posts[0]!.headers).toEqual({
      authorization: "Bearer erfunden",
      apikey: "erfunden",
    });

    const broken = fakeDownload(ctx, async (url) => {
      throw new Error(`connect failed: ${url}`);
    });
    const error = await recipe.download(broken.ctx, invoices[0]!).catch((e: Error) => e);
    expect((error as Error).message).toContain("The PDF could not be loaded");
    expect((error as Error).message).not.toContain("geheim");
    await context.close();
  });
});
