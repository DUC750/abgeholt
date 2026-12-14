/**
 * Xentra: die Rechnungen, die Xentra an das eigene Konto stellt, aus Abrechnung (`/billing`), Reiter „Rechnungen“.
 * Beim Öffnen des Reiters lädt die Seite die Liste über `api.myxentra.com/functions/v1/chargebee-invoices`
 * (Rechnungen zum Abo und zu Versicherungen, Gutschriften); das Rezept liest diese Antwort mit. Das PDF gibt es wie
 * beim Knopf „PDF herunterladen“ über `chargebee-invoice-download`, das eine befristete Adresse bei Chargebee nennt.
 *
 * Nur lesen: Außer dem Reiter „Rechnungen“ klickt das Rezept nichts an. Die Positionen einer Rechnung können Namen
 * von Gästen enthalten; das Rezept liest sie nicht aus (nicht in Titel, Protokoll oder Fehlermeldungen).
 */
import type { Page, Response } from "playwright";
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe, LoginRequiredError } from "../../../src/recipe/contract.ts";

const APP = "https://app.myxentra.com";
const BILLING = `${APP}/billing`;
const API = "https://api.myxentra.com/functions/v1";
/**
 * Reiter „Rechnungen“, unabhängig von der Sprache, die im Xentra-Konto eingestellt ist: Die Seite nutzt Radix-Tabs,
 * die die Kennung eines Reiters aus seinem Wert bilden (`…-trigger-<Wert>`), hier `invoices`
 */
const INVOICE_TAB = '[role="tab"][id$="-trigger-invoices"]';
/** Von hier liefert Chargebee die PDFs; eine andere Adresse ruft das Rezept nicht auf */
const PDF_HOST = "cb-prod-eu-c1-downloads.s3.eu-central-1.amazonaws.com";

/** Eintrag der Liste, nur die Felder, die das Rezept braucht */
interface XentraDocument {
  id: string;
  /** Zeitpunkt nach ISO 8601 */
  date: string;
  /** Betrag in Euro (nicht Cent), auch bei Gutschriften positiv */
  total?: number;
  currency?: string;
  /** Status aus Chargebee, etwa „paid“, „payment_due“, „voided“ */
  status?: string;
}

interface XentraList {
  success?: boolean;
  subscriptionInvoices?: XentraDocument[];
  insuranceInvoices?: XentraDocument[];
  creditNotes?: XentraDocument[];
}

type DocumentKind = "invoice" | "insurance" | "creditNote";

/** Was `chargebee-invoice-download` bekommt */
type DownloadBody = { invoiceId: string } | { creditNoteId: string };

const TITLES: Record<DocumentKind, string> = {
  invoice: "Xentra invoice",
  insurance: "Xentra insurance",
  creditNote: "Xentra credit note",
};

/** Storniert oder noch nicht festgeschrieben: kein Beleg */
const NO_DOCUMENT = new Set(["voided", "pending"]);

/**
 * Anmeldedaten, mit denen die Seite die Liste geholt hat, je Tab: Der Download braucht dieselben. Sie bleiben im
 * Speicher und gehören nicht in `InvoiceRef.data`.
 */
const apiHeaders = new WeakMap<Page, Record<string, string>>();

/**
 * Rechnungsdatum als Tag in deutscher Zeit, unabhängig vom Rechner: Xentra rechnet aus Berlin ab (Impressum), das
 * Datum auf dem PDF ist ein deutscher Tag. Unlesbar: leer (die App meldet das Datum dann als ungültig).
 */
function isoDay(timestamp: string): string {
  const time = new Date(timestamp);
  if (Number.isNaN(time.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(time);
}

/** Eintrag der Liste → Rechnung für Abgeholt; storniert oder vorläufig null */
function toInvoiceRef(document: XentraDocument, kind: DocumentKind): InvoiceRef | null {
  const number = String(document.id ?? "");
  if (NO_DOCUMENT.has(document.status ?? "")) return null;
  const isCredit = kind === "creditNote";
  const cents = typeof document.total === "number" ? Math.round(document.total * 100) : undefined;
  const currency = (document.currency || "EUR").toUpperCase();
  return {
    // Gutschriften zählt Chargebee eigens: Vorsatz, damit sich die Kennungen nicht treffen
    id: isCredit ? `credit-note-${number}` : number,
    date: isoDay(document.date),
    total: cents !== undefined && isCredit ? -cents : cents,
    currency: currency === "EUR" ? undefined : currency,
    title: `${TITLES[kind]} ${number}`,
    data: (isCredit ? { creditNoteId: number } : { invoiceId: number }) satisfies DownloadBody,
  };
}

/**
 * Öffnet die Abrechnung. false: Xentra leitet auf die Anmeldung um (das tut die Seite erst nach dem Laden, deshalb
 * auf das eine oder das andere warten). Weder noch ist ein Fehler.
 */
export async function openBilling(page: Page, waitMs = 30_000): Promise<boolean> {
  await page.goto(BILLING);
  const onLogin = () => new URL(page.url()).pathname.startsWith("/auth");
  await Promise.race([
    page.locator(INVOICE_TAB).waitFor({ timeout: waitMs }),
    page.waitForURL((url) => url.pathname.startsWith("/auth"), { timeout: waitMs }),
  ]).catch(() => {});
  if (onLogin()) return false;
  if (await page.locator(INVOICE_TAB).isVisible()) return true;
  throw new Error(
    "Billing page shows no invoices tab (sub-account without access, or the page has changed)",
  );
}

/** Öffnet den Reiter „Rechnungen“ und liest die Liste mit, die die Seite dafür lädt */
async function readList(page: Page, waitMs = 30_000): Promise<XentraList> {
  const isList = (r: Response) =>
    r.url() === `${API}/chargebee-invoices` && r.request().method() === "POST";
  // Vor dem Öffnen warten, falls die Seite die Liste einmal schon beim Laden holt
  const waiting = page.waitForResponse(isList, { timeout: waitMs * 2 }).catch(() => null);
  if (!(await openBilling(page, waitMs))) {
    throw new LoginRequiredError("Session expired: please log in again");
  }
  await page.locator(INVOICE_TAB).click();
  const response = await waiting;
  if (!response) throw new Error("Xentra did not load the invoice list");
  const list = (await response.json().catch(() => null)) as XentraList | null;
  if (!response.ok() || !list?.success || !Array.isArray(list.subscriptionInvoices)) {
    throw new Error(`Xentra did not return the invoice list (HTTP ${response.status()})`);
  }
  // Chargebee vergibt jedem Beleg eine Nummer: Fehlt sie, hat sich die Liste geändert, und ohne Fehler endete der
  // Abruf still ohne Rechnungen
  const documents = [
    list.subscriptionInvoices,
    list.insuranceInvoices ?? [],
    list.creditNotes ?? [],
  ].flat();
  if (documents.some((d) => !d?.id)) {
    throw new Error("Xentra listed an entry without a number (has the list changed?)");
  }
  const { authorization, apikey } = await response.request().allHeaders();
  if (!authorization || !apikey) throw new Error("Credentials for the PDF request not found");
  apiHeaders.set(page, { authorization, apikey });
  return list;
}

/** Ersetzt die Meldung eines Fehlers: Die von Playwright kann Adresse und Anmeldedaten nennen */
function quiet<T>(promise: Promise<T>, message: string): Promise<T> {
  return promise.catch(() => {
    throw new Error(message);
  });
}

export default defineBrowserRecipe({
  id: "xentra",
  name: "Xentra",
  version: "1.0.1",
  loginUrl: `${APP}/auth/login`,
  hosts: ["app.myxentra.com", "api.myxentra.com", PDF_HOST],

  async isLoggedIn({ page }) {
    return openBilling(page);
  },

  async listInvoices({ page, step, log }, { since }) {
    const list = await step("Read invoice list", () => readList(page));
    const entries: [DocumentKind, XentraDocument[]][] = [
      ["invoice", list.subscriptionInvoices ?? []],
      ["insurance", list.insuranceInvoices ?? []],
      ["creditNote", list.creditNotes ?? []],
    ];
    const all = entries.flatMap(([kind, documents]) => documents.map((d) => toInvoiceRef(d, kind)));
    const invoices = all.filter((i) => i !== null).filter((i) => !i.date || i.date >= since);
    const skipped = all.filter((i) => i === null).length;
    const [billed, insurance, credits] = entries.map(([, documents]) => documents.length);
    log(
      `In Xentra: ${billed} invoices, ${insurance} for insurance, ${credits} credit notes; ${skipped} of them skipped (voided or pending)`,
    );
    return invoices;
  },

  async download({ page, context, step, fetchFile }, invoice) {
    return step("Download PDF", async () => {
      const headers = apiHeaders.get(page);
      if (!headers) throw new Error("Credentials for the PDF request are missing");
      const response = await quiet(
        context.request.post(`${API}/chargebee-invoice-download`, {
          headers,
          data: invoice.data as DownloadBody,
        }),
        "Xentra cannot be reached for the PDF",
      );
      // 401: Xentra lehnt die Sitzung ab; 403 heißt kein Zugriff, das ändert eine neue Anmeldung nicht
      if (response.status() === 401) {
        throw new LoginRequiredError("Session expired: please log in again (HTTP 401)");
      }
      if (response.status() === 403) throw new Error("Xentra denies access to the PDF (HTTP 403)");
      const answer = (await response.json().catch(() => null)) as { downloadUrl?: string } | null;
      const url = answer?.downloadUrl;
      if (!response.ok() || !url) {
        throw new Error(`Xentra returned no address for the PDF (HTTP ${response.status()})`);
      }
      if (!url.startsWith(`https://${PDF_HOST}/`)) {
        throw new Error("Xentra returned an unexpected address for the PDF");
      }
      const file = await quiet(fetchFile(url), "The PDF could not be loaded");
      if (file.status !== 200) throw new Error(`The PDF could not be loaded (HTTP ${file.status})`);
      return { bytes: file.bytes, filename: `xentra-${invoice.id}.pdf` };
    });
  },
});
