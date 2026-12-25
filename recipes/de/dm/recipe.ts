/**
 * dm (dm-drogerie markt): Kassenbons aus „Meine Einkäufe“ im dm-Konto, nur Einkäufe im Markt.
 *
 * Die Seite lädt die Liste als JSON (`/v1/purchasehistory`, 20 je Seite, „Mehr laden“ holt ältere) und den Bon als PDF
 * (`/api/customer/ebons/<Kennung>/download`), beides mit dem Zugriffstoken der Seite. Das Rezept bedient die Seite und
 * liest die Antworten mit; das Token fasst es nicht an. dm liefert je Bon immer dieselbe Datei, auch über die App.
 */
import type { Page, Response } from "playwright";
import {
  defineBrowserRecipe,
  type InvoiceRef,
  LoginRequiredError,
} from "../../../src/recipe/contract.ts";

const SITE = "https://account.dm.de";
const PURCHASES = `${SITE}/purchases`;
const LOGIN_HOST = "signin.dm.de";
const HISTORY_HOST = "purchasehistory-prod.services.dmtech.com";
const EBON_HOST = "ebon-prod.services.dmtech.com";
/** Schutz vor einer Endlosschleife: 100 Seiten sind 2000 Einkäufe */
const MAX_PAGES = 100;

/** Ein Einkauf aus `purchasehistory` (nur die Felder, die das Rezept liest) */
export interface DmPurchase {
  id?: string | null;
  /** "MARKET" für Einkäufe im Markt */
  purchaseType?: string | null;
  /** etwa "2026-10-02T16:34:41" */
  dateTimePlaced?: string | null;
  currency?: string | null;
  /** Betrag in Euro, etwa 8.25 */
  totalAmount?: number | null;
}

export interface DmHistory {
  hasMoreElements?: boolean | null;
  /** true, wenn dm die Kassenbons gerade nicht liefern kann */
  ebonFailed?: boolean | null;
  purchaseHistoryItems?: DmPurchase[] | null;
}

function purchaseDate(purchase: DmPurchase): string {
  const date = /^\d{4}-\d{2}-\d{2}/.exec(purchase.dateTimePlaced ?? "")?.[0];
  if (!date) throw new Error("Einkauf ohne Datum");
  return date;
}

/** Bons ab `since`, je Kennung einmal; fehlt einem Bon Kennung oder Betrag, ist das ein Fehler statt einer Lücke. */
export function toInvoices(purchases: DmPurchase[], since: string): InvoiceRef[] {
  const invoices = new Map<string, InvoiceRef>();
  for (const purchase of purchases) {
    const date = purchaseDate(purchase);
    if (date < since) continue;
    if (!purchase.purchaseType) throw new Error(`Einkauf vom ${date}: keine Art`);
    if (purchase.purchaseType !== "MARKET") continue;
    const { id, totalAmount } = purchase;
    if (!id || !/^[\w-]+$/.test(id)) throw new Error(`Einkauf vom ${date}: keine Kennung`);
    if (typeof totalAmount !== "number" || !Number.isFinite(totalAmount))
      throw new Error(`Einkauf vom ${date}: kein Betrag`);
    invoices.set(id, {
      id,
      date,
      total: Math.round(totalAmount * 100),
      ...(purchase.currency && purchase.currency !== "EUR" ? { currency: purchase.currency } : {}),
      title: `dm Kassenbon ${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`,
    });
  }
  return [...invoices.values()];
}

/** Antwort des Dienstes, nicht die Vorabfrage (OPTIONS) des Browsers */
function isAnswer(response: Response, host: string, path: RegExp): boolean {
  if (response.request().method() !== "GET") return false;
  const url = new URL(response.url());
  return url.hostname === host && path.test(url.pathname);
}

const isHistory = (response: Response) =>
  isAnswer(response, HISTORY_HOST, /^\/v1\/purchasehistory$/);

const loginShown = (page: Page) =>
  page.waitForURL((url) => url.hostname === LOGIN_HOST, { timeout: 30_000, waitUntil: "commit" });

/** Öffnet „Meine Einkäufe“; null, wenn die Seite auf die Anmeldung umleitet */
async function openHistory(page: Page): Promise<Response | null> {
  const history = page.waitForResponse(isHistory, { timeout: 30_000 });
  const login = loginShown(page).then(() => null);
  // Der Verlierer des Wettlaufs läuft in sein Zeitlimit; das darf den Abruf nicht stören
  history.catch(() => {});
  login.catch(() => {});
  await page.goto(PURCHASES, { waitUntil: "commit" }).catch(() => {});
  return Promise.any([history, login]).catch(() => {
    throw new Error("dm: weder Einkäufe noch Anmeldung erschienen");
  });
}

async function readHistory(response: Response): Promise<DmHistory> {
  if (response.status() === 401) throw new LoginRequiredError("Nicht bei dm angemeldet");
  if (response.status() !== 200) throw new Error(`Einkäufe: HTTP ${response.status()}`);
  const history = (await response.json()) as DmHistory;
  if (history.ebonFailed) throw new Error("dm kann die Kassenbons gerade nicht liefern");
  if (!Array.isArray(history.purchaseHistoryItems)) throw new Error("Einkäufe: keine Liste");
  if (typeof history.hasMoreElements !== "boolean")
    throw new Error("Einkäufe: keine Angabe zu weiteren Seiten");
  return history;
}

/** Einkäufe dieser und aller älteren Seiten, bis ein Einkauf vor `since` liegt */
async function readPages(
  page: Page,
  history: DmHistory,
  since: string,
  pages = 1,
): Promise<DmPurchase[]> {
  const purchases = history.purchaseHistoryItems ?? [];
  if (!history.hasMoreElements) return purchases;
  const oldest = purchases.map(purchaseDate).sort()[0];
  if (!oldest) throw new Error("Einkäufe: leere Seite, obwohl es ältere gibt");
  if (oldest < since) return purchases;
  if (pages >= MAX_PAGES) throw new Error(`Mehr als ${MAX_PAGES} Seiten`);
  const [response] = await Promise.all([
    page.waitForResponse(isHistory, { timeout: 30_000 }),
    page.getByRole("button", { name: "Mehr laden" }).click(),
  ]);
  const older = await readPages(page, await readHistory(response), since, pages + 1);
  return [...purchases, ...older];
}

export default defineBrowserRecipe({
  id: "dm-de",
  name: "dm",
  version: "1.0.0",
  loginUrl: PURCHASES,
  hosts: ["account.dm.de", LOGIN_HOST, HISTORY_HOST, EBON_HOST],

  async isLoggedIn({ page }) {
    const response = await openHistory(page);
    if (!response || response.status() === 401) return false;
    // Ein Ausfall ist ein Fehler, keine Abmeldung
    if (response.status() !== 200) throw new Error(`Einkäufe: HTTP ${response.status()}`);
    return true;
  },

  async listInvoices({ page, step, log }, { since }) {
    const history = await step("Einkäufe öffnen", async () => {
      const response = await openHistory(page);
      if (!response) throw new LoginRequiredError("Nicht bei dm angemeldet");
      return readHistory(response);
    });
    const purchases = await step("Ältere Einkäufe laden", () => readPages(page, history, since));
    return step("Einkäufe prüfen", () => {
      const other = purchases.filter(
        (purchase) => purchaseDate(purchase) >= since && purchase.purchaseType !== "MARKET",
      ).length;
      if (other > 0) log(`Einkäufe außerhalb des Markts übersprungen: ${other}`);
      return toInvoices(purchases, since);
    });
  },

  async download({ page, step }, invoice) {
    const button = page.getByRole("button", { name: "Kassenbon anzeigen" });
    await step("Einkauf öffnen", async () => {
      // Nur bis zum Seitenwechsel warten: danach ist der vorige Kassenbon weg, und eine Umleitung stört nicht
      await page.goto(`${SITE}/ebons/${invoice.id}`, { waitUntil: "commit" });
      const ready = button.waitFor({ timeout: 30_000 }).then(() => true);
      const login = loginShown(page).then(() => false);
      const loggedIn = await Promise.any([ready, login]).catch(() => {
        throw new Error("dm: weder Kassenbon noch Anmeldung erschienen");
      });
      if (!loggedIn) throw new LoginRequiredError("Nicht bei dm angemeldet");
    });
    const pdf = new RegExp(`/ebons/${invoice.id}/download$`);
    const bytes = await step("Kassenbon laden", async () => {
      // Die Seite zeigt das PDF in einem neuen Tab; gebraucht wird nur die Antwort
      page.once("popup", (popup) => void popup.close().catch(() => {}));
      const [response] = await Promise.all([
        page.waitForResponse((r) => isAnswer(r, EBON_HOST, pdf), { timeout: 30_000 }),
        button.click(),
      ]);
      if (response.status() === 401) throw new LoginRequiredError("Nicht bei dm angemeldet");
      if (response.status() !== 200) throw new Error(`HTTP ${response.status()}`);
      return new Uint8Array(await response.body());
    });
    return { bytes, filename: `dm-${invoice.date}.pdf` };
  },
});
