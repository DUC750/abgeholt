/**
 * eBay.de (Käufe): Rechnungen gewerblicher Verkäufer aus „Mein eBay › Käufe“. Bestellungen mit
 * Rechnung haben den Link „Rechnung ansehen“ (/ord/show/taxInfo). Dahinter steht eine Rechnungsseite
 * von eBay, die das Rezept als PDF druckt; liefert der Link ein vom Verkäufer hochgeladenes PDF,
 * nimmt es das. Käufe bei Privatverkäufern haben keine Rechnung.
 */
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const PURCHASES = "https://www.ebay.de/mye/myebay/purchase";

const months = ["jan", "feb", "mär", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "dez"];

/** „19. Okt. 2026“ oder „1. März 2026“ → 2026-10-19 */
function isoDate(text: string): string {
  const m = text.match(/(\d{1,2})\.\s*([A-Za-zä]+)\.?\s+(\d{4})/);
  const month = m ? months.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1 : 0;
  if (!m || month === 0) return text;
  return `${m[3]}-${String(month).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
}

/** Datum einer Karte der Liste, null ohne Bestellung; eine Bestellung ohne lesbares Datum ist ein Fehler */
function orderDate(order: { orderId: string; date: string; invoiceUrl: string | null }) {
  if (!order.orderId && !order.invoiceUrl) return null;
  const date = isoDate(order.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Bestellung ohne lesbares Datum");
  return date;
}

/** „EUR 1.075,99“ → 107599 */
function cents(text: string): number | undefined {
  const m = text.match(/([\d.]+),(\d{2})/);
  return m ? Number(m[1]!.replace(/\./g, "")) * 100 + Number(m[2]) : undefined;
}

interface EbayInvoiceData {
  url: string;
}

export default defineBrowserRecipe({
  id: "ebay-de",
  name: "eBay.de",
  version: "1.0.1",
  loginUrl: PURCHASES,

  async isLoggedIn({ page }) {
    await page.goto(PURCHASES, { waitUntil: "domcontentloaded" });
    // Ohne Sitzung leitet eBay auf signin.ebay.de um
    return (
      new URL(page.url()).hostname === "www.ebay.de" && page.url().includes("/mye/myebay/purchase")
    );
  },

  async listInvoices({ page, step }, { since }) {
    const invoices: InvoiceRef[] = [];
    let previous = "";
    for (let pageNo = 1; ; pageNo++) {
      const orders = await step("Käufe lesen", async () => {
        if (pageNo > 100) throw new Error("Nach 100 Seiten noch nicht am Ende der Käufe");
        // Die Parameter wie in der Seitennavigation; mit page allein zeigt eBay immer die erste Seite
        await page.goto(
          `${PURCHASES}?page=${pageNo}&moduleId=122164&pg=purchase&mp=purchase-module-v2&type=v2`,
          { waitUntil: "domcontentloaded" },
        );
        await page
          .getByRole("heading", { name: "Bestellungen", level: 3 })
          .waitFor({ timeout: 20_000 });
        return page.locator(".m-ph-card").evaluateAll((cards) =>
          cards.map((card) => {
            // innerText statt textContent: die Zeilenumbrüche trennen die Angaben
            // biome-ignore lint/performance/useDomNodeTextContent: siehe oben
            const text = (card as HTMLElement).innerText;
            return {
              orderId: text.match(/Bestellnummer:\s*([\d-]+)/)?.[1] ?? "",
              date: text.match(/Bestelldatum:\s*([^\n]*?\d{4})/)?.[1] ?? "",
              total: text.match(/Gesamtbetrag:\s*([^\n]*?\d,\d{2})/)?.[1] ?? "",
              title: (card.querySelector("h3")?.textContent ?? "").trim(),
              invoiceUrl:
                card.querySelector<HTMLAnchorElement>("a[href*='/ord/show/taxInfo']")?.href ?? null,
            };
          }),
        );
      });
      // Seite leer oder dieselbe wie vorher: am Ende der Liste angekommen
      const key = orders.map((o) => o.orderId).join(",");
      if (orders.length === 0 || key === previous) break;
      previous = key;
      let older = false;
      const dated = await step("Bestellungen prüfen", () =>
        orders.flatMap((order) => {
          const date = orderDate(order);
          if (!date) return [];
          if (date >= since && order.invoiceUrl && !order.orderId)
            throw new Error("Rechnung ohne Bestellnummer");
          return [{ order, date }];
        }),
      );
      for (const { order, date } of dated) {
        if (date < since) {
          older = true;
          continue;
        }
        if (!order.orderId || !order.invoiceUrl || invoices.some((i) => i.id === order.orderId))
          continue;
        invoices.push({
          id: order.orderId,
          date,
          total: cents(order.total),
          title: `eBay ${order.title}`.slice(0, 120),
          data: { url: order.invoiceUrl } satisfies EbayInvoiceData,
        });
      }
      // Neueste zuerst: ab einer Bestellung vor dem Stichtag kommt nichts Neues mehr
      if (older) break;
    }
    return invoices;
  },

  async download({ page, step, fetchFile }, invoice) {
    const { url } = invoice.data as EbayInvoiceData;
    const direct = await step("Rechnung abrufen", () => fetchFile(url));
    if (direct.status === 200 && direct.contentType.includes("pdf")) {
      return { bytes: direct.bytes, filename: `ebay-${invoice.id}.pdf` };
    }
    return step("Rechnungsseite als PDF drucken", async () => {
      await page.goto(url, { waitUntil: "networkidle" });
      await page
        .getByRole("heading", { name: "Rechnung", level: 2, exact: true })
        .waitFor({ timeout: 20_000 });
      await page.emulateMedia({ media: "print" });
      // page.pdf() geht nur headless; Abgeholt ruft headless ab
      const pdf = await page.pdf({ format: "A4", printBackground: true });
      await page.emulateMedia({ media: null });
      return { bytes: new Uint8Array(pdf), filename: `ebay-${invoice.id}.pdf` };
    });
  },
});
