/** Rechnungen direkt in die Datenbank eines Testordners, ohne Abruf; für Tests von Filter und Export. */
import { Database } from "bun:sqlite";
import { join } from "node:path";

export type InvoiceRow = {
  id: string;
  accountId?: string | null;
  invoiceId?: string;
  date: string;
  total?: number | null;
  currency?: string | null;
  title?: string | null;
  documentKind?: string;
  kind?: string;
  path?: string;
  size?: number;
};

export function insertInvoices(dataDir: string, rows: InvoiceRow[]) {
  const db = new Database(join(dataDir, "abgeholt.db"));
  const insert = db.prepare(
    "INSERT INTO invoices (id, recipe_id, account_id, invoice_id, date, total, currency, title, document_kind, kind, path, sha256, size, fetched_at) VALUES (?, 'cloudflare', ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, '2026-01-01T00:00:00.000Z')",
  );
  db.transaction(() => {
    for (const r of rows)
      insert.run(
        r.id,
        r.accountId ?? null,
        r.invoiceId ?? r.id,
        r.date,
        r.total === undefined ? 100 : r.total,
        r.currency === undefined ? "EUR" : r.currency,
        r.title ?? null,
        r.documentKind ?? "invoice",
        r.kind ?? "pdf",
        r.path ?? "invoices/cloudflare/x.pdf",
        r.size ?? 1,
      );
  })();
  db.close();
}
