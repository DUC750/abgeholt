/**
 * Tesla: Rechnungen und Gutschriften aus dem Tesla-Konto (tesla.com › Meine Produkte › Verwalten › Dokumente).
 * Die Fahrzeuge kommen aus `/teslaaccount/oxp-bff-api/user-orders` (Bestellnummer RN…), die Dokumente je Fahrzeug aus
 * `/teslaaccount/ownership/oxp-bff-api/documents?rn=…`: Anzahlungs- und Abschlussrechnung, Gutschrift sowie
 * Rechnungen für Premium-Konnektivität, FSD, Pannenhilfe und Upgrades. Das PDF liegt unter
 * `/teslaaccount/ownership/api/files/<contentId>`. Laderechnungen zeigt Tesla nur in der App.
 */
import type { Page } from "playwright";
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const ACCOUNT = "https://www.tesla.com/de_de/teslaaccount";
const API = "https://www.tesla.com/de_de/teslaaccount/ownership";

/** Dokumentarten, die Belege sind; Bestellvereinbarung, Garantie und Auslieferungsbestätigung nicht */
const DOCUMENT_TYPES: Record<string, string> = {
  BOOKING_INVOICE: "Anzahlungsrechnung",
  FINAL_INVOICE: "Abschlussrechnung",
  CREDIT_NOTE: "Gutschrift",
};

/** Listen mit Abo-Rechnungen in der Antwort der Dokumente */
const SUBSCRIPTIONS: Record<string, string> = {
  premiumConnectivityInvoice: "Premium-Konnektivität",
  fsdSubscriptionInvoice: "FSD-Abo",
  roadsideAssistanceInvoice: "Pannenhilfe",
  upgradesInvoiceList: "Upgrade",
};

/** Kürzel der API („my“) als Name („Model Y“) */
const MODELS: Record<string, string> = {
  my: "Model Y",
  m3: "Model 3",
  ms: "Model S",
  mx: "Model X",
  ct: "Cybertruck",
};

interface TeslaDocument {
  contentId?: string;
  name?: string;
  type?: string;
  invoiceDate?: string;
  date?: string;
  createdDate?: string;
}

interface DocumentsResponse {
  data?: Record<string, unknown> & { documentList?: TeslaDocument[] };
}

/** JSON einer Tesla-API mit der Sitzung, aus der Seite heraus (Tesla prüft dort den Browser) */
async function fetchJson<T>(page: Page, url: string): Promise<T> {
  const r = await page.evaluate(async (u) => {
    const response = await fetch(u, { headers: { Accept: "application/json" } });
    return { status: response.status, json: response.ok ? await response.json() : null };
  }, url);
  if (!r.json) throw new Error(`Tesla: HTTP ${r.status}`);
  return r.json as T;
}

/** Ein Datum aus dem Dokument, sonst null; Tesla nennt es nicht bei allen Arten */
const dateOf = (d: TeslaDocument) =>
  (d.invoiceDate ?? d.date ?? d.createdDate ?? "").slice(0, 10) || null;

export default defineBrowserRecipe({
  id: "tesla-de",
  name: "Tesla",
  version: "1.0.2",
  loginUrl: "https://www.tesla.com/de_de/teslaaccount",

  async isLoggedIn({ page }) {
    const response = page
      .waitForResponse((r) => r.url().includes("oxp-bff-api/user-orders"), { timeout: 30_000 })
      .catch(() => null);
    await page.goto(ACCOUNT);
    // Ohne Sitzung leitet Tesla zur Anmeldung auf auth.tesla.com
    if (new URL(page.url()).host !== "www.tesla.com") return false;
    return (await response)?.ok() ?? false;
  },

  async listInvoices({ page, step, log }) {
    await step("Konto öffnen", () => page.goto(ACCOUNT));
    const vehicles = await step("Fahrzeuge lesen", async () => {
      const orders = await fetchJson<{ data?: { vehicleList?: { rn: string; model?: string }[] } }>(
        page,
        "https://www.tesla.com/teslaaccount/oxp-bff-api/user-orders",
      );
      // Ohne Fahrzeug ist die Liste leer; fehlt sie, hat Tesla die Antwort geändert
      if (!Array.isArray(orders.data?.vehicleList))
        throw new Error("Antwort ohne Fahrzeugliste (hat sich die API geändert?)");
      return orders.data.vehicleList;
    });
    const today = new Date().toISOString().slice(0, 10);
    const invoices: InvoiceRef[] = [];
    for (const vehicle of vehicles) {
      const docData = await step("Dokumente lesen", async () => {
        const { data } = await fetchJson<DocumentsResponse>(
          page,
          `${API}/oxp-bff-api/documents?rn=${encodeURIComponent(vehicle.rn)}`,
        );
        if (!data) throw new Error("Antwort ohne Dokumente (hat sich die API geändert?)");
        return data;
      });
      const receipts: { label: string; d: TeslaDocument }[] = [
        ...(docData.documentList ?? [])
          .filter((d) => d.type && DOCUMENT_TYPES[d.type])
          .map((d) => ({ label: DOCUMENT_TYPES[d.type!]!, d })),
        ...Object.entries(SUBSCRIPTIONS).flatMap(([field, label]) =>
          ((docData[field] as TeslaDocument[] | undefined) ?? []).map((d) => ({ label, d })),
        ),
      ];
      for (const { label, d } of receipts) {
        if (!d.contentId) continue;
        invoices.push({
          id: `${vehicle.rn}-${d.contentId}`,
          // Ohne Datum am Dokument: der Tag des Abrufs; das echte Datum steht im PDF
          date: dateOf(d) ?? today,
          title: `Tesla ${MODELS[vehicle.model ?? ""] ?? vehicle.model ?? ""} ${label}`.replace(
            /\s+/g,
            " ",
          ),
          data: { rn: vehicle.rn, contentId: d.contentId },
        });
      }
    }
    log(`${vehicles.length} Fahrzeuge, ${invoices.length} Rechnungen und Gutschriften`);
    return invoices;
  },

  async download({ step, fetchFile }, invoice) {
    const { rn, contentId } = invoice.data as { rn: string; contentId: string };
    const url = `${API}/api/files/${contentId}?rn=${encodeURIComponent(rn)}&mimetype=application/pdf`;
    const file = await step("Dokument laden", () => fetchFile(url));
    if (file.status !== 200 || !file.contentType.includes("pdf"))
      throw new Error(`Dokument: HTTP ${file.status}`);
    return { bytes: file.bytes, filename: `tesla-${invoice.id}.pdf` };
  },
});
