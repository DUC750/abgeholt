/**
 * Rezept amazon-de im echten Chromium, ohne Portal: eine erfundene Seite „Meine Bestellungen“ mit
 * Bestellkarten wie bei amazon.de. Alle Werte sind erfunden.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe from "../recipes/de/amazon/recipe.ts";
import {
  type BrowserContextForRecipe,
  LoginRequiredError,
  RecipeStepError,
} from "../src/recipe/contract.ts";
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

type FetchFile = BrowserContextForRecipe["fetchFile"];

const reply = (body: string, status = 200) => ({
  status,
  contentType: "text/html",
  bytes: new TextEncoder().encode(body),
});

/** Ohne Sitzung leitet Amazon das Popover auf die Anmeldung um; sie kommt mit HTTP 200 (geprüft 2027-01) */
const SIGN_IN_PAGE = `<title>Amazon Anmelden</title>
<form name="signIn" method="post" novalidate action="https://www.amazon.de/ap/signin" class="auth-validate-form"></form>`;

/** Popover einer Bestellung: je Beschriftung ein Link */
const popoverHtml = (labels: string[], documentId = DOCUMENT_ID) =>
  labels
    .map((label) => `<a href="/-/en/documents/download/${documentId}/invoice.pdf">${label}</a>`)
    .join("");

async function list(
  heading: string,
  cards: string[],
  since = "2026-01-01",
  fetchFile: FetchFile = async () => reply(popoverHtml(["Invoice"])),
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
      (
        await list("Meine Bestellungen", cards, "2026-01-01", async () =>
          reply(popoverHtml(["Rechnung"], documentId)),
        )
      ).map(({ id }) => id);
    const first = await ids(DOCUMENT_ID);
    expect(first).toHaveLength(1);
    expect(await ids("9f8e7d6c-1111-2222-3333-444455556666")).toEqual(first);
  });

  it("unterscheidet mehrere Rechnungen einer Bestellung", async () => {
    const cards = [
      card(["BESTELLUNG AUFGEGEBEN", "3. März 2026", "SUMME", "29,99 €", `BESTELLNR. ${ORDER}`]),
    ];
    const labels = ["Rechnung 1", "Rechnung 2", "Gutschrift"];
    const invoices = await list("Meine Bestellungen", cards, "2026-01-01", async () =>
      reply(popoverHtml(labels)),
    );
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

  it("nennt den HTTP-Status, wenn statt der Rechnungen einer Bestellung eine Fehlerseite kommt", async () => {
    // Sonst gälte die Bestellung als „noch keine Rechnung“ und der Abruf als erfolgreich (#226)
    const cards = [
      card(["BESTELLUNG AUFGEGEBEN", "3. März 2026", "SUMME", "29,99 €", `BESTELLNR. ${ORDER}`]),
    ];
    const error = await list("Meine Bestellungen", cards, "2026-01-01", async () =>
      reply("<h1>Service nicht verfügbar</h1>", 503),
    ).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(RecipeStepError);
    expect((error as RecipeStepError).message).toContain(
      "Rechnungen der Bestellung abfragen: HTTP 503",
    );
  });

  it("verlangt die Anmeldung, wenn beim Auflisten statt der Rechnungen die Anmeldeseite kommt", async () => {
    const cards = [
      card(["BESTELLUNG AUFGEGEBEN", "3. März 2026", "SUMME", "29,99 €", `BESTELLNR. ${ORDER}`]),
    ];
    const error = await list("Meine Bestellungen", cards, "2026-01-01", async () =>
      reply(SIGN_IN_PAGE),
    ).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(RecipeStepError);
    expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
  });
});

describe("Rezept amazon-de: Herunterladen", () => {
  const cards = [
    card(["BESTELLUNG AUFGEGEBEN", "3. März 2026", "SUMME", "29,99 €", `BESTELLNR. ${ORDER}`]),
  ];

  /**
   * Portal mit ablaufenden Links: Es gelten nur die zuletzt vergebenen, nach `expire` keine mehr; andere liefern statt
   * des PDFs eine Seite. `openings`: Beschriftungen je Öffnen des Popovers (das erste gehört zum Auflisten).
   */
  function expiringLinks(openings: string[][]) {
    let opened = 0;
    let valid: string[] = [];
    const fetchFile: FetchFile = async (url) => {
      if (url.includes("/invoice/popover")) {
        valid = openings[Math.min(opened++, openings.length - 1)]!;
        return reply(valid.map((l, i) => popoverHtml([l], `${opened}-${i}`)).join(""));
      }
      const [, opening, index] = url.match(/\/download\/(\d+)-(\d+)\//) ?? [];
      const label = Number(opening) === opened ? valid[Number(index)] : undefined;
      return reply(label ? `%PDF-1.7 ${label}` : "<h1>Suchen</h1>");
    };
    return {
      fetchFile,
      expire: () => {
        valid = [];
      },
    };
  }

  /** Listet auf, lässt die Links ablaufen und lädt jeden Beleg; Fehler stehen an der Stelle der Datei */
  async function listAndDownload({ fetchFile, expire }: ReturnType<typeof expiringLinks>) {
    const invoices = await list("Meine Bestellungen", cards, "2026-01-01", fetchFile);
    expire();
    const ctx = { ...baseContext(recipe, { secrets: {} }), fetchFile } as BrowserContextForRecipe;
    const files: unknown[] = [];
    for (const invoice of invoices) {
      files.push(
        await recipe.download(ctx, invoice).then(
          ({ bytes }) => new TextDecoder().decode(bytes),
          (error: unknown) => error,
        ),
      );
    }
    return files;
  }

  it("lädt jeden Beleg mit dem Link, der beim Herunterladen gilt", async () => {
    const files = await listAndDownload(
      expiringLinks([["Rechnung 1", "Rechnung 2", "Gutschrift"]]),
    );
    expect(files).toEqual(["%PDF-1.7 Rechnung 1", "%PDF-1.7 Rechnung 2", "%PDF-1.7 Gutschrift"]);
  });

  it("folgt der Beschriftung, wenn die Reihenfolge im Popover wechselt", async () => {
    const files = await listAndDownload(
      expiringLinks([
        ["Rechnung", "Gutschrift"],
        ["Gutschrift", "Rechnung"],
      ]),
    );
    expect(files).toEqual(["%PDF-1.7 Rechnung", "%PDF-1.7 Gutschrift"]);
  });

  it("scheitert statt einen anderen Beleg zu laden, wenn seit dem Auflisten eine Rechnung dazukam", async () => {
    // Unter „Rechnung 1“ kann dann eine andere Datei stehen; der nächste Abruf lädt alle mit neuer Kennung
    const files = await listAndDownload(
      expiringLinks([
        ["Rechnung 1", "Rechnung 2"],
        ["Rechnung 1", "Rechnung 2", "Rechnung 3"],
      ]),
    );
    expect(files).toHaveLength(2);
    for (const error of files) {
      expect(error).toBeInstanceOf(RecipeStepError);
      expect((error as RecipeStepError).step).toBe("Link der Rechnung holen");
    }
  });

  it("nennt die Anmeldung, wenn statt des Popovers eine Seite ohne Rechnungen kommt", async () => {
    const [error] = await listAndDownload(expiringLinks([["Rechnung"], []]));
    expect(error).toBeInstanceOf(RecipeStepError);
    expect((error as RecipeStepError).message).toContain("vielleicht ist die Anmeldung abgelaufen");
  });

  it("nennt den HTTP-Status, wenn das Popover beim Herunterladen nicht lädt", async () => {
    const links = expiringLinks([["Rechnung"]]);
    let popovers = 0;
    const fetchFile: FetchFile = async (url) =>
      url.includes("/invoice/popover") && ++popovers > 1 ? reply("", 503) : links.fetchFile(url);
    const [error] = await listAndDownload({ ...links, fetchFile });
    expect(error).toBeInstanceOf(RecipeStepError);
    expect((error as RecipeStepError).message).toContain("Link der Rechnung holen: HTTP 503");
  });

  it("verlangt die Anmeldung, wenn beim Herunterladen die Anmeldeseite kommt", async () => {
    const links = expiringLinks([["Rechnung"]]);
    let popovers = 0;
    const fetchFile: FetchFile = async (url) =>
      url.includes("/invoice/popover") && ++popovers > 1
        ? reply(SIGN_IN_PAGE)
        : links.fetchFile(url);
    const [error] = await listAndDownload({ ...links, fetchFile });
    expect(error).toBeInstanceOf(RecipeStepError);
    expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
  });

  it("hält einen bloßen Link zur Anmeldung neben der Rechnung nicht für die Anmeldeseite", async () => {
    const links = expiringLinks([["Rechnung"]]);
    const fetchFile: FetchFile = async (url) => {
      const file = await links.fetchFile(url);
      if (!url.includes("/invoice/popover")) return file;
      return reply(`<a href="/ap/signin?x=1">Konto</a>${new TextDecoder().decode(file.bytes)}`);
    };
    expect(await listAndDownload({ ...links, fetchFile })).toEqual(["%PDF-1.7 Rechnung"]);
  });

  it("nennt die Datei eines Abos ohne Schrägstrich", async () => {
    const fetchFile: FetchFile = async (url) =>
      reply(url.includes("/invoice/popover") ? popoverHtml(["Rechnung"]) : "%PDF-1.7");
    const ctx = { ...baseContext(recipe, { secrets: {} }), fetchFile } as BrowserContextForRecipe;
    const { filename } = await recipe.download(ctx, {
      id: "D01-1234567-7654321/2026-12-12/Rechnung",
      date: "2026-12-12",
      data: { popover: "/your-orders/invoice/popover?orderId=x", key: "Rechnung" },
    });
    expect(filename).toBe("amazon-D01-1234567-7654321-2026-12-12-Rechnung.pdf");
  });
});
