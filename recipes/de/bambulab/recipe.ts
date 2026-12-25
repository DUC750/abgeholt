/**
 * Bambu Lab EU Store (eu.store.bambulab.com): Rechnungen und Gutschriften aus „Meine Bestellungen“. Die Seite lädt die
 * Bestellungen über die Store-API (`/mall-order/user/info/my/order/list`); jede Bestellung nennt ihre Rechnungen als
 * signierte PDF-Links (`invoice[].url`, Art 1 Rechnung, Art 3 Gutschrift). Die API braucht die Kopfzeilen der Seite
 * (Anmeldung, Region): Das Rezept übernimmt sie aus der Anfrage der Seite und blättert damit weiter.
 */
import type { Page, Request } from "playwright";
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const ORDERS = "https://eu.store.bambulab.com/de/account/orders";
const ORDER_LIST = "https://eu-store-api.bambulab.com/mall-order/user/info/my/order/list";
const PAGE_SIZE = 10;

interface Order {
  orderCode: string;
  createTime: number;
  netPayment: number | null;
  invoice: { invoiceNum: number; url: string; type: number }[] | null;
}

interface OrderListResponse {
  data?: { total: number; records: Order[] };
}

/** Öffnet „Meine Bestellungen“ und fängt die erste Seite samt Anfrage der Seite ab */
async function firstPage(page: Page): Promise<{ request: Request; response: OrderListResponse }> {
  const loaded = page.waitForResponse((r) => r.url().startsWith(ORDER_LIST), { timeout: 30_000 });
  await page.goto(ORDERS);
  const response = await loaded;
  return { request: response.request(), response: (await response.json()) as OrderListResponse };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type RecipeContext = Parameters<Parameters<typeof defineBrowserRecipe>[0]["listInvoices"]>[0];

/** Alle Bestellungen bis vor `since`, neueste zuerst; weitere Seiten mit den Kopfzeilen der Seite */
async function readOrders({ page, context, step }: RecipeContext, since: string) {
  const { request, response } = await step("Bestellungen öffnen", () => firstPage(page));
  const orders = [...(response.data?.records ?? [])];
  const total = response.data?.total ?? 0;
  const body = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
  for (let pageNo = 2; orders.length < total; pageNo++) {
    if (isoDay(orders.at(-1)!.createTime) < since) break;
    const more = await step("Weitere Bestellungen lesen", async () => {
      if (pageNo > 50) throw new Error("Mehr als 50 Seiten Bestellungen im Zeitraum");
      const r = await context.request.post(ORDER_LIST, {
        headers: request.headers(),
        data: { ...body, current: pageNo, size: PAGE_SIZE },
      });
      if (!r.ok()) throw new Error(`Bestellungen: HTTP ${r.status()}`);
      return ((await r.json()) as OrderListResponse).data?.records ?? [];
    });
    if (more.length === 0) break;
    orders.push(...more);
  }
  return orders;
}

function invoicesOf(orders: Order[], since: string): InvoiceRef[] {
  const invoices: InvoiceRef[] = [];
  for (const b of orders) {
    const date = isoDay(b.createTime);
    if (date < since) continue;
    for (const inv of b.invoice ?? []) {
      const creditNote = inv.type === 3;
      invoices.push({
        id: `${b.orderCode}-${creditNote ? "gutschrift" : "rechnung"}-${inv.invoiceNum}`,
        date,
        // Der Betrag der Gutschrift steht nur im PDF
        total: !creditNote && b.netPayment !== null ? Math.round(b.netPayment * 100) : undefined,
        currency: "EUR",
        title: creditNote ? "Bambu Lab Gutschrift" : "Bambu Lab Rechnung",
        // Signierter Link, 15 Minuten gültig
        data: { url: inv.url },
      });
    }
  }
  return invoices;
}

export default defineBrowserRecipe({
  id: "bambulab-de",
  name: "Bambu Lab",
  version: "1.0.2",
  loginUrl: "https://eu.store.bambulab.com/de/account",

  async isLoggedIn({ page }) {
    // Angemeldet, wenn die Seite ihre Bestellungen laden darf; sonst leitet der Store zur Anmeldung oder die API lehnt ab
    const response = page
      .waitForResponse((r) => r.url().startsWith(ORDER_LIST), { timeout: 30_000 })
      .catch(() => null);
    await page.goto(ORDERS);
    const r = await response;
    if (!r?.ok()) return false;
    const json = (await r.json().catch(() => null)) as OrderListResponse | null;
    return Array.isArray(json?.data?.records);
  },

  async listInvoices(ctx, { since }) {
    const orders = await readOrders(ctx, since);
    const invoices = invoicesOf(orders, since);
    ctx.log(`${orders.length} Bestellungen, ${invoices.length} Rechnungen und Gutschriften`);
    return invoices;
  },

  async download(ctx, invoice) {
    const load = (url: string) => ctx.step("Rechnung laden", () => ctx.fetchFile(url));
    let file = await load((invoice.data as { url: string }).url);
    if (file.status === 403) {
      // Link abgelaufen: die Liste frisch lesen
      const fresh = invoicesOf(await readOrders(ctx, invoice.date), invoice.date);
      const url = (fresh.find((r) => r.id === invoice.id)?.data as { url?: string } | undefined)
        ?.url;
      if (!url) throw new Error("Rechnung nicht mehr in der Bestellung");
      file = await load(url);
    }
    if (file.status !== 200 || !file.contentType.includes("pdf"))
      throw new Error(`Rechnung: HTTP ${file.status}`);
    return { bytes: file.bytes, filename: `bambulab-${invoice.id}.pdf` };
  },
});
