/**
 * Amazon.de: Rechnungen der Bestellungen aus „Meine Bestellungen“. Je Bestellung führt der Link
 * „Rechnung“ zu einem Popover mit den Dokumenten (Rechnung, Gutschrift …) als PDF unter
 * /documents/download/<id>/invoice.pdf. Bestellungen ohne Rechnung (Marktplatz-Händler, die noch
 * keine hochgeladen haben) bleiben liegen und kommen bei einem späteren Abruf dran.
 * Eine API gibt es nur für Amazon Business.
 */
import type { Page } from "playwright";
import type { BrowserContextForRecipe, InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe, LoginRequiredError } from "../../../src/recipe/contract.ts";

const BASE = "https://www.amazon.de";
const ORDERS = `${BASE}/your-orders/orders`;

const months = [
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

// Die Sprache der Seiten folgt der Spracheinstellung des Kontos auf amazon.de (Cookie lc-acbde),
// nicht dem Browser; das Präfix /-/de/ in der Adresse erzwingt kein Deutsch (geprüft 2026-12).
// Umstellen hieße, eine Einstellung des Kontos zu ändern, deshalb liest das Rezept beide Sprachen.
const monthsEn = [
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

/** „1. November 2026“ (Konto auf Deutsch) oder „1 November 2026“ (Konto auf Englisch) → 2026-11-01 */
export function isoDate(text: string): string {
  const [, day = "", name = "", year = ""] =
    text.match(/(\d{1,2})\.?\s*([A-Za-zäÄ]+)\s+(\d{4})/) ?? [];
  const lower = name.toLowerCase();
  const month = Math.max(months.indexOf(lower), monthsEn.indexOf(lower)) + 1;
  if (!year || month === 0) return text;
  return `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** „1.234,56 €“ oder „€1,234.56“ → 123456 */
export function cents(text: string): number | undefined {
  const [, euros, decimals] =
    text.match(/([\d.]+),(\d{2})(?!\d)/) ?? text.match(/([\d,]+)\.(\d{2})(?!\d)/) ?? [];
  if (!euros || !decimals) return undefined;
  const sign = text.includes("-") ? -1 : 1;
  return sign * (Number(euros.replace(/[.,]/g, "")) * 100 + Number(decimals));
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Rechnungs-Links aus dem Popover einer Bestellung; bei englischer Kontosprache mit Präfix /-/en/ */
export function documentLinks(html: string): { path: string; label: string }[] {
  return [
    ...html.matchAll(
      /href="((?:\/-\/[a-z]{2})?\/documents\/download\/[\w-]+\/[^"]+\.pdf)"[^>]*>\s*([^<]*?)\s*</g,
    ),
  ].map(([, path, label]) => ({
    path: path!.replace(/&amp;/g, "&"),
    label: label ?? "",
  }));
}

/**
 * Kennung je Dokument einer Bestellung aus den Beschriftungen im Popover. Die Dokument-ID im Link taugt dafür nicht:
 * Amazon vergibt sie bei jedem Abruf neu (geprüft 2026-12). Eine einzelne Rechnung heißt „Rechnung“, mehrere heißen
 * „Rechnung 1“, „Rechnung 2“. Gibt es mehrere einer Art, gehört ihre Anzahl zur Kennung: Kommt eine dazu, gelten alle
 * dieser Art als neu. So lädt der Abruf nach einer Umnummerierung etwas doppelt, statt eine Rechnung auszulassen.
 */
export function documentKeys(labels: string[]): string[] {
  const names = labels.map((label) => label || "Rechnung");
  const kindOf = (name: string) => name.replace(/\s*\d+$/, "");
  return names.map((name, index) => {
    const kind = kindOf(name);
    const sameKind = names.filter((other) => kindOf(other) === kind);
    if (sameKind.length === 1) return name;
    const distinct = new Set(sameKind).size === sameKind.length;
    const position = names.slice(0, index + 1).filter((other) => kindOf(other) === kind).length;
    return `${distinct ? name : `${kind} ${position}`} von ${sameKind.length}`;
  });
}

/**
 * Bestellnummer in der Kennung. Abos (D01-…) bekamen in einem Konto je Abrechnung eine neue Nummer (gemeldet 2026-12,
 * #214); das Abrechnungsdatum hält die Rechnungen auch bei gleicher Nummer auseinander.
 */
const orderKey = (orderId: string, date: string) =>
  /^\d/.test(orderId) ? orderId : `${orderId}/${date}`;

/**
 * Bestellkarten der offenen Seite. Ein fehlendes Pflichtfeld ist ein Fehler statt still weniger Rechnungen
 * (docs/rezepte-entwickeln.md, „Rules“).
 */
async function readCards(page: Page, since: string) {
  const cards = await page.locator(".order-card").evaluateAll((cards) =>
    cards.map((card) => {
      const head = card.querySelector(".order-header") as HTMLElement | null;
      // innerText statt textContent: die Zeilen (Beschriftung, darunter Wert) tragen das Format
      // biome-ignore lint/performance/useDomNodeTextContent: siehe oben
      const header = head?.innerText ?? "";
      const after = (label: RegExp) =>
        header
          .split("\n")
          .map((l) => l.trim())
          .find((_, i, lines) => i > 0 && label.test(lines[i - 1]!)) ?? "";
      const invoiceLink = [...card.querySelectorAll("a")].find((a) =>
        (a.getAttribute("href") ?? "").includes("/your-orders/invoice/popover"),
      );
      return {
        orderId: header.match(/\b(?:\d{3}|[A-Z]\d{2})-\d{7}-\d{7}\b/)?.[0] ?? "",
        // Sprache folgt dem Amazon-Konto: Deutsch oder Englisch
        // Abo-Karten (Prime …) nennen statt der Bestellung das Abrechnungsdatum
        date: after(/BESTELLUNG AUFGEGEBEN|ORDER PLACED|ABGERECHNET AM|CHARGED ON/i),
        total: after(/^(SUMME|TOTAL)/i),
        popover: invoiceLink?.getAttribute("href") ?? null,
      };
    }),
  );
  if (cards.some((card) => !ISO_DATE.test(isoDate(card.date)))) {
    throw new Error("Bestellung ohne lesbares Datum: Kopf der Bestellkarte hat sich geändert");
  }
  if (cards.some((card) => card.popover && !card.orderId && isoDate(card.date) >= since)) {
    throw new Error("Bestellung ohne lesbare Nummer: Kopf der Bestellkarte hat sich geändert");
  }
  return cards;
}

interface AmazonInvoiceData {
  /** Popover der Bestellung; nennt beim Herunterladen den dann gültigen Link */
  popover: string;
  /** Beleg innerhalb der Bestellung, siehe documentKeys */
  key: string;
}

/**
 * Popover einer Bestellung als HTML. Eine Fehlerseite ist ein Fehler, nicht „noch keine Rechnung“ (#226). Ist die
 * Sitzung abgelaufen, leitet Amazon auf die Anmeldung um, und die kommt mit HTTP 200 (geprüft 2027-01).
 */
async function loadPopover(fetchFile: BrowserContextForRecipe["fetchFile"], url: string) {
  const { status, bytes } = await fetchFile(url);
  if (status !== 200) throw new Error(`HTTP ${status}`);
  const html = new TextDecoder().decode(bytes);
  if (/<form\b[^>]*\/ap\/signin/.test(html)) throw new LoginRequiredError("Sitzung abgelaufen");
  return html;
}

/**
 * Link eines Belegs aus dem gerade geladenen Popover. Der Link aus dem Auflisten taugt dafür nicht: Bei langen Abrufen
 * liefert er später oft kein PDF mehr (gemeldet 2026-12, #214). Kommt seit dem Auflisten ein Beleg derselben Art dazu,
 * passt die Kennung nicht mehr: ein Fehler statt einer falschen Datei; der nächste Abruf lädt mit neuer Kennung.
 */
function currentPath(html: string, key: string): string {
  const documents = documentLinks(html);
  if (documents.length === 0)
    throw new Error("Keine Rechnung in der Antwort, vielleicht ist die Anmeldung abgelaufen");
  const index = documentKeys(documents.map(({ label }) => label)).indexOf(key);
  const document = documents[index];
  if (!document) throw new Error("Der Beleg steht nicht mehr so in den Rechnungen der Bestellung");
  return document.path;
}

export default defineBrowserRecipe({
  id: "amazon-de",
  name: "Amazon.de",
  version: "1.1.1",
  // Ohne Sitzung leitet Amazon zur Anmeldung um und danach zurück zu den Bestellungen
  loginUrl: ORDERS,

  async isLoggedIn({ page }) {
    await page.goto(ORDERS, { waitUntil: "domcontentloaded" });
    return new URL(page.url()).pathname.startsWith("/your-orders");
  },

  async listInvoices({ page, step, fetchFile, log }, { since }) {
    const invoices: InvoiceRef[] = [];
    const firstYear = Number(since.slice(0, 4));
    for (let year = new Date().getFullYear(); year >= firstYear; year--) {
      for (let pageIndex = 0; pageIndex < 100; pageIndex++) {
        const orders = await step(`Bestellungen ${year} lesen`, async () => {
          await page.goto(`${ORDERS}?timeFilter=year-${year}&page=${pageIndex}`, {
            waitUntil: "domcontentloaded",
          });
          await page
            .getByRole("heading", { name: /^(Meine Bestellungen|Your Orders)$/ })
            .waitFor({ timeout: 20_000 });
          return readCards(page, since);
        });
        if (orders.length === 0) break;
        let older = false;
        for (const order of orders) {
          const date = isoDate(order.date);
          if (date < since) {
            older = true;
            continue;
          }
          const { popover } = order;
          if (!popover) continue;
          const html = await step("Rechnungen der Bestellung abfragen", () =>
            loadPopover(fetchFile, popover),
          );
          const documents = documentLinks(html);
          if (documents.length === 0) {
            log(`Bestellung vom ${date}: noch keine Rechnung`);
            continue;
          }
          const keys = documentKeys(documents.map(({ label }) => label));
          for (const [index, { label }] of documents.entries()) {
            const key = keys[index]!;
            invoices.push({
              // Bestellnummer plus Beschriftung: kommt später eine Gutschrift dazu, bleibt die erste ID gleich
              id: `${orderKey(order.orderId, date)}/${key}`,
              date,
              total: documents.length === 1 ? cents(order.total) : undefined,
              title: `Amazon ${label || "Rechnung"} ${order.orderId}`,
              data: { popover, key } satisfies AmazonInvoiceData,
            });
          }
        }
        // Bestellungen kommen neueste zuerst: ab einer älteren als der Stichtag ist das Jahr fertig
        if (older) break;
        const next = page.getByRole("link", { name: /^(Weiter|Next)/ });
        if ((await next.count()) === 0) break;
      }
    }
    return invoices;
  },

  async download({ step, fetchFile }, invoice) {
    const { popover, key } = invoice.data as AmazonInvoiceData;
    const path = await step("Link der Rechnung holen", async () =>
      currentPath(await loadPopover(fetchFile, popover), key),
    );
    const file = await step("Rechnung herunterladen", () => fetchFile(path));
    if (file.status !== 200) throw new Error(`HTTP ${file.status}`);
    return { bytes: file.bytes, filename: `amazon-${invoice.id.replaceAll("/", "-")}.pdf` };
  },
});
