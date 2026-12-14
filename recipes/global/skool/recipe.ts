/**
 * Skool: Rechnungen für bezahlte Mitgliedschaften in Communities, aus Einstellungen › Zahlungsverlauf
 * (`/settings?t=payment-history`). Die Seite lädt die Liste über `api2.skool.com/self/invoices` (je 20, weitere
 * hinter dem Knopf unter der Liste); das Rezept liest diese Antworten mit. Direkt lässt sich der Endpunkt nicht
 * abrufen (AWS WAF). Jede Rechnung liegt unter `/<Community>/--/inv/<Stripe-Rechnungs-ID>` als Webseite ohne
 * PDF-Knopf; das Rezept druckt sie als PDF. Mehrere Communities sind möglich.
 *
 * Nur lesen: Außer dem Knopf „Mehr laden“, der die Liste nachlädt, klickt das Rezept nichts an.
 */
import type { Page } from "playwright";
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe, LoginRequiredError } from "../../../src/recipe/contract.ts";

const ORIGIN = "https://www.skool.com";
const HISTORY = `${ORIGIN}/settings?t=payment-history`;
const INVOICE_LINKS = "a[href*='/--/inv/']";

/** Eine Rechnung aus `/self/invoices`, nur die Felder, die das Rezept braucht */
export interface SkoolInvoice {
  invoice_id: string;
  invoice_number?: string;
  /** `name` ist der Pfad der Community, `metadata.display_name` ihr Anzeigename */
  group?: { name?: string; metadata?: { display_name?: string } };
  /** Sekunden seit 1970 */
  invoice_created_at: number;
  /** Gezahlter Betrag in Cent */
  amount: number;
  /** Kleingeschrieben, z. B. „usd“ */
  currency?: string;
  refunded?: boolean;
}

interface InvoicePage {
  invoices?: SkoolInvoice[];
  has_more?: boolean;
}

interface SkoolInvoiceData {
  path: string;
  number: string;
}

/** Sekunden seit 1970 als JJJJ-MM-TT in der Zeitzone des Browsers (für global: die des Rechners) */
export function isoDay(seconds: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(seconds * 1000));
}

/** Eintrag aus `/self/invoices` → Rechnung für Abgeholt; ohne Kennung oder Community null */
export function toInvoiceRef(invoice: SkoolInvoice, timeZone?: string): InvoiceRef | null {
  const group = invoice.group?.name;
  if (!/^in_[A-Za-z0-9]+$/.test(invoice.invoice_id) || !group) return null;
  const community = invoice.group?.metadata?.display_name || group;
  return {
    id: invoice.invoice_id,
    date: isoDay(invoice.invoice_created_at, timeZone),
    total: invoice.amount,
    currency: (invoice.currency || "usd").toUpperCase(),
    title: `Skool ${community}${invoice.refunded ? " (refunded)" : ""}`,
    data: {
      path: `/${encodeURIComponent(group)}/--/inv/${invoice.invoice_id}?cus=true`,
      number: invoice.invoice_number || invoice.invoice_id,
    } satisfies SkoolInvoiceData,
  };
}

/** Wartet, bis `ready()` gilt; nach `ms` false */
async function waitUntil(page: Page, ready: () => boolean, ms: number): Promise<boolean> {
  for (let waited = 0; waited < ms && !ready(); waited += 250) await page.waitForTimeout(250);
  return ready();
}

/** Höchstzahl der Klicks auf „Mehr laden“ (je 20 Rechnungen) */
const MAX_LOAD_MORE = 50;

/** So lange wartet das Rezept nach einer Antwort, bis der Knopf „Mehr laden“ erscheint */
const LOAD_MORE_WAIT_MS = 15_000;

/** Beschriftungen von „Mehr laden“, falls die Übersetzungstabelle der Seite fehlt */
const LOAD_MORE_LABELS = ["Load more", "Load More", "Mehr laden"];

/** Attribut, mit dem das Rezept den gefundenen Knopf „Mehr laden“ für den Klick markiert (nur im Browser) */
const LOAD_MORE_MARK = "data-abgeholt-load-more";

/**
 * Sucht den Knopf „Mehr laden“ und markiert ihn mit `mark` (Attribut `LOAD_MORE_MARK`); true, wenn genau einer
 * markiert ist. Alte Markierungen entfernt es vorher. Er muss im
 * Container der Rechnungsliste liegen (dem kleinsten Element, das alle Rechnungslinks enthält; bei Skool stehen
 * Zeilen und Knopf dort nebeneinander), sichtbar sein, kein `submit` sein und genau „Mehr laden“ heißen: in der
 * Sprache des Kontos aus der Übersetzungstabelle, die Skool in `__NEXT_DATA__` mitliefert (Schlüssel „Load
 * more“), oder aus `LOAD_MORE_LABELS`. Nicht genau ein solcher Knopf: false, nichts markiert, kein Klick.
 * Läuft im Browser: Name des Attributs und die Beschriftungen kommen als Argument.
 */
function markLoadMore({
  attribute,
  mark,
  fallbackLabels,
}: {
  attribute: string;
  mark: string;
  fallbackLabels: string[];
}): boolean {
  for (const old of document.querySelectorAll(`[${attribute}]`)) old.removeAttribute(attribute);
  const links = [...document.querySelectorAll("a[href*='/--/inv/']")];
  let container = links[0]?.parentElement ?? null;
  while (container && !links.every((link) => container?.contains(link))) {
    container = container.parentElement;
  }
  if (!container || container === document.body || container === document.documentElement)
    return false;
  let translation: Record<string, string> = {};
  try {
    const data = JSON.parse(document.getElementById("__NEXT_DATA__")?.textContent ?? "{}");
    translation = data?.props?.pageProps?.translation ?? {};
  } catch {
    // ohne Tabelle nur die festen Beschriftungen
  }
  const labels = new Set(
    [...fallbackLabels, translation["Load more"], translation["Load More"]]
      .filter((label): label is string => typeof label === "string" && label.trim() !== "")
      .map((label) => label.trim().toLowerCase()),
  );
  const buttons = [...document.querySelectorAll("button, [role='button']")];
  const matches = buttons.filter(
    (button) =>
      container.contains(button) &&
      (button as HTMLElement).offsetParent !== null &&
      button.getAttribute("type") !== "submit" &&
      labels.has((button.textContent ?? "").trim().toLowerCase()),
  );
  if (matches.length !== 1) return false;
  matches[0]!.setAttribute(attribute, mark);
  return true;
}

/**
 * Öffnet den Zahlungsverlauf und sammelt die Antworten von `/self/invoices`. Weitere Rechnungen lädt nur der Knopf
 * „Mehr laden“ (er lädt die Liste nach und ändert nichts am Konto); sonst klickt das Rezept nichts an. Regulär
 * endet die Schleife, wenn Skool keine weiteren meldet oder die älteste vor `since` liegt (nach einem
 * erfolgreichen Abruf gibt die App das Datum des letzten Abrufs minus 31 Tage vor, meist reicht dann die erste
 * Seite). Meldet Skool weitere, die das Rezept nicht lesen kann (Knopf fehlt, nichts Neues kommt,
 * `MAX_LOAD_MORE` Klicks erreicht), ist der Abruf unvollständig: ein Fehler, kein Erfolg.
 */
export async function loadInvoices(
  page: Page,
  since: string,
  { waitMs = LOAD_MORE_WAIT_MS }: { waitMs?: number } = {},
): Promise<SkoolInvoice[]> {
  const invoices: SkoolInvoice[] = [];
  let responses = 0;
  let hasMore = false;
  page.on("response", async (response) => {
    const url = new URL(response.url());
    if (url.host !== "api2.skool.com" || url.pathname !== "/self/invoices") return;
    // Eine Antwort, deren Inhalt nicht mehr lesbar ist (etwa vom Laden in isLoggedIn, wenn die Seite schon neu
    // lädt), zählt nicht; sonst sähe eine leere Liste wie „keine Rechnungen“ aus
    const body = (await response.json().catch(() => null)) as InvoicePage | null;
    if (!Array.isArray(body?.invoices)) return;
    invoices.push(...body.invoices);
    hasMore = Boolean(body.has_more);
    responses++;
  });
  await page.goto(HISTORY);
  if (!(await waitUntil(page, () => responses > 0, 30_000))) {
    throw new Error("Payment history did not load");
  }
  const incomplete = (reason: string) =>
    new Error(`Payment history incomplete: Skool reports older invoices, but ${reason}`);
  const uniqueCount = () => new Set(invoices.map((i) => i.invoice_id)).size;
  for (let clicks = 0; hasMore; clicks++) {
    const oldest = invoices.at(-1);
    if (oldest && isoDay(oldest.invoice_created_at) < since) break;
    if (clicks >= MAX_LOAD_MORE) {
      throw incomplete(`the recipe stops after ${MAX_LOAD_MORE} clicks on "Load more"`);
    }
    // Die Antwort ist schon da (beim Öffnen oder nach dem letzten Klick abgewartet); die Liste baut sich danach
    // erst auf: bis zu `waitMs` auf den Knopf warten. Gesucht und markiert wird im selben Schritt; geklickt wird
    // genau der markierte Knopf über Playwright: ein echter Klick, mit Prüfung auf sichtbar und nicht verdeckt.
    // Eine Stelle (`nth`) zu übergeben wäre unsicher: Playwright zählt Knöpfe im Shadow DOM mit, und die Seite
    // kann sich zwischen Suchen und Klicken ändern.
    const mark = `${clicks}-${Date.now()}`;
    const marked = page.locator(`[${LOAD_MORE_MARK}="${mark}"]`);
    let found = false;
    for (let waited = 0; waited <= waitMs && !found; waited += 500) {
      found = await page.evaluate(markLoadMore, {
        attribute: LOAD_MORE_MARK,
        mark,
        fallbackLabels: LOAD_MORE_LABELS,
      });
      if (!found) await page.waitForTimeout(500);
    }
    if (!found || (await marked.count()) !== 1) {
      throw incomplete('there is no unambiguous "Load more" button');
    }
    const before = { responses, unique: uniqueCount() };
    await marked.click();
    if (!(await waitUntil(page, () => responses > before.responses, 30_000))) {
      throw incomplete("they did not load");
    }
    if (uniqueCount() === before.unique) throw incomplete('"Load more" brought no new ones');
  }
  // Gegenprobe: Jede Rechnung, die die Seite verlinkt, muss auch gelesen sein
  const ids = new Set(invoices.map((i) => i.invoice_id));
  const linked = await page
    .locator(INVOICE_LINKS)
    .evaluateAll((links) =>
      links.map((a) => a.getAttribute("href")?.match(/\/inv\/(in_\w+)/)?.[1]),
    );
  const missing = linked.filter((id) => id && !ids.has(id)).length;
  if (missing > 0) throw new Error(`Payment history: ${missing} linked invoices were not read`);
  return invoices;
}

/**
 * Druckt hell, auch wenn das Konto auf dunkles Design steht (Skool hält das in den Kontoeinstellungen, nicht im
 * Browser; `prefers-color-scheme` ändert nichts). Gilt nur für diese Seite, an Skool ändert sich nichts.
 */
const LIGHT_PRINT = `@media print {
  html, body, body * { background-color: #fff !important; color: #000 !important; border-color: #ccc !important; }
}`;

export default defineBrowserRecipe({
  id: "skool",
  name: "Skool",
  version: "1.0.1",
  loginUrl: `${ORIGIN}/login`,
  hosts: ["www.skool.com", "api2.skool.com"],

  async isLoggedIn({ page }) {
    await page.goto(HISTORY);
    await page.waitForLoadState("load");
    // Ohne Sitzung leitet Skool auf /login?redirect=… um
    return new URL(page.url()).pathname === "/settings";
  },

  async listInvoices({ page, step, log }, { since }) {
    const raw = await step("Read payment history", () => loadInvoices(page, since));
    const invoices: InvoiceRef[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
      const invoice = toInvoiceRef(entry);
      if (!invoice || seen.has(invoice.id)) continue;
      seen.add(invoice.id);
      if (invoice.date >= since) invoices.push(invoice);
    }
    const communities = new Set(raw.map((i) => i.group?.name).filter(Boolean)).size;
    log(`${invoices.length} invoices from ${communities} communities`);
    return invoices;
  },

  async download({ page, step }, invoice) {
    const data = invoice.data as SkoolInvoiceData;
    await step("Open invoice", async () => {
      await page.goto(`${ORIGIN}${data.path}`);
      // Mitten im Abruf zur Anmeldung umgeleitet (/login?redirect=…): „Anmeldung nötig“. Nur genau /login, denn der
      // Pfad einer Rechnung beginnt mit dem Namen der Community, und der kann mit „login“ anfangen
      if (/^\/login\/?$/.test(new URL(page.url()).pathname)) {
        throw new LoginRequiredError("Session expired: please log in again");
      }
      await page.getByText(data.number).first().waitFor({ timeout: 30_000 });
    });
    return step("Print invoice as PDF", async () => {
      await page.addStyleTag({ content: LIGHT_PRINT });
      await page.emulateMedia({ media: "print" });
      // page.pdf() geht nur headless; Abgeholt ruft headless ab
      const pdf = await page.pdf({ format: "A4", printBackground: true });
      await page.emulateMedia({ media: null });
      return { bytes: new Uint8Array(pdf), filename: `skool-${data.number}.pdf` };
    });
  },
});
