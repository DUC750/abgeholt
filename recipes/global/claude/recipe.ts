/**
 * Claude (claude.ai): Rechnungen des Abos (Pro, Max) aus Einstellungen › Abrechnung. Die Seite lädt sie über die
 * interne API `/api/stripe/<Organisation>/invoices`; das PDF liegt bei Stripe (`invoice_pdf_url`). Alle
 * Organisationen des Kontos, in denen die Abrechnung sichtbar ist (die anderen antworten mit 403).
 */
import type { Page } from "playwright";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const BILLING = "https://claude.ai/settings/billing";

interface ClaudeInvoice {
  invoice_number: string;
  status: string;
  total: number;
  currency: string;
  created_ts: number;
  invoice_pdf_url: string;
}

/**
 * Öffnet die Abrechnung und wartet, bis die Seite wirklich da ist. Davor schiebt Cloudflare
 * manchmal „Just a moment…“ oder /api/challenge_redirect; die Prüfung läuft im Browser von selbst durch.
 */
async function openBilling(page: Page) {
  await page.goto(BILLING);
  for (let i = 0; i < 60; i++) {
    const path = new URL(page.url()).pathname;
    const title = await page.title().catch(() => "");
    if (title && !/just a moment|einen moment/i.test(title) && !path.startsWith("/api/")) return;
    await page.waitForTimeout(1000);
  }
  throw new Error("claude.ai does not load (Cloudflare check is stuck): please log in again");
}

/** JSON von claude.ai aus der Seite heraus; die Seite leitet anfangs noch um (/settings → /new#settings) */
async function fetchJson<T>(page: Page, path: string): Promise<{ status: number; json: T | null }> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await page.evaluate(async (url) => {
        const response = await fetch(url);
        return { status: response.status, json: response.ok ? await response.json() : null };
      }, path);
    } catch (error) {
      if (attempt >= 5 || !/context was destroyed|navigation/i.test(String(error))) throw error;
      await page.waitForLoadState("load");
      await page.waitForTimeout(1500);
    }
  }
}

/** Sekunden oder Millisekunden seit 1970 als JJJJ-MM-TT */
const isoDay = (ts: number) => new Date(ts < 1e12 ? ts * 1000 : ts).toISOString().slice(0, 10);

export default defineBrowserRecipe({
  id: "claude",
  name: "Claude",
  version: "1.0.2",
  loginUrl: "https://claude.ai/login",

  async isLoggedIn({ page }) {
    await page.goto(BILLING);
    await page.waitForLoadState("load");
    // Ohne Sitzung leitet claude.ai auf /login um (angemeldet bleibt es auf /settings oder /new#settings)
    return !/^\/(login|logout)/.test(new URL(page.url()).pathname);
  },

  async listInvoices({ page, step, log }, { since }) {
    await step("Open billing", () => openBilling(page));
    const orgs = await step("Read organizations", async () => {
      const response = await fetchJson<{ uuid: string }[]>(page, "/api/organizations");
      if (!response.json) throw new Error(`Organizations: HTTP ${response.status}`);
      return response.json.map((o) => o.uuid);
    });
    const invoices = [];
    for (const org of orgs) {
      let token = "";
      for (let pageNo = 1; ; pageNo++) {
        const response = await step("Read invoices", () => {
          if (pageNo > 50) throw new Error("More than 50 pages of invoices in the period");
          return fetchJson<{
            invoices: ClaudeInvoice[];
            has_more: boolean;
            next_page: string | null;
          }>(page, `/api/stripe/${org}/invoices?limit=24&page=${encodeURIComponent(token)}`);
        });
        // 403: in dieser Organisation (etwa einem Team) darf das Konto die Abrechnung nicht sehen
        if (response.status === 403) break;
        if (!response.json) throw new Error(`Invoices: HTTP ${response.status}`);
        const { invoices: list, has_more, next_page } = response.json;
        for (const i of list) {
          // Entwürfe und stornierte Rechnungen haben kein gültiges PDF
          if (i.status === "draft" || i.status === "void") continue;
          invoices.push({
            id: i.invoice_number,
            date: isoDay(i.created_ts),
            total: i.total,
            currency: i.currency.toUpperCase(),
            title: "Claude subscription",
            data: { pdf: i.invoice_pdf_url },
          });
        }
        if (!has_more || !next_page || list.every((i) => isoDay(i.created_ts) < since)) break;
        token = next_page;
      }
    }
    log(`${invoices.length} invoices in ${orgs.length} organizations`);
    return invoices;
  },

  async download({ step, fetchFile }, invoice) {
    const { pdf } = invoice.data as { pdf: string };
    const file = await step("Load invoice from Stripe", () => fetchFile(pdf));
    if (
      file.status !== 200 ||
      !new TextDecoder().decode(file.bytes.subarray(0, 5)).startsWith("%PDF")
    ) {
      throw new Error(`Invoice: HTTP ${file.status}, not a PDF`);
    }
    return { bytes: file.bytes, filename: `claude-${invoice.id}.pdf` };
  },
});
