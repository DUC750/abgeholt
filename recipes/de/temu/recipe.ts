/**
 * Temu: die Quittung jeder bezahlten Bestellung aus „Deine Bestellungen“. Die Seite lädt die Bestellungen über
 * `/api/bg/aristotle/user_order_list` (weitere lädt der Knopf „Mehr“); das Rezept liest diese Antworten mit. Die
 * Quittung steht unter `bgt_order_receipt.html?parent_order_sn=…` („Quittung ansehen“ an der Bestellung) mit
 * Artikeln, Händlern, Versand, Einfuhrabgaben und enthaltener Umsatzsteuer; das Rezept druckt sie als PDF.
 */
import type { Page, Response } from "playwright";
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const ORDERS = "https://www.temu.com/bgt_orders.html";
const receiptUrl = (sn: string) =>
  `https://www.temu.com/bgt_order_receipt.html?parent_order_sn=${sn}`;

interface Order {
  parent_order_sn: string;
  parent_order_time: number;
  status_prompt: string;
  price_desc?: { currency?: string; display_amount?: string };
}

interface OrderList {
  view_orders?: Order[];
  has_next_page?: boolean;
  has_next?: boolean;
}

/** Unbezahlte und stornierte Bestellungen haben keine Quittung */
export const NO_RECEIPT = /storniert|zahlung ausstehend|unbezahlt|awaiting payment|cancel/i;

/** „23,21“ oder „1.234,56“ → Cent */
export function parseAmount(text: string | undefined): number | undefined {
  const m = text?.replace(/\s/g, "").match(/^([\d.]+),(\d{2})$/) ?? text?.match(/^(\d+)\.(\d{2})$/);
  return m ? Number(m[1]!.replace(/\./g, "")) * 100 + Number(m[2]) : undefined;
}

const isoDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

/** Nur die Bestellliste von Temu, nicht jede Adresse, in der ihr Pfad irgendwo vorkommt */
function isOrderListUrl(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url);
    const temu = hostname === "temu.com" || hostname.endsWith(".temu.com");
    return temu && pathname === "/api/bg/aristotle/user_order_list";
  } catch {
    // Eine ungültige Adresse ist nicht Temus Bestellliste
    return false;
  }
}

/** Früheste glaubhafte Bestellzeit (Sekunden seit 1970): Temu startete im September 2022, Januar lässt Spielraum */
const EARLIEST_ORDER_TIME = Date.UTC(2022, 0, 1) / 1000;

/** So weit darf eine Bestellzeit in der Zukunft liegen (Uhr des Rechners) */
const CLOCK_SKEW_SECONDS = 2 * 86_400;

/**
 * Eine Bestellung mit dem, was das Rezept zum Erkennen und Einordnen braucht: Nummer und eine glaubhafte Zeit in
 * Sekunden. Millisekunden oder Ausreißer ließen Bestellungen still wegfallen oder das Nachladen zu früh enden.
 */
function isOrder(value: unknown): value is Order {
  const order = value as Partial<Order> | null;
  const raw: unknown = order?.parent_order_time;
  // Erst der Typ: Nicht jeder Wert aus JSON lässt sich in eine Zahl umwandeln
  const time = typeof raw === "number" || typeof raw === "string" ? Number(raw) : Number.NaN;
  const latest = Date.now() / 1000 + CLOCK_SKEW_SECONDS;
  return Boolean(order?.parent_order_sn) && time >= EARLIEST_ORDER_TIME && time <= latest;
}

/**
 * Antwort → Bestellliste. Keine Antwort ist vertrauenswürdig: Sie kann unlesbar, eine Fehlerantwort, fremd oder
 * unerwartet geformt sein. Nur eine, die wirklich eine Bestellliste enthält, zählt. Fehlerantwort, unlesbar oder ohne
 * Liste: null; Liste mit Einträgen, die keine Bestellungen sind: "unrecognized". Eine verspätete Antwort einer
 * früheren Seitenladung (etwa aus `isLoggedIn`) mit gültiger Liste kommt hier durch; dass jede Bestellung nur einmal
 * zählt, regelt `loadOrders`. `hasMore` fehlt, wenn Temu dazu nichts sagt.
 */
async function readOrderList(response: Response) {
  if (!response.ok()) return null;
  const body = (await response.json().catch(() => null)) as OrderList | null;
  if (!Array.isArray(body?.view_orders)) return null;
  if (!body.view_orders.every(isOrder)) return "unrecognized";
  return { orders: body.view_orders, hasMore: body.has_next_page ?? body.has_next };
}

/** Höchstzahl der Runden Nachladen (je ein Klick auf „Mehr“) */
const MAX_ROUNDS = 60;

/**
 * So lange wartet das Rezept je Runde höchstens, auf den Knopf „Mehr“ und auf neue Bestellungen zusammen: Temu lädt
 * langsam
 */
const ROUND_WAIT_MS = 20_000;

/** Attribut, mit dem `markLoadMore` den Knopf „Mehr“ kennzeichnet, damit nur er geklickt wird */
const MORE_MARK = "data-abgeholt-more";

/**
 * Kennzeichnet den Knopf „Mehr“ unter der Liste. Die Seite ist nicht vertrauenswürdig und hat weitere „Mehr“ (Kopf-
 * und Mobilmenü, Menü je Bestellung, Fußzeile, Formulare), die nie geklickt werden dürfen. Deshalb gilt nur ein
 * Element mit genau dem Text „Mehr“, wenn es
 * - sichtbar ist und Mausereignisse annimmt,
 * - weder in einem Link noch in einem Formular noch ein Submit-Knopf ist,
 * - im Behälter der Liste oder dessen Elternelement steht (der Behälter ist der kleinste gemeinsame Vorfahre der
 *   Stellen, die eine bekannte Bestellnummer zeigen, nie body oder html),
 * - nicht in einer Bestellkarte liegt (auch nicht in der zu einer unbekannten Bestellung) und im Dokument nach der
 *   letzten bekannten Karte kommt
 * und es genau eines gibt. Sonst wird nichts gekennzeichnet, und es gibt keinen Klick. Läuft im Browser, daher
 * ohne Verweise nach außen.
 */
function markLoadMore({
  attribute,
  orderNumbers,
}: {
  attribute: string;
  orderNumbers: string[];
}): boolean {
  for (const old of document.querySelectorAll(`[${attribute}]`)) old.removeAttribute(attribute);
  if (orderNumbers.length === 0) return false;
  const known = new RegExp(
    orderNumbers.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
  );
  const shown = (element: Element) => element.getClientRects().length > 0;
  const anchors: Element[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (
      parent &&
      !parent.closest("script, style, template, noscript") &&
      known.test(node.nodeValue ?? "")
    )
      anchors.push(parent);
  }
  for (const link of document.querySelectorAll("a[href]"))
    if (known.test(link.getAttribute("href") ?? "")) anchors.push(link);
  const visibleAnchors = anchors.filter(shown);
  if (visibleAnchors.length === 0) return false;
  let container: Element | null = visibleAnchors[0]!;
  while (container && !visibleAnchors.every((anchor) => container?.contains(anchor)))
    container = container.parentElement;
  // Ist die Fundstelle selbst der gemeinsame Vorfahr (eine einzige Karte), zählt ihr Elternelement
  if (container && visibleAnchors.includes(container)) container = container.parentElement;
  if (!container || container === document.body || container === document.documentElement)
    return false;
  const parent = container.parentElement;
  const scope =
    parent && parent !== document.body && parent !== document.documentElement ? parent : container;
  const cardOf = (anchor: Element) => {
    let card = anchor;
    while (card.parentElement && card.parentElement !== container) card = card.parentElement;
    return card;
  };
  const cards = visibleAnchors.map(cardOf);
  const lastCard = cards.reduce((last, card) =>
    last.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING ? card : last,
  );
  // Auch Karten zu Bestellungen, die das Rezept nicht kennt (verworfene Antwort), sind keine Knöpfe der Liste
  for (const link of document.querySelectorAll("a[href*='parent_order_sn=']"))
    if (container.contains(link) && link !== container) cards.push(cardOf(link));
  const withText = [...scope.querySelectorAll("*")].filter(
    (el) => (el.textContent ?? "").trim() === "Mehr",
  );
  const matches = withText.filter((el) => {
    if (withText.some((other) => other !== el && el.contains(other))) return false;
    if (el.closest("a[href], form, [type=submit]")) return false;
    if (cards.some((card) => card.contains(el))) return false;
    if (!(lastCard.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    const style = getComputedStyle(el);
    return (
      shown(el) &&
      style.visibility === "visible" &&
      style.opacity !== "0" &&
      style.pointerEvents !== "none"
    );
  });
  if (matches.length !== 1) return false;
  matches[0]!.setAttribute(attribute, "");
  return true;
}

const MORE_FAILS =
  "Temu meldet ältere Bestellungen, aber der Knopf „Mehr“ zum Nachladen fehlt oder lässt sich nicht klicken";

/**
 * Klickt auf „Mehr“, bis die älteste Bestellung vor `since` liegt oder Temu keine weiteren meldet. Kommen gemeldete
 * nicht an (Knopf fehlt oder nicht klickbar, nichts Neues nach dem Klick, `maxRounds` erreicht), ist das ein
 * Fehler. Je Runde gelten höchstens `waitMs` für Knopf und Antwort zusammen.
 */
async function loadOlder(
  page: Page,
  since: string,
  { orders, hasMore }: { orders: Map<string, Order>; hasMore: () => boolean },
  { maxRounds, waitMs }: { maxRounds: number; waitMs: number },
) {
  const incomplete = (reason: string) => new Error(`Bestellungen unvollständig: ${reason}`);
  for (let round = 0; hasMore(); round++) {
    const oldest = Math.min(...[...orders.values()].map((o) => o.parent_order_time));
    if (isoDay(oldest) < since) break;
    if (round >= maxRounds) {
      // Erneut abrufen hilft hier nicht: Ein Fehler rückt den Abrufzeitraum nicht weiter
      throw incomplete(
        `Temu meldet im Abrufzeitraum ältere Bestellungen, aber das Rezept hört nach ${maxRounds} Runden Nachladen auf. Erneut abrufen hilft nicht: einmal ab einem späteren Datum abrufen oder ein neues Konto mit späterem Startdatum anlegen, siehe Rezepte › Temu`,
      );
    }
    const deadline = Date.now() + waitMs;
    const before = orders.size;
    // Den Knopf abwarten: Temu zeigt ihn erst nach der Antwort und ersetzt ihn beim Laden durch einen Spinner
    let found = false;
    while (!found) {
      found = await page.evaluate(markLoadMore, {
        attribute: MORE_MARK,
        orderNumbers: [...orders.keys()],
      });
      if (found || Date.now() >= deadline) break;
      await page.waitForTimeout(500);
    }
    const marked = page.locator(`[${MORE_MARK}]`);
    if (!found || (await marked.count()) !== 1) throw incomplete(MORE_FAILS);
    try {
      // Mindestens eine halbe Sekunde zum Klicken, auch wenn der Knopf erst spät kam
      await marked.click({ timeout: Math.max(deadline - Date.now(), 500) });
    } catch {
      throw incomplete(MORE_FAILS);
    }
    while (Date.now() < deadline && orders.size === before && hasMore()) {
      await page.waitForTimeout(250);
    }
    if (orders.size === before && hasMore())
      throw incomplete("Temu meldet ältere Bestellungen, aber beim Nachladen kommen keine neuen");
  }
}

/**
 * Bestellungen der Seite, jede einmal (nach `parent_order_sn`), auch wenn Temu eine Seite doppelt schickt; ältere lädt
 * `loadOlder` nach. Kommt keine Bestellung an, ist das ein Fehler: Kamen nur Bestelllisten mit unbekannten Einträgen,
 * erkennt das Rezept die Liste nicht, sonst zeigt Temu keine Bestellungen (keine vorhanden, Anmeldung abgelaufen oder
 * Prüfung).
 */
export async function loadOrders(
  page: Page,
  since: string,
  { maxRounds = MAX_ROUNDS, waitMs = ROUND_WAIT_MS }: { maxRounds?: number; waitMs?: number } = {},
): Promise<Order[]> {
  const orders = new Map<string, Order>();
  let hasMore = false;
  // false: Bestelllisten kamen, aber nur mit Einträgen, die das Rezept nicht versteht
  let recognized: boolean | undefined;
  const collect = async (r: Response) => {
    try {
      if (!isOrderListUrl(r.url())) return;
      const list = await readOrderList(r);
      if (!list) return;
      recognized ||= list !== "unrecognized";
      if (list === "unrecognized") return;
      const before = orders.size;
      for (const order of list.orders) orders.set(order.parent_order_sn, order);
      // Nur Bekanntes belebt „es gibt noch mehr“ nicht wieder (verspätete oder doppelte Seite)
      if (orders.size > before) hasMore = Boolean(list.hasMore);
      else if (list.hasMore === false) hasMore = false;
    } catch {
      // Eine Antwort, die sich nicht auswerten lässt, zählt nicht
    }
  };
  page.on("response", collect);
  try {
    await page.goto(ORDERS);
    for (let i = 0; i < 40 && orders.size === 0; i++) await page.waitForTimeout(500);
    if (orders.size === 0) {
      throw new Error(
        recognized === false
          ? "Temu antwortet, aber das Rezept erkennt die Bestellliste nicht"
          : "Temu zeigt keine Bestellungen (Anmeldung abgelaufen oder Prüfung durch Temu)",
      );
    }
    await loadOlder(page, since, { orders, hasMore: () => hasMore }, { maxRounds, waitMs });
  } finally {
    page.off("response", collect);
  }
  return [...orders.values()];
}

export default defineBrowserRecipe({
  id: "temu-de",
  name: "Temu",
  version: "1.0.3",
  loginUrl: "https://www.temu.com/login.html",

  async isLoggedIn({ page }) {
    await page.goto(ORDERS);
    await page.waitForLoadState("load");
    // Ohne Sitzung leitet Temu auf login.html um
    return new URL(page.url()).pathname === "/bgt_orders.html";
  },

  async listInvoices({ page, step, log }, { since }) {
    const orders = await step("Bestellungen lesen", () => loadOrders(page, since));
    const invoices: InvoiceRef[] = [];
    let withoutReceipt = 0;
    for (const order of orders) {
      const date = isoDay(order.parent_order_time);
      if (date < since) continue;
      if (NO_RECEIPT.test(order.status_prompt)) {
        withoutReceipt++;
        continue;
      }
      invoices.push({
        id: order.parent_order_sn,
        date,
        total: parseAmount(order.price_desc?.display_amount),
        currency: order.price_desc?.currency || "EUR",
        title: "Temu Bestellung",
      });
    }
    log(`${invoices.length} Bestellungen mit Quittung, ${withoutReceipt} unbezahlt oder storniert`);
    return invoices;
  },

  async download({ page, step }, invoice) {
    await step("Quittung öffnen", async () => {
      await page.goto(receiptUrl(invoice.id));
      await page.getByText(invoice.id).first().waitFor({ timeout: 30_000 });
    });
    return step("Quittung als PDF drucken", async () => {
      // Die Seite hat eigene Druckregeln (Kopfzeile und Knöpfe weg)
      await page.emulateMedia({ media: "print" });
      // page.pdf() geht nur headless; Abgeholt ruft headless ab
      const pdf = await page.pdf({ format: "A4", printBackground: true });
      await page.emulateMedia({ media: null });
      return { bytes: new Uint8Array(pdf), filename: `temu-${invoice.id}.pdf` };
    });
  },
});
