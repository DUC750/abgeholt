/**
 * Rezept backblaze im echten Chromium, ohne Portal: Die Abrechnung ist eine erfundene Seite im Aufbau, den das
 * Rezept liest (eine Zeile je Zahlung, „View and Print“ öffnet die Rechnung in einem neuen Tab). Alle Werte sind
 * erfunden.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe from "../recipes/global/backblaze/recipe.ts";
import { type BrowserContextForRecipe, RecipeStepError } from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

interface Entry {
  row: string;
  number?: string;
  time?: string;
  total?: string;
  status?: string;
}

interface Fake {
  entries?: Entry[];
  years?: string[];
  rowClass?: string;
  /** Wohin „View and Print“ führt */
  popup?: string;
}

const PAID: Entry = { row: "r1", number: "INV-A", time: "20261101120000", total: "$1,009.50" };

function billing(url: URL, fake: Fake): string {
  const product = url.searchParams.get("billing_page") ?? "backup";
  const year = url.searchParams.get("receiptDate") ?? "2026";
  const years = fake.years ?? ["2026", "2025"];
  const entries = product === "backup" && year === "2026" ? (fake.entries ?? [PAID]) : [];
  const rows = entries.map(
    (e) => `<div class="${fake.rowClass ?? "transaction"}">
      <a href="#" data-reference-object-id="${e.row}"
        onclick="window.open('${fake.popup ?? `/invoice.htm?n=${e.number}`}'); return false">View and Print</a>
      <span id="billing-invoice-num-${e.row}">${e.number ?? ""}</span>
      <span id="billing-datestamp-${e.row}">${e.time ?? ""}</span>
      <span id="billing-total-${e.row}">${e.total ?? ""}</span>
      <span id="billing-description-${e.row}">Computer   Backup</span>
      <span class="label">${e.status ?? "Paid"}</span>
    </div>`,
  );
  return `<!doctype html>
    <a href="billing_card.htm?billing_page=backup">Online Backup</a>
    <a href="billing_card.htm?billing_page=b2">B2 Cloud Storage</a>
    <select id="receiptDateId">${years
      .map((y) => `<option value="${y}"${y === year ? " selected" : ""}>${y}</option>`)
      .join("")}</select>
    <input type="radio" name="type_receipt" id="invoice">
    ${rows.join("")}`;
}

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

async function withFake(
  fake: Fake,
  run: (ctx: BrowserContextForRecipe) => Promise<void>,
  secrets: Record<string, string> = {},
) {
  const context = await browser.newContext();
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const body =
      url.pathname === "/billing_card.htm"
        ? billing(url, fake)
        : url.pathname === "/invoice.htm"
          ? `<!doctype html><title>Transactions</title><p>Invoice ${url.searchParams.get("n")}</p>
             <input name="Company"><textarea name="Other"></textarea>`
          : "<!doctype html><p>Sign in</p>";
    return route.fulfill({ contentType: "text/html; charset=utf-8", body });
  });
  const page = await context.newPage();
  const base = baseContext(recipe, { secrets, log: () => {} });
  try {
    await run(browserContext(base, page, context));
  } finally {
    await context.close();
  }
}

/** Der Fehler des Rezepts, auch wenn ein Schritt (`ctx.step`) ihn verpackt */
async function failure(promise: Promise<unknown>): Promise<Error> {
  const error = await promise.then(
    () => expect.unreachable("der Abruf sollte scheitern"),
    (e: Error) => e,
  );
  return error instanceof RecipeStepError ? (error.cause as Error) : error;
}

const list = (ctx: BrowserContextForRecipe) => recipe.listInvoices(ctx, { since: "2026-01-01" });

const INVOICE = { id: "INV-A", date: "2026-11-01", data: { url: "" } };
const DOWNLOAD = {
  ...INVOICE,
  data: {
    url: "https://secure.backblaze.com/billing_card.htm?billing_page=backup&receiptDate=2026",
  },
};
const ADDRESS = { billing_name: "Beispiel GmbH", billing_address: "Weg 1, 12345 Ort" };

describe("Rezept backblaze: Liste", () => {
  it("liest bezahlte Rechnungen in USD, Erstattungen negativ, ohne Schätzung und Älteres", async () => {
    const entries = [
      PAID,
      { row: "r2", number: "INV-B", time: "20261002000000", total: "($5.00)", status: "Refunded" },
      { row: "r3", status: "Estimate" },
      { row: "r4", number: "INV-C", time: "20260101000000", total: "$2.00" },
    ];
    await withFake({ entries }, async (ctx) => {
      const invoices = await recipe.listInvoices(ctx, { since: "2026-02-01" });
      expect(
        invoices.map(({ id, date, total, currency, title }) => ({
          id,
          date,
          total,
          currency,
          title,
        })),
      ).toEqual([
        {
          id: "INV-A",
          date: "2026-11-01",
          total: 100950,
          currency: "USD",
          title: "Backblaze Computer Backup",
        },
        {
          id: "INV-B",
          date: "2026-10-02",
          total: -500,
          currency: "USD",
          title: "Backblaze Computer Backup",
        },
      ]);
    });
  });

  it.each([
    ["Nummer", { ...PAID, number: undefined }, "without a number"],
    ["Datum", { ...PAID, time: undefined }, "without a readable date"],
    ["Betrag", { ...PAID, total: undefined }, "without a readable total"],
    ["bekannten Status", { ...PAID, status: "Pending" }, "Unknown payment status"],
  ])("meldet eine Zeile ohne %s als Fehler", async (_, entry, message) => {
    await withFake({ entries: [entry] }, async (ctx) => {
      expect((await failure(list(ctx))).message).toContain(message);
    });
  });

  it("bucht einen Betrag mit Minus auch beim Status „Paid“ negativ", async () => {
    await withFake({ entries: [{ ...PAID, total: "-$5.00" }] }, async (ctx) => {
      expect((await list(ctx))[0]?.total).toBe(-500);
    });
  });

  it("meldet einen Fehler statt 0 Rechnungen, wenn die Zeilen nicht mehr zu erkennen sind", async () => {
    await withFake({ rowClass: "payment" }, async (ctx) => {
      expect((await failure(list(ctx))).message).toContain("could not be read");
    });
  });

  it("meldet einen Fehler statt 0 Rechnungen, wenn keine Jahreszahl lesbar ist", async () => {
    await withFake({ years: ["2026-01-01"] }, async (ctx) => {
      expect((await failure(list(ctx))).message).toContain("no years");
    });
  });
});

describe("Rezept backblaze: PDF", () => {
  it("druckt die Rechnung mit Name und Anschrift", async () => {
    await withFake(
      {},
      async (ctx) => {
        const file = await recipe.download(ctx, DOWNLOAD);
        expect(file.filename).toBe("backblaze-INV-A.pdf");
        expect(new TextDecoder().decode(file.bytes.slice(0, 5))).toBe("%PDF-");
        expect(ctx.context.pages()).toHaveLength(1);
      },
      ADDRESS,
    );
  });

  it("meldet „Anmeldung nötig“, wenn der neue Tab die Anmeldung zeigt, und schließt ihn", async () => {
    await withFake(
      { popup: "/user_signin.htm" },
      async (ctx) => {
        expect((await failure(recipe.download(ctx, DOWNLOAD))).name).toBe("LoginRequiredError");
        expect(ctx.context.pages()).toHaveLength(1);
      },
      ADDRESS,
    );
  });
});
