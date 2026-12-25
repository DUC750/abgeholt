/**
 * AliExpress: der Beleg jeder bezahlten Bestellung aus „Konto › Bestellungen“. Der Knopf „Beleg“ an der Bestellung
 * öffnet eine Übersicht mit Bestell-ID, Zahlung, Steuern und Zoll (/p/tax-ui/index.html?orderId=…); AliExpress selbst
 * speichert sie nur als Bild, das Rezept druckt sie als PDF. Die Artikel verkaufen Dritthändler; eine Rechnung des
 * Händlers mit Umsatzsteuer gibt es nur auf Anfrage beim Händler.
 */
import type { Page } from "playwright";
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const ORDERS = "https://www.aliexpress.com/p/order/index.html";
const receiptUrl = (orderId: string) =>
  `https://www.aliexpress.com/p/tax-ui/index.html?isGrayMatch=true&orderId=${orderId}`;

const MONTHS_DE = [
  "jan",
  "feb",
  "mär",
  "apr",
  "mai",
  "jun",
  "jul",
  "aug",
  "sep",
  "okt",
  "nov",
  "dez",
];
const MONTHS_EN = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

/** „9. Nov 2026“ (deutsch) oder „Nov 9, 2026“ (englisch) → 2026-11-09 */
export function parseDate(text: string): string | null {
  const de = text.match(/(\d{1,2})\.\s*([A-Za-zä]+)\.?\s+(\d{4})/);
  const en = text.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})/);
  const [day, month, year] = de
    ? [de[1]!, MONTHS_DE.indexOf(de[2]!.slice(0, 3).toLowerCase()), de[3]!]
    : en
      ? [en[2]!, MONTHS_EN.indexOf(en[1]!.toLowerCase()), en[3]!]
      : ["", -1, ""];
  if (month < 0) return null;
  return `${year}-${String(month + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** „Gesamt: 1.234,56€“ bzw. „Total: €1,234.56“ → Cent */
export function parseAmount(text: string): number | undefined {
  const m = text.match(/(?:Gesamt|Total)\s*:?\s*€?\s*([\d.,]+)/i);
  if (!m) return undefined;
  const amount = m[1]!;
  // Das letzte Trennzeichen vor zwei Ziffern ist das Dezimalzeichen
  const d = amount.match(/^(.*)[.,](\d{2})$/);
  return d
    ? Number(d[1]!.replace(/[.,]/g, "")) * 100 + Number(d[2])
    : Number(amount.replace(/[.,]/g, "")) * 100;
}

/** Unbezahlte und abgebrochene Bestellungen haben keinen Beleg; am Wortanfang, sonst träfe „geschlossen“ auch „Abgeschlossen“ */
export const NO_RECEIPT = /\b(zu zahlen|awaiting payment|geschlossen|storniert|closed|cancel)/i;

interface Row {
  orderId: string;
  status: string;
  text: string;
  shop: string;
}

async function readRows(page: Page): Promise<Row[]> {
  return page.locator(".order-item").evaluateAll((items) =>
    items.map((item) => {
      const link = item.querySelector<HTMLAnchorElement>('a[href*="order/detail.html"]');
      return {
        orderId: link ? (new URL(link.href).searchParams.get("orderId") ?? "") : "",
        status: item.querySelector(".order-item-header-status-text")?.textContent?.trim() ?? "",
        // biome-ignore lint/performance/useDomNodeTextContent: Datum und Betrag stehen erst im gerenderten Text am Stück
        text: (item as HTMLElement).innerText,
        shop:
          item.querySelector(".order-item-store-name, [class*=store-name]")?.textContent?.trim() ??
          "",
      };
    }),
  );
}

export default defineBrowserRecipe({
  id: "aliexpress-de",
  name: "AliExpress",
  version: "1.0.3",
  loginUrl: "https://login.aliexpress.com/",

  async isLoggedIn({ page }) {
    await page.goto(ORDERS);
    await page.waitForLoadState("load");
    // Ohne Sitzung leitet AliExpress auf login.aliexpress.com um
    return new URL(page.url()).pathname.startsWith("/p/order");
  },

  async listInvoices({ page, step, log }, { since }) {
    await step("Bestellungen öffnen", async () => {
      await page.goto(ORDERS);
      await page.locator(".order-item").first().waitFor({ timeout: 30_000 });
    });
    // Neueste zuerst: weiter nachladen, bis die älteste Bestellung vor `since` liegt
    for (let round = 0; ; round++) {
      const rows = await readRows(page);
      const oldest = rows
        .map((row) => parseDate(row.text))
        .filter(Boolean)
        .pop();
      const more = page.getByRole("button", {
        name: /Weitere Bestellungen anzeigen|View orders|More orders/i,
      });
      if ((oldest && oldest < since) || !(await more.isVisible().catch(() => false))) break;
      // Vielkäufer nicht dauerhaft aussperren: das Geladene nehmen und es sagen
      if (round === 50) {
        log("Achtung, Liste unvollständig: nach 50-mal Nachladen fehlen ältere Bestellungen");
        break;
      }
      await step("Weitere Bestellungen laden", async () => {
        await more.click();
        for (let i = 0; i < 20 && (await readRows(page)).length <= rows.length; i++)
          await page.waitForTimeout(500);
      });
    }
    const invoices: InvoiceRef[] = [];
    let withoutReceipt = 0;
    const orders = await step("Bestellungen lesen", async () =>
      (await readRows(page)).flatMap((row) => {
        const date = parseDate(row.text);
        if (date && date < since) return [];
        if (!date) throw new Error("Bestellung ohne lesbares Datum");
        if (!row.orderId && !NO_RECEIPT.test(row.status))
          throw new Error("Bestellung ohne Bestell-ID");
        return [{ row, date }];
      }),
    );
    for (const { row, date } of orders) {
      if (NO_RECEIPT.test(row.status)) {
        withoutReceipt++;
        continue;
      }
      invoices.push({
        id: row.orderId,
        date,
        total: parseAmount(row.text),
        currency: "EUR",
        title: row.shop ? `AliExpress: ${row.shop}` : "AliExpress Bestellung",
      });
    }
    log(`${invoices.length} Bestellungen mit Beleg, ${withoutReceipt} unbezahlt oder abgebrochen`);
    return invoices;
  },

  async download({ page, step }, invoice) {
    await step("Beleg öffnen", async () => {
      const loaded = page.waitForResponse((r) => r.url().includes("queryorderreceiptinfo"), {
        timeout: 30_000,
      });
      await page.goto(receiptUrl(invoice.id));
      const response = await loaded;
      const json = (await response.json().catch(() => null)) as {
        data?: { succeeded?: boolean };
      } | null;
      if (!json?.data?.succeeded)
        throw new Error("AliExpress liefert zu dieser Bestellung keinen Beleg");
      await page.waitForLoadState("networkidle").catch(() => {});
    });
    return step("Beleg als PDF drucken", async () => {
      // Der Cookie-Hinweis gehört nicht in den Beleg: das fest stehende Element um seine Knöpfe ausblenden
      await page.evaluate(() => {
        for (const button of document.querySelectorAll("button, a, [role=button]")) {
          if (!/cookie/i.test(button.textContent ?? "")) continue;
          let e: HTMLElement | null = button as HTMLElement;
          while (e && getComputedStyle(e).position !== "fixed") e = e.parentElement;
          if (e) e.style.display = "none";
        }
        // Ebenso die Knöpfe „Herunterladen“ und „E-Mail senden“ unter dem Beleg (Divs, keine Buttons)
        for (const el of document.querySelectorAll<HTMLElement>("body *")) {
          const text = el.childElementCount === 0 ? (el.textContent ?? "").trim() : "";
          if (
            /^(herunter\s*laden|e-mail senden|download|send email)$/i.test(text) &&
            el.parentElement
          )
            el.parentElement.style.visibility = "hidden";
        }
      });
      await page.emulateMedia({ media: "print" });
      // page.pdf() geht nur headless; Abgeholt ruft headless ab
      const pdf = await page.pdf({ format: "A4", printBackground: true });
      await page.emulateMedia({ media: null });
      return { bytes: new Uint8Array(pdf), filename: `aliexpress-${invoice.id}.pdf` };
    });
  },
});
