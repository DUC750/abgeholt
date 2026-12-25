/**
 * Amazon Seller Central: Rechnungen über Verkaufsgebühren aus Finanzen › Steuerdokumente ›
 * Rechnungen über Verkaufsgebühren als PDF, einschließlich der dort gelisteten Gutschriften.
 * Zu vielen Rechnungen führt die Seite zusätzlich eine CSV-Aufschlüsselung; sie kommt als eigene
 * Dokumentenart „breakdown“ mit eigener ID, damit sie nicht als Rechnung weitergegeben wird.
 * Die Liste zeigt keine Beträge, deshalb bleiben Betrag und Währung in Abgeholt leer; sie stehen
 * im PDF. Für die Steuerdokumente gibt es ohne SP-API-Zugang keine passende API.
 */
import type { BrowserContextForRecipe, InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe, LoginRequiredError } from "../../../src/recipe/contract.ts";

const BASE = "https://sellercentral.amazon.de";
const INVOICES = `${BASE}/tax/seller-fee-invoices`;
const VIEW_INVOICE = `${BASE}/tax/view-seller-fee-invoice-execute`;
const MAX_LOAD_MORE_PAGES = 50;
const BREAKDOWN_KIND = "breakdown";

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

type Page = BrowserContextForRecipe["page"];
type Step = BrowserContextForRecipe["step"];
type RequestContext = BrowserContextForRecipe["context"];

/** Was der Download-Aufruf des Portals braucht; bleibt in der App. */
export interface SellerFeeInvoiceData {
  fileType: string;
  invoiceNumber: string;
  endDate: string;
  payeeRegistrationNumber: string;
  filterName: string;
  rarId: string;
  shedDocumentName: string;
  documentVersionId: string;
}

export interface SellerFeeRow extends SellerFeeInvoiceData {
  kind: string;
  marketplace: string;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** „Mon Nov 30 23:00:00 UTC 2026“ → „2026-11-30“; die Zeitzone ist in den beobachteten Zeilen UTC. */
export function parsePortalDate(text: string): string {
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return text;
  const m = text.match(
    /^[A-Za-z]{3}\s+([A-Za-z]{3})\s+(\d{1,2})\s+\d{2}:\d{2}:\d{2}(?:\s+[A-Za-z]{2,5})?\s+(\d{4})$/,
  );
  const month = m ? MONTHS[m[1]!.toLowerCase()] : undefined;
  if (!m || !month) throw new Error(`Datum nicht lesbar: ${text}`);
  return `${m[3]}-${pad2(month)}-${pad2(Number(m[2]))}`;
}

/** Der Portal-Aufruf erwartet dieselben URL-kodierten Werte, die seine eigene Schaltfläche sendet. */
export function invoicePayload(data: SellerFeeInvoiceData): Record<string, string> {
  const enc = encodeURIComponent;
  const payload: Record<string, string> = {
    fileType: enc(data.fileType),
    vatInvoiceNumber: enc(data.invoiceNumber),
    endDate: enc(data.endDate),
    payeeRegistrationNumber: enc(data.payeeRegistrationNumber),
    filterName: enc(data.filterName),
  };
  const ctrlp =
    data.rarId !== "" &&
    data.shedDocumentName !== "" &&
    data.rarId !== "null" &&
    data.shedDocumentName !== "null";
  if (ctrlp) {
    payload.rarId = enc(data.rarId);
    payload.shedDocumentName = enc(data.shedDocumentName);
  } else {
    payload.documentVersionId = enc(data.documentVersionId);
  }
  return payload;
}

function invoiceData(row: SellerFeeRow): SellerFeeInvoiceData {
  return {
    fileType: row.fileType,
    invoiceNumber: row.invoiceNumber,
    endDate: row.endDate,
    payeeRegistrationNumber: row.payeeRegistrationNumber,
    filterName: row.filterName,
    rarId: row.rarId,
    shedDocumentName: row.shedDocumentName,
    documentVersionId: row.documentVersionId,
  };
}

function toInvoice(row: SellerFeeRow): InvoiceRef {
  if (!row.invoiceNumber) throw new Error("Rechnung ohne Nummer");
  const date = parsePortalDate(row.endDate);
  const kind = row.kind || "Verkaufsgebühr";
  const marketplace = row.marketplace ? ` (${row.marketplace})` : "";
  const csv = row.fileType.toUpperCase() === "CSV";
  const ref: InvoiceRef = {
    // Die CSV-Zeile trägt dieselbe Rechnungsnummer; der Vorsatz macht ihre ID eindeutig und stabil
    id: csv ? `${row.invoiceNumber}-csv` : row.invoiceNumber,
    date,
    title: `Amazon ${kind}${marketplace}${csv ? " (CSV-Aufschlüsselung)" : ""}`,
    data: invoiceData(row),
  };
  if (csv) ref.documentKind = BREAKDOWN_KIND;
  return ref;
}

function checkInvoicePage(page: Page): void {
  const path = new URL(page.url()).pathname;
  if (path === "/tax/seller-fee-invoices") return;
  if (path.startsWith("/ap/") || /signin|login|account-switcher/i.test(path)) {
    throw new LoginRequiredError("Sitzung abgelaufen oder Marktplatz nicht gewählt");
  }
  throw new Error(`Unerwartete Seite ${path}`);
}

async function hasRowsBeforeSince(page: Page, since: string): Promise<boolean> {
  const endDates = await page.locator("table tbody tr").evaluateAll((rows) =>
    rows.flatMap((row) => {
      const button = row.querySelector("button[data-filetype]") as HTMLButtonElement | null;
      const endDate = button?.dataset.enddate;
      return endDate ? [endDate] : [];
    }),
  );
  return endDates.some((text) => parsePortalDate(text) < since);
}

async function loadAllPages(page: Page, step: Step, since: string): Promise<void> {
  const button = page.locator("#load_more_invoices_button");
  for (const _ of Array.from({ length: MAX_LOAD_MORE_PAGES })) {
    if (!(await button.isVisible().catch(() => false))) return;
    // Die Liste kommt neueste zuerst: liegt eine Zeile vor since, liegen ältere Seiten ganz davor.
    if (await hasRowsBeforeSince(page, since)) return;
    const before = await page.locator("table tbody tr").count();
    await step("Weitere Rechnungen laden", async () => {
      await button.click();
      await page.waitForFunction(
        (previous) => document.querySelectorAll("table tbody tr").length > previous,
        before,
        { timeout: 20_000 },
      );
    });
  }
  if (await button.isVisible().catch(() => false)) throw new Error("Zu viele Seiten Rechnungen");
}

/**
 * Wartet auf die erste PDF- oder CSV-Zeile oder den Hinweis des Portals, dass es keine Rechnungen gibt. Fehlt beides,
 * ist das ein Fehler: Sonst sähe eine geänderte Seite aus wie „0 Rechnungen“.
 */
async function hasInvoices(page: Page): Promise<boolean> {
  const table = page.getByRole("table").first();
  const fileButtons = table.locator("button[data-filetype]");
  const emptyNotice = page.getByText(/keine .*rechnungen/i).filter({ visible: true });
  await fileButtons
    .first()
    .or(emptyNotice)
    .first()
    .waitFor({ state: "attached", timeout: 10_000 })
    .catch(() => {});
  const recognized = await fileButtons.evaluateAll(
    (buttons, known) =>
      buttons.some((button) =>
        known.includes(((button as HTMLButtonElement).dataset.filetype ?? "").toUpperCase()),
      ),
    ["PDF", "CSV"],
  );
  if (recognized) return true;
  // Mit Zeilen in der Tabelle zählt der Hinweis nicht: Er kann etwas anderes meinen
  const cells = await table.locator("tbody tr td:nth-child(2)").count();
  if (cells === 0 && (await emptyNotice.count()) > 0) return false;
  if ((await table.count()) === 0) throw new Error("Rechnungsliste nicht gefunden");
  throw new Error("Keine PDF- oder CSV-Rechnung in der Liste erkannt");
}

function readTable(page: Page): Promise<SellerFeeRow[]> {
  return page
    .getByRole("table")
    .first()
    .evaluate((table) => {
      const source = table as HTMLTableElement;
      const headers = [...source.querySelectorAll("thead th")].map((th) =>
        (th.textContent ?? "").trim(),
      );
      const column = (label: string) => headers.indexOf(label);
      const cellText = (row: HTMLTableRowElement, label: string) => {
        const index = column(label);
        return index >= 0 ? (row.cells[index]?.textContent ?? "").trim() : "";
      };
      return [...source.querySelectorAll("tbody tr")].flatMap((row) => {
        const tr = row as HTMLTableRowElement;
        const button = tr.querySelector("button[data-filetype]") as HTMLButtonElement | null;
        const fileTypeCell = cellText(tr, "Dateityp der Rechnung").toUpperCase();
        if (!button) {
          if (fileTypeCell === "PDF" || fileTypeCell === "CSV")
            throw new Error(`${fileTypeCell}-Zeile ohne Schaltfläche`);
          return [];
        }
        const data = button.dataset;
        const fileType = data.filetype || fileTypeCell;
        const normalized = fileType.toUpperCase();
        if (normalized !== "PDF" && normalized !== "CSV") {
          if (fileTypeCell === "PDF" || fileTypeCell === "CSV")
            throw new Error(`${fileTypeCell}-Zeile mit unbekanntem Dateityp ${fileType}`);
          return [];
        }
        return [
          {
            kind: cellText(tr, "Rechnungsart"),
            marketplace: cellText(tr, "Marketplace"),
            // Unverändert wie im Portal, damit die Nutzlast dieselbe Zeichenfolge trägt wie die Schaltfläche
            fileType,
            invoiceNumber: data.invoice ?? cellText(tr, "Rechnungsnummer"),
            endDate: data.enddate ?? cellText(tr, "Enddatum"),
            payeeRegistrationNumber: data.payeeregistrationnumber ?? "",
            filterName: data.filtername ?? "",
            rarId: data.rarid ?? "",
            shedDocumentName: data.sheddocumentname ?? "",
            documentVersionId: button.value,
          } satisfies SellerFeeRow,
        ];
      });
    });
}

async function invoiceDownloadUrl(
  context: RequestContext,
  pageUrl: string,
  data: SellerFeeInvoiceData,
): Promise<string> {
  const response = await context.request.post(VIEW_INVOICE, {
    data: invoicePayload(data),
    headers: { "content-type": "application/json" },
  });
  const status = response.status();
  if (status === 401 || status === 403) throw new LoginRequiredError("Sitzung abgelaufen");
  if (!response.ok()) throw new Error(`Portal antwortet mit HTTP ${status}`);
  const contentType = response.headers()["content-type"] ?? "";
  if (!contentType.includes("application/json")) {
    throw new LoginRequiredError("Sitzung abgelaufen");
  }
  const body = (await response.json().catch(() => null)) as { url?: unknown } | null;
  if (!body || typeof body.url !== "string" || body.url === "") {
    throw new Error("Keine Download-Adresse erhalten");
  }
  // Die CSV-Adresse kann relativ ohne führenden Schrägstrich kommen: von der aktuellen Seite aus auflösen
  return new URL(body.url, pageUrl || INVOICES).toString();
}

export default defineBrowserRecipe({
  id: "amazon-seller-central-de",
  name: "Amazon Seller Central – Verkaufsgebühren",
  version: "1.1.0",
  documentKinds: [
    { id: BREAKDOWN_KIND, label: { de: "CSV-Aufschlüsselung", en: "CSV breakdown" } },
  ],
  loginUrl: INVOICES,
  hosts: ["sellercentral.amazon.de"],

  async isLoggedIn({ page }) {
    await page.goto(INVOICES, { waitUntil: "domcontentloaded" });
    if (new URL(page.url()).pathname !== "/tax/seller-fee-invoices") return false;
    await page
      .getByRole("heading", { name: "Steuerdokumente" })
      .waitFor({ timeout: 15_000 })
      .catch(() => {});
    return (await page.getByRole("heading", { name: "Steuerdokumente" }).count()) > 0;
  },

  async listInvoices({ page, step }, { since }) {
    await step("Rechnungsliste öffnen", async () => {
      await page.goto(INVOICES, { waitUntil: "domcontentloaded" });
      checkInvoicePage(page);
    });
    const rows = await step("Rechnungen lesen", async () => {
      await page.getByRole("heading", { name: "Steuerdokumente" }).waitFor({ timeout: 20_000 });
      if (!(await hasInvoices(page))) return [];
      await loadAllPages(page, step, since);
      const all = await readTable(page);
      return all.filter((row) => parsePortalDate(row.endDate) >= since);
    });
    return rows.map(toInvoice);
  },

  async download({ context, page, fetchFile, step }, invoice) {
    const data = invoice.data as SellerFeeInvoiceData;
    const csv = data.fileType.toUpperCase() === "CSV";
    const url = await step("Datei anfordern", () => invoiceDownloadUrl(context, page.url(), data));
    const file = await step(csv ? "CSV herunterladen" : "PDF herunterladen", async () => {
      const file = await fetchFile(url);
      if (file.status === 401 || file.status === 403) {
        throw new LoginRequiredError("Sitzung abgelaufen");
      }
      if (file.status !== 200) throw new Error(`HTTP ${file.status}`);
      if (/text\/html/i.test(file.contentType)) {
        throw new LoginRequiredError("Sitzung abgelaufen");
      }
      return file;
    });
    const safeId = invoice.id.replace(/[^\w.-]/g, "-");
    return {
      bytes: file.bytes,
      filename: `amazon-seller-central-${safeId}.${csv ? "csv" : "pdf"}`,
    };
  },
});
