/**
 * Temu: die Quittung jeder bezahlten Bestellung aus „Deine Bestellungen“. Die Seite lädt die Bestellungen über
 * `/api/bg/aristotle/user_order_list` (weitere lädt der Knopf „Mehr“); das Rezept liest diese Antworten mit. Die
 * Quittung steht unter `bgt_order_receipt.html?parent_order_sn=…` („Quittung ansehen“ an der Bestellung) mit
 * Artikeln, Händlern, Versand, Einfuhrabgaben und enthaltener Umsatzsteuer; das Rezept druckt sie als PDF.
 */
import type { ElementHandle, Page, Response } from "playwright";
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe, LoginRequiredError } from "../../../src/recipe/contract.ts";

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
  // Die Nummer muss Text sein: Das Rezept sucht sie auf der Seite
  const number = typeof order?.parent_order_sn === "string" && order.parent_order_sn !== "";
  return number && time >= EARLIEST_ORDER_TIME && time <= latest;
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
 * So lange wartet das Rezept je Runde auf den Knopf „Mehr“ und auf neue Bestellungen zusammen: Temu lädt langsam. Der
 * Klick bekommt mindestens 500 ms, die Runde kann also knapp länger dauern.
 */
const ROUND_WAIT_MS = 20_000;

/** So lange wartet das Rezept nach dem Öffnen der Seite auf die erste Bestellliste */
const FIRST_WAIT_MS = 20_000;

/**
 * Findet die letzte Bestellkarte der Liste. Die Seite ist nicht vertrauenswürdig; der Anker sind
 * die bekannten Bestellnummern (als Text oder im Link, sichtbar). Eine Reihe sind die Kinder eines
 * Elements, die eine Nummer zeigen, jede genau eine und alle verschieden; es gilt die längste.
 * Gibt es zwei längste Reihen oder keine, ist das Ergebnis leer. Eine einzelne Karte ergibt so
 * keinen Treffer: Jeder ihrer Vorfahren ist eine gleich lange Reihe. Läuft im Browser, daher ohne
 * Verweise nach außen.
 */
function findLastCard({ orderNumbers }: { orderNumbers: string[] }): Element | null {
  const visible = (element: Element) =>
    element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  // Steckt eine Nummer in einer anderen (PO-1 in PO-10), zählt die längste
  const numberIn = (text: string) =>
    orderNumbers.filter((n) => text.includes(n)).sort((x, y) => y.length - x.length)[0];
  const shown = new Map<Element, string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const number = numberIn(walker.currentNode.nodeValue ?? "");
    const parent = walker.currentNode.parentElement;
    if (number && parent && visible(parent)) shown.set(parent, number);
  }
  for (const link of document.querySelectorAll("a[href]")) {
    const number = numberIn(link.getAttribute("href") ?? "");
    if (number && visible(link)) shown.set(link, number);
  }
  const containers = new Set<Element>();
  const addWithAncestors = (element: Element | null) => {
    if (!element) return;
    containers.add(element);
    addWithAncestors(element.parentElement);
  };
  for (const element of shown.keys()) addWithAncestors(element.parentElement);
  const rows: Element[][] = [];
  for (const container of containers) {
    const cards: Element[] = [];
    const numbers: string[][] = [];
    for (const child of container.children) {
      const inside = [...shown].filter(([element]) => child.contains(element)).map(([, n]) => n);
      if (inside.length === 0) continue;
      cards.push(child);
      numbers.push([...new Set(inside)]);
    }
    const distinct = new Set(numbers.flat());
    if (numbers.every((n) => n.length === 1) && distinct.size === cards.length) rows.push(cards);
  }
  const most = Math.max(0, ...rows.map((cards) => cards.length));
  const best = rows.filter((cards) => cards.length === most);
  return best.length === 1 ? (best[0]?.at(-1) ?? null) : null;
}

/**
 * Findet den Knopf „Mehr“ nach der letzten Karte. Die Seite hat weitere „Mehr“ (Kopf- und
 * Mobilmenü, Menü je Bestellung, Empfehlungen, Fußzeile, Formulare), die nie geklickt werden
 * dürfen. Es gilt nur ein Element mit genau dem Text „Mehr“ (das innerste), das im Behälter der
 * Karten steht: als Kind nach der letzten Karte oder in einem solchen Kind (dem Wrapper). Der
 * Wrapper darf nicht die Gestalt der Karten haben (eine Karte zu einer unbekannten Bestellung), und
 * weder er noch etwas in ihm darf ein Link, `role=link`, Formular, `label` oder Absendeknopf sein
 * oder zu einem Formular gehören. Zwischen der letzten Karte und dem Treffer darf kein sichtbarer
 * Text und kein sichtbares Bild stehen (was in einem zulässigen Knopf steht, sperrt nicht). Auf
 * dem Knopf des Treffers (`button`, `role=button`) steht sichtbar nur „Mehr“, Bilder sind erlaubt.
 * Der Treffer ist sichtbar (auch kein Vorfahr durchsichtig oder versteckt) und nimmt Mausereignisse an. Gibt es nicht genau einen, ist das Ergebnis leer und es
 * gibt keinen Klick. Läuft im Browser, daher ohne Verweise nach außen.
 */
function findMoreAfter(lastCard: Element): Element | null {
  const container = lastCard.parentElement;
  if (!container) return null;
  const visible = (element: Element) =>
    element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const shape = (element: Element) => `${element.localName}.${element.getAttribute("class") ?? ""}`;
  const follows = (node: Node) =>
    Boolean(lastCard.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) &&
    !lastCard.contains(node);
  const unsafe = "a[href], [role=link], form, label, [type=submit]";
  const wired = (holder: Element) =>
    [holder, ...holder.querySelectorAll("button, input, select, textarea")].some(
      (control) => (control as HTMLButtonElement).form,
    );
  const harmless = (holder: Element) =>
    shape(holder) !== shape(lastCard) &&
    !holder.matches(unsafe) &&
    !holder.querySelector(unsafe) &&
    !wired(holder);
  const withText = [...container.querySelectorAll("*")].filter(
    (el) => (el.textContent ?? "").trim() === "Mehr",
  );
  // Nur das innerste Element mit dem Text zählt (nicht der Behälter darum)
  const candidates = withText.filter((el) => !withText.some((o) => o !== el && el.contains(o)));
  // Was zwischen der letzten Karte und einem Treffer stehen kann: sichtbarer Text und Bilder
  const blocks: Node[] = [];
  const texts = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode;
    const text = (node.nodeValue ?? "").trim();
    const parent = node.parentElement;
    if (text !== "" && parent && visible(parent) && follows(node)) blocks.push(node);
  }
  for (const image of container.querySelectorAll("img, svg, [role=img]"))
    if (visible(image) && follows(image)) blocks.push(image);
  const ownButton = (el: Element) => el.closest("button, [role=button]") ?? el;
  // Der sichtbare Text eines Elements, Leerraum zusammengefasst
  const shownText = (element: Element) => {
    const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const parts: (string | null)[] = [];
    while (nodes.nextNode()) {
      const { parentElement, nodeValue } = nodes.currentNode;
      if (parentElement && visible(parentElement)) parts.push(nodeValue);
    }
    return parts.join("").replace(/\s+/g, " ").trim();
  };
  const eligible = candidates.filter((el) => {
    const holder = [...container.children].find((child) => child.contains(el));
    if (!holder || !follows(holder) || !harmless(holder)) return false;
    // Auf dem Knopf darf sichtbar nichts als „Mehr“ stehen, auch nicht dahinter
    if (shownText(ownButton(el)) !== "Mehr") return false;
    return visible(el) && getComputedStyle(el).pointerEvents !== "none";
  });
  // Was in einem zulässigen Knopf steht (Bilder und sein „Mehr“), sperrt nicht: im eigenen der
  // Pfeil, in einem weiteren auch nicht, sonst gälte von zwei gleichen Knöpfen der erste
  const buttons = eligible.map(ownButton);
  const matches = eligible.filter(
    (el) =>
      !blocks.some(
        (block) =>
          !buttons.some((button) => button.contains(block)) &&
          el.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_PRECEDING,
      ),
  );
  return matches.length === 1 ? matches[0]! : null;
}

const MORE_FAILS =
  "Temu meldet ältere Bestellungen, aber der Knopf „Mehr“ zum Nachladen fehlt oder lässt sich nicht klicken";

/**
 * Wartet bis `deadline` auf den Knopf: Temu zeigt ihn erst nach der Antwort und ersetzt ihn beim Laden durch einen
 * Spinner. Kommt keiner, ist das Ergebnis null.
 */
async function waitForMore(
  page: Page,
  orders: Map<string, Order>,
  deadline: number,
): Promise<ElementHandle | null> {
  for (;;) {
    const card = await page.evaluateHandle(findLastCard, { orderNumbers: [...orders.keys()] });
    const lastCard = card.asElement();
    const found = lastCard ? await page.evaluateHandle(findMoreAfter, lastCard) : null;
    const button = found?.asElement() ?? null;
    if (!button) await found?.dispose();
    await card.dispose();
    if (button || Date.now() >= deadline) return button;
    await page.waitForTimeout(500);
  }
}

/**
 * Klickt auf „Mehr“, bis die älteste Bestellung vor `since` liegt oder Temu keine weiteren meldet. Kommen gemeldete
 * nicht an (Knopf fehlt oder nicht klickbar, nichts Neues nach dem Klick, `maxRounds` erreicht), ist das ein
 * Fehler. Je Runde warten Knopf und Antwort zusammen `waitMs`; der Klick bekommt mindestens 500 ms.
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
    const button = await waitForMore(page, orders, deadline);
    if (!button) throw incomplete(MORE_FAILS);
    try {
      // Mindestens eine halbe Sekunde zum Klicken, auch wenn der Knopf erst kurz vor dem Ende der Runde kam
      await button.click({ timeout: Math.max(deadline - Date.now(), 500) });
    } catch {
      throw incomplete(MORE_FAILS);
    } finally {
      await button.dispose();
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
 * Prüfung). Leitet Temu dabei sichtbar auf `login.html` um, ist eine neue Anmeldung nötig.
 */
export async function loadOrders(
  page: Page,
  since: string,
  {
    maxRounds = MAX_ROUNDS,
    waitMs = ROUND_WAIT_MS,
    firstWaitMs = FIRST_WAIT_MS,
  }: { maxRounds?: number; waitMs?: number; firstWaitMs?: number } = {},
): Promise<Order[]> {
  const orders = new Map<string, Order>();
  let hasMore = false;
  // Ob Bestelllisten kamen, die das Rezept versteht (true), oder mit Einträgen, die es nicht versteht (false)
  const recognized = new Set<boolean>();
  const collect = async (r: Response) => {
    try {
      if (!isOrderListUrl(r.url())) return;
      const list = await readOrderList(r);
      if (!list) return;
      recognized.add(list !== "unrecognized");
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
    for (let i = 0; i < firstWaitMs / 500 && orders.size === 0; i++) await page.waitForTimeout(500);
    if (orders.size === 0 && new URL(page.url()).pathname === "/login.html") {
      throw new LoginRequiredError("Temu leitet auf die Anmeldung um: bitte erneut anmelden");
    }
    if (orders.size === 0) {
      throw new Error(
        recognized.has(false) && !recognized.has(true)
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
  version: "1.0.4",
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
