/**
 * Rezept amazon-de im echten Chromium, ohne Portal: eine erfundene Seite „Meine Bestellungen“ mit
 * Bestellkarten wie bei amazon.de. Alle Werte sind erfunden.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe from "../recipes/de/amazon/recipe.ts";
import { RecipeStepError } from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

const ORIGIN = "https://www.amazon.de";
const ORDER = "302-1234567-7654321";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

/** Kopfzeilen einer Bestellkarte: Beschriftung, darunter Wert */
const card = (lines: string[], { invoiceLink = true } = {}) =>
  `<div class="order-card"><div class="order-header">${lines.map((l) => `<div>${l}</div>`).join("")}</div>
${invoiceLink ? `<a href="/your-orders/invoice/popover?orderId=${ORDER}">Invoice</a>` : ""}</div>`;

const DOCUMENT_ID = "0a1b2c3d-1111-2222-3333-444455556666";

async function list(
  heading: string,
  cards: string[],
  since = "2026-01-01",
  documentId = DOCUMENT_ID,
  labels = ["Invoice"],
) {
  const context = await browser.newContext();
  await context.route(`${ORIGIN}/**`, (route) => {
    const year = new URL(route.request().url()).searchParams.get("timeFilter");
    const body = year === "year-2026" ? cards.join("") : "";
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><h1>${heading}</h1>${body}`,
    });
  });
  const popover = labels
    .map((label) => `<a href="/-/en/documents/download/${documentId}/invoice.pdf">${label}</a>`)
    .join("");
  const fetchFile = async () => ({
    status: 200,
    contentType: "text/html",
    bytes: new TextEncoder().encode(popover),
  });
  const page = await context.newPage();
  const base = baseContext(recipe, { secrets: {} });
  const ctx = { ...browserContext(base, page, context), fetchFile };
  try {
    return await recipe.listInvoices(ctx, { since });
  } finally {
    await context.close();
  }
}

describe("Rezept amazon-de: Bestellkarten", () => {
  it("liest eine Karte bei englischer Kontosprache", async () => {
    const invoices = await list("Your Orders", [
      card(["ORDER PLACED", "21 December 2026", "TOTAL", "€1,234.56", `ORDER # ${ORDER}`]),
    ]);
    expect(invoices.map(({ id, date, total }) => ({ id, date, total }))).toEqual([
      { id: `${ORDER}/Invoice`, date: "2026-12-21", total: 123456 },
    ]);
  });

  it("gibt derselben Rechnung bei jedem Abruf dieselbe Kennung, auch mit neuer Dokument-ID im Link", async () => {
    const cards = [
      card(["BESTELLUNG AUFGEGEBEN", "3. März 2026", "SUMME", "29,99 €", `BESTELLNR. ${ORDER}`]),
    ];
    const ids = async (documentId: string) =>
      (await list("Meine Bestellungen", cards, "2026-01-01", documentId)).map(({ id }) => id);
    const first = await ids(DOCUMENT_ID);
    expect(first).toHaveLength(1);
    expect(await ids("9f8e7d6c-1111-2222-3333-444455556666")).toEqual(first);
  });

  it("unterscheidet mehrere Rechnungen einer Bestellung", async () => {
    const cards = [
      card(["BESTELLUNG AUFGEGEBEN", "3. März 2026", "SUMME", "29,99 €", `BESTELLNR. ${ORDER}`]),
    ];
    const labels = ["Rechnung 1", "Rechnung 2", "Gutschrift"];
    const invoices = await list("Meine Bestellungen", cards, "2026-01-01", DOCUMENT_ID, labels);
    expect(invoices.map(({ id }) => id)).toEqual([
      `${ORDER}/Rechnung 1 von 2`,
      `${ORDER}/Rechnung 2 von 2`,
      `${ORDER}/Gutschrift`,
    ]);
  });

  it("unterscheidet zwei Abrechnungen eines Abos mit derselben Nummer", async () => {
    const billed = (day: string) =>
      card(["ABONNEMENT ABGERECHNET AM", day, "SUMME", "9,95 €", "BESTELLNR. D01-1234567-7654321"]);
    const invoices = await list("Meine Bestellungen", [
      billed("12. Dezember 2026"),
      billed("12. November 2026"),
    ]);
    expect(new Set(invoices.map(({ id }) => id)).size).toBe(2);
  });

  it("liest eine Karte bei deutscher Kontosprache", async () => {
    const invoices = await list("Meine Bestellungen", [
      card(["BESTELLUNG AUFGEGEBEN", "3. März 2026", "SUMME", "1.234,56 €", `BESTELLNR. ${ORDER}`]),
    ]);
    expect(invoices.map(({ date, total }) => ({ date, total }))).toEqual([
      { date: "2026-03-03", total: 123456 },
    ]);
  });

  it("liest Abo-Karten mit dem Abrechnungsdatum und ihrer Abo-Nummer", async () => {
    // Abo-Karten tragen eine Nummer wie D01-…, nicht 302-…; Kopf wie am Portal (geprüft 2026-12)
    const invoices = await list("Meine Bestellungen", [
      card([
        "ABONNEMENT ABGERECHNET AM",
        "12. Dezember 2026",
        "SUMME",
        "9,95 €",
        "BESTELLNR. D01-1234567-7654321",
      ]),
    ]);
    expect(invoices.map(({ id, date, total }) => ({ id, date, total }))).toEqual([
      { id: "D01-1234567-7654321/2026-12-12/Invoice", date: "2026-12-12", total: 995 },
    ]);
  });

  it("scheitert im Schritt, wenn eine Karte kein lesbares Datum hat", async () => {
    const error = await list("Meine Bestellungen", [
      card(["BESTELLDATUM", "3. März 2026", "SUMME", "29,99 €", `BESTELLNR. ${ORDER}`]),
    ]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RecipeStepError);
    expect((error as RecipeStepError).step).toMatch(/^Bestellungen \d{4} lesen$/);
  });

  it("scheitert im Schritt, wenn eine Karte mit Rechnung eine unbekannte Nummer trägt", async () => {
    // So fehlten die Abo-Karten lange still: eine Nummer in neuer Form darf nicht zu weniger Rechnungen führen
    const error = await list("Meine Bestellungen", [
      card([
        "BESTELLUNG AUFGEGEBEN",
        "3. März 2026",
        "SUMME",
        "29,99 €",
        "BESTELLNR. ABC-1234567-7654321",
      ]),
    ]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RecipeStepError);
    expect((error as RecipeStepError).step).toMatch(/^Bestellungen \d{4} lesen$/);
  });

  it("übergeht eine Karte ohne Nummer und ohne Rechnungs-Link", async () => {
    const invoices = await list("Meine Bestellungen", [
      card(["BESTELLUNG AUFGEGEBEN", "3. März 2026", "SUMME", "29,99 €"], { invoiceLink: false }),
    ]);
    expect(invoices).toEqual([]);
  });

  it("übergeht eine Karte ohne Nummer, die vor dem Stichtag liegt", async () => {
    const invoices = await list(
      "Meine Bestellungen",
      [card(["BESTELLUNG AUFGEGEBEN", "3. März 2026", "SUMME", "29,99 €"])],
      "2026-03-04",
    );
    expect(invoices).toEqual([]);
  });
});
