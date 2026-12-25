/**
 * handyvertrag.de: Rechnungen aus dem Kundenkonto (service.handyvertrag.de › Vertrag › Rechnungen).
 * Die Rechnungsliste zeigt pro Monat eine Gruppe "Rechnung vom DD.MM.YYYY" mit einem Link zum PDF.
 */
import type { Page } from "playwright";
import {
  defineBrowserRecipe,
  type InvoiceRef,
  LoginRequiredError,
} from "../../../src/recipe/contract.ts";

const LOGIN_URL = "https://service.handyvertrag.de/";
const INVOICES_URL = "https://service.handyvertrag.de/mytariff/invoice/showAll";

interface RawLink {
  id: string;
  date: string | null;
  title: string;
  url: string;
}

function readRawLinks(page: Page): Promise<RawLink[]> {
  return page.evaluate((): RawLink[] => {
    const result: RawLink[] = [];

    // Finde alle showPDF-Links und ordne jedes zu seiner Gruppe "Rechnung vom DD.MM.YYYY" zu.
    const pdfLinks = document.querySelectorAll<HTMLAnchorElement>(
      'a[href^="/mytariff/invoice/showPDF/"]',
    );

    for (const link of pdfLinks) {
      const href = link.getAttribute("href") ?? "";
      const linkText = (link.textContent ?? "").trim();

      // Einzelverbindungsnachweise überspringen
      if (/Einzelverbindung/i.test(linkText)) continue;

      // Nur echte Rechnungs-Links (Text enthält "Rechnung" oder "PDF" oder ist leer)
      if (linkText && !/Rechnung/i.test(linkText) && !/PDF/i.test(linkText)) {
        continue;
      }

      // Gehe im DOM nach oben, bis wir ein Element mit dem Gruppentext finden
      let date: string | null = null;
      let el: Element | null = link;
      while (el && el !== document.body) {
        const text = el.textContent ?? "";
        const match = text.match(/Rechnung vom (\d{2}\.\d{2}\.\d{4})/);
        if (match) {
          date = match[1] ?? null;
          break;
        }
        el = el.parentElement;
      }
      if (!date) continue;

      const iso = date.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
      const dateIso = iso ? `${iso[3]}-${iso[2]}-${iso[1]}` : null;
      const pdfId = href.split("/").pop() ?? "";

      result.push({
        id: `${dateIso}-${pdfId}`,
        date: dateIso,
        title: `handyvertrag.de Rechnung vom ${date}`,
        url: href,
      });
    }

    return result;
  });
}

/** Ein Link ohne PDF: tot (dann lassen wir ihn liegen), oder die Sitzung ist abgelaufen */
async function expectSession(page: Page) {
  const response = await page.request.fetch(INVOICES_URL);
  if (!new URL(response.url()).pathname.startsWith("/mytariff/invoice/showAll"))
    throw new LoginRequiredError("Sitzung abgelaufen, bitte erneut anmelden");
}

/**
 * Ob hinter dem Link ein PDF liegt. Manche alte Links zeigen auf eine HTML-Seite oder ins Leere (404); ein Fehler
 * des Portals ist dagegen ein Fehler des Abrufs, sonst fehlten Rechnungen bei Status „erfolgreich“.
 */
async function isPdf(page: Page, url: string): Promise<boolean> {
  const response = await page.request.fetch(url);
  const status = response.status();
  if (status >= 500 || [401, 403, 429].includes(status))
    throw new Error(`Rechnung: HTTP ${status}`);
  return (response.headers()["content-type"] ?? "").toLowerCase().includes("application/pdf");
}

async function filterPdfLinks(
  page: Page,
  rawLinks: RawLink[],
  since: string,
  log: (line: string) => void,
): Promise<InvoiceRef[]> {
  const invoices: InvoiceRef[] = [];
  const inPeriod = rawLinks.flatMap((raw) =>
    raw.date && raw.date >= since ? [{ ...raw, date: raw.date }] : [],
  );

  for (const raw of inPeriod) {
    if (!(await isPdf(page, `https://service.handyvertrag.de${raw.url}`))) {
      await expectSession(page);
      continue;
    }

    invoices.push({
      id: raw.id,
      date: raw.date,
      title: raw.title,
      data: { url: raw.url },
    });
  }

  // Der Zeitraum enthält immer die neuesten Rechnungen: Ist keine davon ein PDF, stimmt etwas nicht
  if (inPeriod.length > 0 && invoices.length === 0)
    throw new Error(`Keine der ${inPeriod.length} Rechnungen im Zeitraum lieferte ein PDF`);
  if (invoices.length < inPeriod.length)
    log(`${inPeriod.length - invoices.length} Links ohne PDF übersprungen`);
  return invoices;
}

export default defineBrowserRecipe({
  id: "handyvertrag-de",
  name: "handyvertrag.de",
  version: "1.0.1",
  loginUrl: LOGIN_URL,
  hosts: ["service.handyvertrag.de"],

  async isLoggedIn({ page }) {
    await page.goto(INVOICES_URL);
    return new URL(page.url()).pathname.startsWith("/mytariff/invoice/showAll");
  },

  async listInvoices({ page, step, log }, { since }) {
    await step("Rechnungen öffnen", () => page.goto(INVOICES_URL));
    const rawLinks = await step("Rechnungs-Links lesen", () => readRawLinks(page));
    return step("Rechnungen prüfen", () => filterPdfLinks(page, rawLinks, since, log));
  },

  async download({ step, fetchFile }, invoice) {
    const { url } = invoice.data as { url: string };
    const fullUrl = url.startsWith("http") ? url : `https://service.handyvertrag.de${url}`;
    const file = await step("Rechnung herunterladen", () => fetchFile(fullUrl));
    if (file.status !== 200) {
      throw new Error(`Rechnung: HTTP ${file.status}`);
    }
    return { bytes: file.bytes, filename: `handyvertrag-${invoice.date}.pdf` };
  },
});
