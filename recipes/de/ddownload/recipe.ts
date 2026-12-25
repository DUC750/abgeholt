/**
 * ddownload.com: Rechnungen der Premium-Käufe aus „Konto › Transaktionen“. Jede Zeile der Tabelle (Datum,
 * Transaktions-ID, Produkt, Betrag) hat einen Link „PDF“ (`/?op=invoice_download&id=…&token=…`), der die Rechnung
 * mit der Sitzung liefert.
 */
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const ACCOUNT = "https://ddownload.com/account";

const MONTHS_DE = [
  "januar",
  "februar",
  "märz",
  "april",
  "mai",
  "juni",
  "juli",
  "august",
  "september",
  "oktober",
  "november",
  "dezember",
];
const MONTHS_EN = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** „18. August 2026 10:12“ oder „August 18, 2026“ → 2026-08-18 */
export function parseDate(text: string): string | null {
  const de = text.match(/(\d{1,2})\.\s*([A-Za-zä]+)\s+(\d{4})/);
  const en = text.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  const parts = de
    ? { day: de[1]!, month: MONTHS_DE.indexOf(de[2]!.toLowerCase()), year: de[3]! }
    : en
      ? { day: en[2]!, month: MONTHS_EN.indexOf(en[1]!.toLowerCase()), year: en[3]! }
      : null;
  if (!parts || parts.month < 0) return null;
  return `${parts.year}-${String(parts.month + 1).padStart(2, "0")}-${parts.day.padStart(2, "0")}`;
}

/** „€29.99 EUR“ → { total: 2999, currency: "EUR" } */
export function parseAmount(text: string): { total: number; currency: string } | null {
  const m = text.match(/[€$]\s*([\d,]+)\.(\d{2})\s*([A-Z]{3})?/);
  if (!m) return null;
  return {
    total: Number(m[1]!.replace(/,/g, "")) * 100 + Number(m[2]),
    currency: m[3] ?? (text.includes("$") ? "USD" : "EUR"),
  };
}

export default defineBrowserRecipe({
  id: "ddownload-de",
  name: "ddownload",
  version: "1.0.3",
  loginUrl: "https://ddownload.com/login",

  async isLoggedIn({ page }) {
    await page.goto(ACCOUNT);
    await page.waitForLoadState("load");
    // Ohne Sitzung leitet ddownload auf /login um
    return new URL(page.url()).pathname.startsWith("/account");
  },

  async listInvoices({ page, step, log }, { since }) {
    await step("Transaktionen öffnen", () => page.goto(`${ACCOUNT}#sec-transactions`));
    const rows = await step("Transaktionen lesen", () =>
      page.locator('tr:has(a[href*="op=invoice_download"])').evaluateAll((trs) =>
        trs.map((tr) => ({
          // biome-ignore lint/performance/useDomNodeTextContent: die Zellen stehen erst gerendert getrennt
          text: (tr as HTMLElement).innerText.replace(/\s+/g, " "),
          url: (tr.querySelector('a[href*="op=invoice_download"]') as HTMLAnchorElement).href,
        })),
      ),
    );
    const dated = await step("Transaktionen prüfen", () =>
      rows.map((row) => {
        const date = parseDate(row.text);
        if (!date) throw new Error("Transaktion ohne lesbares Datum");
        return { ...row, date };
      }),
    );
    const invoices: InvoiceRef[] = [];
    for (const row of dated) {
      const { date } = row;
      if (date < since) continue;
      const id = row.text.match(/#(\d+)/)?.[1] ?? new URL(row.url).searchParams.get("id") ?? "";
      const product = row.text.match(/#\d+\s+(.+?)\s+[€$]/)?.[1];
      invoices.push({
        id,
        date,
        ...(parseAmount(row.text) ?? {}),
        title: product ? `ddownload ${product}` : "ddownload Premium",
        data: { url: row.url },
      });
    }
    log(`${invoices.length} Rechnungen`);
    return invoices;
  },

  async download({ step, fetchFile }, invoice) {
    const { url } = invoice.data as { url: string };
    const file = await step("Rechnung laden", () => fetchFile(url));
    if (file.status !== 200 || !file.contentType.includes("pdf"))
      throw new Error(`Rechnung: HTTP ${file.status}`);
    return { bytes: file.bytes, filename: `ddownload-${invoice.id}.pdf` };
  },
});
