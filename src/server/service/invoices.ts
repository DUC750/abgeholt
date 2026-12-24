/** Abgeholte Rechnungen und ihre Dateien. Teil von createService (../service.ts). */
import { readFile } from "node:fs/promises";
import { and, desc, eq, sql } from "drizzle-orm";
import { deliveries, invoices } from "../db/schema.ts";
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

export function listInvoices(
  c: Ctx,
  filter: {
    recipeId?: string;
    accountId?: string;
    documentKind?: string;
    limit?: number;
    offset?: number;
  },
) {
  const { db } = c;
  const where = and(
    filter.recipeId ? eq(invoices.recipeId, filter.recipeId) : undefined,
    filter.accountId ? eq(invoices.accountId, filter.accountId) : undefined,
    filter.documentKind ? eq(invoices.documentKind, filter.documentKind) : undefined,
  );
  const limit = filter.limit ?? 100;
  const offset = filter.offset ?? 0;
  const data = db
    .select()
    .from(invoices)
    .where(where)
    .orderBy(desc(invoices.date), desc(invoices.fetchedAt))
    .limit(limit)
    .offset(offset)
    .all()
    .map((row) => invoiceView(c, row));
  const total = db.select({ n: sql<number>`count(*)` }).from(invoices).where(where).get()?.n ?? 0;
  return { data, total, limit, offset };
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

function fileName(row: typeof invoices.$inferSelect) {
  return `${safeName(row.recipeId)}_${row.date}_${safeName(row.invoiceId)}.${row.kind}`;
}

export async function getInvoiceFile(c: Ctx, id: string) {
  const { dataDir } = c;
  const row = getInvoiceRow(c, id);
  const bytes = new Uint8Array(await readFile(resolveInDataDir(dataDir, row.path)));
  return { bytes, kind: row.kind, filename: fileName(row) };
}
