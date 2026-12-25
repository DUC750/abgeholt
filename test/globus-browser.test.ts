/**
 * Rezept globus-de im echten Chromium gegen eine erfundene Seite „Digitaler Kassenbon“ mit den Klassen und Kennungen
 * von www.globus.de; das PDF kommt von einem erfundenen app.anybill.de. Alle Werte sind erfunden.
 */
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe, { type GlobusReceipt, toInvoices, WAITS } from "../recipes/de/globus/recipe.ts";
import { LoginRequiredError, type RecipeStepError } from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

function ctxFor(page: Page, context: BrowserContext) {
  return browserContext(baseContext(recipe, { secrets: {} }), page, context);
}

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const PDF = "https://app.anybill.de";

const receipts: GlobusReceipt[] = [
  { id: B, date: "23.11.2026", amount: "1.105,57" },
  { id: A, date: "02.10.2026", amount: "8,25" },
];

/** Neben „Anzeigen“ steht wie am Portal „Löschen“; ein Klick darauf landet in `deleted` */
const html = (items: GlobusReceipt[]) => `<!doctype html><h1>Digitaler Kassenbon</h1>
${items
  .map(
    (r) => `<div class="bon" id="bill_${r.id}"><span class="billTeaserDate">${r.date}</span>
<span class="amount">${r.amount}</span>
<button class="deleteBill" data-id="${r.id}">Löschen</button>
<button class="showBill" data-id="${r.id}">Anzeigen</button></div>`,
  )
  .join("")}
<dialog><button class="deleteBill">Löschen</button><button class="downloadBon">Originalbon downloaden</button></dialog>
<script>
  const state = {};
  document.addEventListener("click", ({ target }) => {
    if (target.className === "deleteBill") fetch("/deleted");
    if (target.className === "showBill") {
      state.id = target.dataset.id;
      document.querySelector("dialog").showModal();
    }
    if (target.className === "downloadBon") fetch("${PDF}/api/v4/receipt/" + state.id + "/pdf");
  });
</script>`;

async function openFake(
  items: GlobusReceipt[],
  { status = 200, session = true, pdfStatus = 200 } = {},
) {
  const context = await browser.newContext({ locale: "de-DE", timezoneId: "Europe/Berlin" });
  const page = await context.newPage();
  const deleted: string[] = [];
  if (!session)
    await context.addInitScript(() => {
      if (location.pathname.endsWith("kassenbon.php")) history.replaceState(null, "", "/index.php");
    });
  await context.route("https://www.globus.de/**", (route) => {
    if (route.request().url().endsWith("/deleted")) deleted.push(route.request().url());
    return route.fulfill({ status, contentType: "text/html; charset=utf-8", body: html(items) });
  });
  await context.route(`${PDF}/**`, (route) =>
    route.fulfill({
      status: pdfStatus,
      headers: { "access-control-allow-origin": "*" },
      contentType: "application/pdf",
      body: `%PDF-1.7 ${new URL(route.request().url()).pathname.split("/").at(-2)}`,
    }),
  );
  return { page, context, deleted };
}

describe("Rezept globus-de: Bons umwandeln", () => {
  it("liest Datum und Betrag mit Tausenderpunkt, je Kennung einmal", () => {
    expect(toInvoices([...receipts, ...receipts], "2026-11-01")).toEqual([
      { id: B, date: "2026-11-23", total: 110557, title: "Globus Kassenbon 23.11.2026" },
    ]);
  });

  it("behält das Minus eines negativen Betrags", () => {
    const [refund] = toInvoices([{ id: A, date: "02.10.2026", amount: "-8,25" }], "2026-01-01");
    expect(refund?.total).toBe(-825);
  });

  it("bricht ab, wenn Datum, Kennung oder Betrag nicht lesbar ist", () => {
    const since = "2026-01-01";
    expect(() => toInvoices([{ id: A, date: "", amount: "8,25" }], since)).toThrow("kein Datum");
    expect(() => toInvoices([{ id: "1", date: "02.10.2026", amount: "8,25" }], since)).toThrow(
      "keine Kennung",
    );
    expect(() => toInvoices([{ id: A, date: "02.10.2026", amount: "" }], since)).toThrow(
      "kein Betrag",
    );
  });
});

describe("Rezept globus-de im Browser", () => {
  it("liest die Bons der Seite ab since", async () => {
    const { page, context } = await openFake(receipts);
    try {
      const invoices = await recipe.listInvoices(ctxFor(page, context), { since: "2026-01-01" });
      expect(invoices.map(({ id, date, total }) => ({ id, date, total }))).toEqual([
        { id: B, date: "2026-11-23", total: 110557 },
        { id: A, date: "2026-10-02", total: 825 },
      ]);
    } finally {
      await context.close();
    }
  });

  it("lädt genau den gewählten Bon und klickt nie auf „Löschen“", async () => {
    const { page, context, deleted } = await openFake(receipts);
    try {
      const file = await recipe.download(ctxFor(page, context), { id: A, date: "2026-10-02" });
      expect(Buffer.from(file.bytes).toString()).toBe(`%PDF-1.7 ${A}`);
      expect(file.filename).toBe("globus-2026-10-02.pdf");
      expect(deleted).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it("scheitert, wenn anybill das PDF nicht liefert", async () => {
    const { page, context } = await openFake(receipts, { pdfStatus: 500 });
    try {
      await expect(
        recipe.download(ctxFor(page, context), { id: A, date: "2026-10-02" }),
      ).rejects.toThrow("HTTP 500");
    } finally {
      await context.close();
    }
  });

  it("meldet einen Ausfall als Fehler, nicht als Abmeldung", async () => {
    const { page, context } = await openFake([], { status: 503 });
    try {
      await expect(recipe.isLoggedIn(ctxFor(page, context))).rejects.toThrow("HTTP 503");
    } finally {
      await context.close();
    }
  });

  it("erkennt ohne Sitzung die Umleitung und verlangt eine Anmeldung", async () => {
    for (const session of [true, false]) {
      const { page, context } = await openFake(receipts, { session });
      try {
        expect(await recipe.isLoggedIn(ctxFor(page, context))).toBe(session);
        if (session) continue;
        const error = await recipe
          .listInvoices(ctxFor(page, context), { since: "2026-01-01" })
          .catch((e: unknown) => e);
        expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
      } finally {
        await context.close();
      }
    }
  });

  it("meldet eine Liste ohne Bon als Fehler, nicht als Abmeldung", async () => {
    const { page, context } = await openFake([]);
    WAITS.receipts = 300;
    try {
      await expect(
        recipe.listInvoices(ctxFor(page, context), { since: "2026-01-01" }),
      ).rejects.toThrow("Kein Kassenbon in der Liste");
    } finally {
      WAITS.receipts = 20_000;
      await context.close();
    }
  });
});
