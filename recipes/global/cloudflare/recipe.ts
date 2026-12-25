/**
 * Cloudflare: Rechnungen aus der Abrechnungshistorie aller Konten, die das Token sieht, über die API:
 * GET /accounts/{id}/billing/history, dann je Rechnung
 * GET /accounts/{id}/billing/receipts/{invoice_id}/pdf?doctype=invoice – so lädt auch das Dashboard.
 * (Der Endpunkt /accounts/{id}/receipts/{id}/pdf aus der OpenAPI-Beschreibung antwortet mit 404.)
 */
import { defineApiRecipe } from "../../../src/recipe/contract.ts";

const API = "https://api.cloudflare.com/client/v4";

interface Envelope<T> {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
  result_info?: {
    page: number;
    per_page: number;
    total_pages?: number;
    count: number;
    total_count?: number;
  };
}

interface HistoryItem {
  id: string;
  /** invoice, … */
  type?: string;
  occurred_at: string;
  amount?: number;
  currency?: string;
  /** Rechnungsnummer, z. B. IN-12345678 */
  receipt_id?: string;
  /** UUID für den PDF-Abruf */
  invoice_id?: string;
}

/** Nach der Seite `page` kommt keine mehr */
function isLastPage(info: Envelope<unknown>["result_info"], page: number, count: number) {
  return info?.total_pages ? page >= info.total_pages : count < 50;
}

/** Bricht ab, statt nach 100 Seiten unvollständig als Erfolg zu enden */
function expectWithinLimit(page: number) {
  if (page > 100) throw new Error("More than 100 pages, the list would be incomplete");
}

interface CloudflareInvoiceData {
  accountId: string;
  invoiceId: string;
  doctype: string;
}

export default defineApiRecipe({
  id: "cloudflare",
  name: "Cloudflare",
  version: "1.0.3",
  secrets: [{ name: "token", label: "API token (permission Account › Billing › Read)" }],

  async listInvoices({ fetch, secrets, step }, { since }) {
    const get = async <T>(path: string, query: Record<string, string | number> = {}) => {
      const url = new URL(`${API}${path}`);
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
      const response = await fetch(url, { headers: { Authorization: `Bearer ${secrets.token}` } });
      const body = (await response.json().catch(() => null)) as Envelope<T> | null;
      if (!response.ok || !body?.success) {
        const message = body?.errors?.map((e) => `${e.code} ${e.message}`).join("; ");
        throw new Error(`HTTP ${response.status}${message ? `: ${message}` : ""}`);
      }
      return body;
    };

    type Account = { id: string; name: string };
    const listAccounts = async (page: number): Promise<Account[]> => {
      expectWithinLimit(page);
      const body = await get<Account[]>("/accounts", { page, per_page: 50 });
      return isLastPage(body.result_info, page, body.result.length)
        ? body.result
        : [...body.result, ...(await listAccounts(page + 1))];
    };
    const accounts = await step("Query accounts", () => listAccounts(1));
    const invoices = [];
    for (const account of accounts) {
      for (let page = 1; ; page++) {
        const body = await step("Query billing history", () => {
          expectWithinLimit(page);
          return get<HistoryItem[] | null>(`/accounts/${account.id}/billing/history`, {
            page,
            per_page: 50,
          });
        });
        const items = body.result ?? [];
        for (const item of items) {
          const date = item.occurred_at.slice(0, 10);
          // Nur Vorgänge mit Dokument; ältere als der Stichtag lässt Abgeholt ohnehin liegen
          if (!item.invoice_id || date < since) continue;
          // Sonst zeigt die Historie den Betrag: Fehlt er, hat sie sich geändert (Regeln in docs/rezepte-entwickeln.md)
          if (typeof item.amount !== "number") {
            throw new Error(
              "Billing history lists an entry without an amount (has the API changed?)",
            );
          }
          const doctype = item.type ?? "invoice";
          invoices.push({
            id: item.receipt_id || item.invoice_id,
            date,
            total: Math.round(item.amount * 100),
            currency: item.currency?.toUpperCase(),
            title: doctype === "invoice" ? "Cloudflare invoice" : `Cloudflare ${doctype}`,
            data: {
              accountId: account.id,
              invoiceId: item.invoice_id,
              doctype,
            } satisfies CloudflareInvoiceData,
          });
        }
        if (isLastPage(body.result_info, page, items.length)) break;
      }
    }
    return invoices;
  },

  async download({ fetch, secrets, step }, invoice) {
    const { accountId, invoiceId, doctype } = invoice.data as CloudflareInvoiceData;
    return step("Download invoice", async () => {
      const url = `${API}/accounts/${accountId}/billing/receipts/${encodeURIComponent(invoiceId)}/pdf?doctype=${encodeURIComponent(doctype)}`;
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${secrets.token}`, Accept: "application/pdf" },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
      }
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        filename: `cloudflare-${invoice.id}.pdf`,
      };
    });
  },
});
