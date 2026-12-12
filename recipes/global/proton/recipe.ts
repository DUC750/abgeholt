/**
 * Proton (VPN, Mail, Pass, Drive): Rechnungen aus dem Proton-Konto, Abonnement › Rechnungen. Die
 * Seite lädt die Liste aus /api/payments/v5/invoices; das PDF liefert /api/payments/v5/invoices/<ID>.
 * Die API verlangt die Kopfzeilen der Web-App (Sitzungs-UID, App-Version): Das Rezept liest sie aus
 * der Anfrage, die die Seite selbst stellt.
 */
import type { BrowserContext, Page } from "playwright";
import { defineBrowserRecipe, type InvoiceRef } from "../../../src/recipe/contract.ts";

const ACCOUNT = "https://account.proton.me";
const SUBSCRIPTION = `${ACCOUNT}/vpn/subscription#invoices`;
const PAGE_SIZE = 10;
const MAX_PAGES = 100;

interface ProtonInvoice {
  ID: string;
  State: number;
  Currency: string;
  AmountCharged?: number;
  CreateTime: number;
}

interface InvoiceList {
  Code: number;
  Total: number;
  Invoices: ProtonInvoice[];
}

/**
 * Kopfzeilen der Web-App je Tab, aus ihrer eigenen Anfrage an die Rechnungsliste gelesen: Der Download braucht
 * dieselben. Je Tab, weil zwei Konten gleichzeitig abrufen können; sie bleiben im Speicher, nicht in `data`.
 */
const apiHeaders = new WeakMap<Page, Record<string, string>>();

function pickHeaders(headers: Record<string, string>): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (name.startsWith("x-pm-")) picked[name] = value;
  }
  return picked;
}

/** Öffnet die Abonnement-Seite und merkt sich die Kopfzeilen, mit denen sie die Rechnungsliste lädt. */
async function captureHeaders(page: Page): Promise<Record<string, string>> {
  const request = page.waitForRequest(
    (req) => new URL(req.url()).pathname === "/api/payments/v5/invoices",
    { timeout: 30_000 },
  );
  await page.goto(SUBSCRIPTION);
  const headers = pickHeaders(await (await request).allHeaders());
  apiHeaders.set(page, headers);
  return headers;
}

/**
 * Eine Seite der eigenen Rechnungen (Owner 0 = Nutzer, nicht Organisation); `Page` zählt ab 0. Die Seite selbst lädt
 * 10 je Seite und daneben Gutschriften und Umrechnungen über denselben Pfad, deshalb eigene Abfragen statt ihrer
 * Antwort (ProtonMail/WebClients, packages/payments-ui/containers/invoices/useInvoices.ts).
 */
async function readPage(
  context: BrowserContext,
  headers: Record<string, string>,
  pageNo: number,
): Promise<InvoiceList> {
  const url =
    `${ACCOUNT}/api/payments/v5/invoices?Page=${pageNo}&PageSize=${PAGE_SIZE}` +
    "&Owner=0&Document=invoice";
  const res = await context.request.get(url, { headers });
  if (!res.ok()) throw new Error(`Invoice list: HTTP ${res.status()}`);
  const list = (await res.json()) as Partial<InvoiceList> | null;
  if (!Array.isArray(list?.Invoices) || typeof list.Total !== "number") {
    throw new Error("Invoice list without invoices (has the API changed?)");
  }
  return list as InvoiceList;
}

/** Alle Seiten ab 0, bis eine leer ist oder `Total` erreicht; höchstens `MAX_PAGES`. */
async function readAll(
  read: (pageNo: number) => Promise<InvoiceList>,
  pageNo = 0,
  done: ProtonInvoice[] = [],
): Promise<ProtonInvoice[]> {
  if (pageNo >= MAX_PAGES) return done;
  const next = await read(pageNo);
  const all = [...done, ...next.Invoices];
  if (next.Invoices.length === 0 || all.length >= next.Total) return all;
  return readAll(read, pageNo + 1, all);
}

/** Eintrag der Liste → Rechnung; ohne Kennung, Datum oder Betrag ein Fehler statt einer stillen Lücke. */
function toRef(invoice: ProtonInvoice): InvoiceRef {
  if (typeof invoice.ID !== "string" || invoice.ID === "") {
    throw new Error("Invoice without an ID (has the API changed?)");
  }
  if (typeof invoice.CreateTime !== "number") {
    throw new Error("Invoice without a date (has the API changed?)");
  }
  if (typeof invoice.AmountCharged !== "number") {
    throw new Error("Invoice without an amount (has the API changed?)");
  }
  const currency = invoice.Currency || "EUR";
  return {
    id: invoice.ID,
    date: new Date(invoice.CreateTime * 1000).toISOString().slice(0, 10),
    total: invoice.AmountCharged,
    currency: currency === "EUR" ? undefined : currency,
    title: "Proton subscription",
  };
}

export default defineBrowserRecipe({
  id: "proton",
  name: "Proton",
  version: "1.0.0",
  loginUrl: `${ACCOUNT}/vpn/login`,
  hosts: ["account.proton.me"],

  async isLoggedIn({ page }) {
    await page.goto(`${ACCOUNT}/vpn/subscription`);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    // Ohne Sitzung landet die App auf /login (oder /vpn/login, /switch)
    const path = new URL(page.url()).pathname;
    return path.includes("/subscription");
  },

  async listInvoices({ page, step, context }, { since }) {
    const headers = await step("Open invoices", () => captureHeaders(page));
    const all = await readAll((pageNo) =>
      step("Read invoices", () => readPage(context, headers, pageNo)),
    );
    // State 1 = bezahlt; offene oder stornierte Rechnungen auslassen
    return all
      .filter((invoice) => invoice.State === 1)
      .map(toRef)
      .filter((ref) => ref.date >= since);
  },

  async download({ page, step, context }, invoice) {
    const headers =
      apiHeaders.get(page) ?? (await step("Open invoices", () => captureHeaders(page)));
    const tried: string[] = [];
    for (const version of ["v5", "v4"]) {
      const res = await step("Download invoice", () =>
        context.request.get(`${ACCOUNT}/api/payments/${version}/invoices/${invoice.id}`, {
          headers,
        }),
      );
      const type = res.headers()["content-type"] ?? "";
      if (res.ok() && type.includes("pdf")) {
        const bytes = new Uint8Array(await res.body());
        return { bytes, filename: `proton-invoice-${invoice.id}.pdf` };
      }
      tried.push(`${version}: ${res.status()} ${type} ${(await res.text()).slice(0, 80)}`);
    }
    throw new Error(`Invoice PDF not available (${tried.join("; ")})`);
  },
});
