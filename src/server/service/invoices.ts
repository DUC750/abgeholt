/** Abgeholte Rechnungen und ihre Dateien. Teil von createService (../service.ts). */
import { readFile } from "node:fs/promises";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { accounts, deliveries, invoices } from "../db/schema.ts";
import { resolveInDataDir, safeName } from "../storage.ts";
import { type Ctx, ServiceError } from "./context.ts";

function invoiceView(c: Ctx, row: typeof invoices.$inferSelect) {
  const { db } = c;
  const { path: _path, ...rest } = row;
  const states = db
    .select({
      id: deliveries.id,
      webhookId: deliveries.webhookId,
      status: deliveries.status,
      attempts: deliveries.attempts,
      responseStatus: deliveries.responseStatus,
      lastError: deliveries.lastError,
      lastErrorCode: deliveries.lastErrorCode,
      lastErrorParams: deliveries.lastErrorParams,
      lastErrorDetail: deliveries.lastErrorDetail,
    })
    .from(deliveries)
    .where(eq(deliveries.invoiceId, row.id))
    .all();
  return { ...rest, deliveries: states };
}

export type InvoiceFilter = {
  recipeId?: string;
  accountId?: string;
  documentKind?: string;
  /** Rechnungsdatum (YYYY-MM-DD), beide Grenzen einschließlich */
  from?: string;
  to?: string;
  /** Teil von Nummer, Titel oder Kontoname, ohne Groß und Klein */
  q?: string;
};

/**
 * Alle Rechnungen, die zum Filter passen, neueste zuerst. Die Suche läuft in JavaScript, weil `lower()` von SQLite
 * nur ASCII kennt („MÜLLER“ fände „Müller“ nicht).
 */
export function matchingInvoices(c: Ctx, filter: InvoiceFilter) {
  const rows = c.db
    .select({ invoice: invoices, accountName: accounts.name })
    .from(invoices)
    .leftJoin(accounts, eq(accounts.id, invoices.accountId))
    .where(
      and(
        filter.recipeId ? eq(invoices.recipeId, filter.recipeId) : undefined,
        filter.accountId ? eq(invoices.accountId, filter.accountId) : undefined,
        filter.documentKind ? eq(invoices.documentKind, filter.documentKind) : undefined,
        filter.from ? gte(invoices.date, filter.from) : undefined,
        filter.to ? lte(invoices.date, filter.to) : undefined,
      ),
    )
    .orderBy(desc(invoices.date), desc(invoices.fetchedAt), invoices.id)
    .all();
  const q = filter.q?.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter(({ invoice, accountName }) =>
    [invoice.invoiceId, invoice.title, accountName].some((text) => text?.toLowerCase().includes(q)),
  );
}

/** Summe je Währung in Cent; Rechnungen ohne Betrag zählen nicht mit */
function sumsOf(rows: ReturnType<typeof matchingInvoices>) {
  const sums = new Map<string, number>();
  for (const { invoice } of rows) {
    if (invoice.total === null) continue;
    const currency = invoice.currency ?? "EUR";
    sums.set(currency, (sums.get(currency) ?? 0) + invoice.total);
  }
  return [...sums].map(([currency, total]) => ({ currency, total }));
}

/** Monate und Arten aller Rechnungen: die Auswahl der Filter, auch jenseits der gelieferten Seite */
function choices(c: Ctx) {
  const month = sql<string>`substr(${invoices.date}, 1, 7)`;
  const months = c.db.selectDistinct({ month }).from(invoices).orderBy(desc(month)).all();
  const kinds = c.db.selectDistinct({ kind: invoices.documentKind }).from(invoices).all();
  return { months: months.map((m) => m.month), kinds: kinds.map((k) => k.kind) };
}

export function listInvoices(c: Ctx, filter: InvoiceFilter & { limit?: number; offset?: number }) {
  const limit = filter.limit ?? 100;
  const offset = filter.offset ?? 0;
  const rows = matchingInvoices(c, filter);
  const data = rows.slice(offset, offset + limit).map(({ invoice }) => invoiceView(c, invoice));
  return { data, total: rows.length, limit, offset, sums: sumsOf(rows), ...choices(c) };
}

export function getInvoiceRow(c: Ctx, id: string) {
  const { db } = c;
  const row = db.select().from(invoices).where(eq(invoices.id, id)).get();
  if (!row) throw new ServiceError(404, "invoice_not_found", "Rechnung nicht gefunden");
  return row;
}

export function getInvoice(c: Ctx, id: string) {
  return invoiceView(c, getInvoiceRow(c, id));
}

export function fileName(row: typeof invoices.$inferSelect) {
  return `${safeName(row.recipeId)}_${safeName(row.date)}_${safeName(row.invoiceId)}.${row.kind}`;
}

export async function getInvoiceFile(c: Ctx, id: string) {
  const { dataDir } = c;
  const row = getInvoiceRow(c, id);
  const bytes = new Uint8Array(await readFile(resolveInDataDir(dataDir, row.path)));
  return { bytes, kind: row.kind, filename: fileName(row) };
}
