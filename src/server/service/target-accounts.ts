/**
 * Welche Konten ein Ziel bekommt (#64): „alle Konten“ (Merkmal am Ziel, auch künftige Konten und Rechnungen ohne
 * Konto) oder eine Auswahl in webhook_accounts. Eine leere Auswahl heißt: das Ziel bekommt nichts. Hier stehen die
 * Regel als SQL, die Prüfung der Eingabe und das Speichern samt Verwerfen offener Zustellungen. Teil von
 * service/webhooks.ts.
 */
import { and, asc, eq, inArray, isNull, notInArray, or, type SQL, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import {
  accounts,
  deliveries,
  invoices,
  webhookAccounts,
  webhookDocumentKinds,
  webhooks,
} from "../db/schema.ts";
import { type Ctx, ServiceError } from "./context.ts";

/** „all“ oder die Kennungen der ausgewählten Konten */
export type AccountSelection = "all" | string[];

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;

/** Die Auswahl eines Ziels, Kennungen sortiert; `db` auch eine laufende Transaktion */
export function selectionOf(
  db: Pick<Db, "select">,
  target: { id: string; allAccounts: boolean },
): AccountSelection {
  if (target.allAccounts) return "all";
  return db
    .select({ id: webhookAccounts.accountId })
    .from(webhookAccounts)
    .where(eq(webhookAccounts.webhookId, target.id))
    .orderBy(asc(webhookAccounts.accountId))
    .all()
    .map((r) => r.id);
}

/** Bedingung auf invoices: Dokumente, die dieses Ziel bekommt (Konto und Art); undefined heißt alle */
export function invoicesFor(target: { id: string; allAccounts: boolean }): SQL | undefined {
  const account = target.allAccounts
    ? undefined
    : sql`${invoices.accountId} in (select ${webhookAccounts.accountId} from ${webhookAccounts} where ${webhookAccounts.webhookId} = ${target.id})`;
  return and(
    account,
    sql`${invoices.documentKind} in (select ${webhookDocumentKinds.documentKind} from ${webhookDocumentKinds} where ${webhookDocumentKinds.webhookId} = ${target.id})`,
  );
}

/** Bedingung auf webhooks: Ziele, die Dokumente dieses Kontos bekommen (ohne Konto nur „alle Konten“) */
export function targetAccountsFor(accountId: string | null): SQL | undefined {
  if (accountId === null) return eq(webhooks.allAccounts, true);
  return or(
    eq(webhooks.allAccounts, true),
    sql`exists (select 1 from ${webhookAccounts} where ${webhookAccounts.webhookId} = ${webhooks.id} and ${webhookAccounts.accountId} = ${accountId})`,
  );
}

/** Bedingung auf webhooks: Ziele, die ein Dokument dieses Kontos und dieser Art bekommen */
export function targetsFor(accountId: string | null, documentKind: string): SQL | undefined {
  return and(
    targetAccountsFor(accountId),
    sql`exists (select 1 from ${webhookDocumentKinds} where ${webhookDocumentKinds.webhookId} = ${webhooks.id} and ${webhookDocumentKinds.documentKind} = ${documentKind})`,
  );
}

/**
 * Prüft eine Auswahl aus der API. Eine Liste bleibt eine Liste. In der Transaktion des Speicherns gerufen: so kann
 * kein Konto zwischen Prüfung und Speichern verschwinden (sonst Fremdschlüssel-Fehler statt 400).
 */
export function checkSelection(
  db: Pick<Db, "select">,
  selection: AccountSelection,
): AccountSelection {
  if (selection === "all") return "all";
  const seen = new Set<string>();
  for (const id of selection) {
    if (seen.has(id))
      throw new ServiceError(400, "target_account_duplicate", `Konto doppelt angegeben: ${id}`, {
        params: { id },
      });
    seen.add(id);
  }
  const existing = new Set(
    db
      .select({ id: accounts.id })
      .from(accounts)
      .all()
      .map((a) => a.id),
  );
  const unknown = selection.find((id) => !existing.has(id));
  if (unknown !== undefined)
    throw new ServiceError(400, "target_account_unknown", `Unbekanntes Konto: ${unknown}`, {
      params: { id: unknown },
    });
  return [...selection].sort();
}

/**
 * Die Auswahl nach dem Haken eines einzelnen Kontos. Ist danach jedes Konto einzeln angehakt, wird daraus wieder
 * „alle Konten“, und künftige Konten kommen wieder dazu.
 */
export function toggled(
  c: Ctx,
  current: AccountSelection,
  accountId: string,
  selected: boolean,
): AccountSelection {
  const all =
    current === "all"
      ? c.db
          .select({ id: accounts.id })
          .from(accounts)
          .all()
          .map((a) => a.id)
      : current;
  const rest = all.filter((id) => id !== accountId);
  if (!selected) return rest;
  const next = [...rest, accountId];
  const total = c.db.select({ n: sql<number>`count(*)` }).from(accounts).get()?.n ?? 0;
  return next.length === total ? "all" : next;
}

/**
 * Bedingung auf invoices für Konten, die eine Änderung wegnimmt: aus „alle Konten“ alle, die die neue Auswahl nicht
 * bekommt (auch ohne Konto); aus einer Liste nur die der abgewählten Konten. undefined: nichts weggenommen.
 */
export function accountRemoved(previous: AccountSelection, next: AccountSelection) {
  if (next === "all") return undefined;
  const removed =
    previous === "all"
      ? or(isNull(invoices.accountId), notInArray(invoices.accountId, next))
      : inArray(
          invoices.accountId,
          previous.filter((id) => !next.includes(id)),
        );
  return removed;
}

/** Wartende und gescheiterte Zustellungen an dieses Ziel zu Dokumenten, die eine Bedingung auswählt */
export function openDeliveriesFor(webhookId: string, removed: SQL | undefined) {
  if (!removed) return undefined;
  return and(
    eq(deliveries.webhookId, webhookId),
    inArray(deliveries.status, ["pending", "failed"]),
    inArray(deliveries.invoiceId, sql`(select ${invoices.id} from ${invoices} where ${removed})`),
  );
}

/**
 * Prüft eine Bedingung auf Zustellungen: Fielen offene weg, braucht es `discardOpen`; sonst 409 mit Anzahl und davon
 * ohne Konto. Mit `discardOpen` werden sie gelöscht. Zugestellte bleiben immer.
 */
export function discardOpenDeliveries(tx: Tx, condition: SQL | undefined, discardOpen: boolean) {
  if (!condition) return;
  const countOf = (where: SQL | undefined) =>
    tx.select({ n: sql<number>`count(*)` }).from(deliveries).where(where).get()?.n ?? 0;
  const count = countOf(condition);
  if (count === 0) return;
  if (!discardOpen) {
    const withoutAccount = countOf(
      and(
        condition,
        inArray(
          deliveries.invoiceId,
          sql`(select ${invoices.id} from ${invoices} where ${invoices.accountId} is null)`,
        ),
      ),
    );
    throw new ServiceError(
      409,
      "target_discards_open_deliveries",
      `${count} wartende oder gescheiterte Zustellungen würden verworfen`,
      { params: { count, withoutAccount } },
    );
  }
  tx.delete(deliveries).where(condition).run();
}

/** Schreibt eine geprüfte Kontenauswahl, ohne zu prüfen oder zu verwerfen */
export function writeSelection(tx: Tx, webhookId: string, selection: AccountSelection) {
  if (selection === "all") {
    tx.update(webhooks).set({ allAccounts: true }).where(eq(webhooks.id, webhookId)).run();
    tx.delete(webhookAccounts).where(eq(webhookAccounts.webhookId, webhookId)).run();
    return;
  }
  tx.update(webhooks).set({ allAccounts: false }).where(eq(webhooks.id, webhookId)).run();
  tx.delete(webhookAccounts).where(eq(webhookAccounts.webhookId, webhookId)).run();
  if (selection.length > 0)
    tx.insert(webhookAccounts)
      .values(selection.map((accountId) => ({ webhookId, accountId })))
      .run();
}

/**
 * Ein Konto wird gelöscht: Seine wartenden und gescheiterten Zustellungen an Ziele ohne „alle Konten“ fallen weg,
 * denn seine Rechnungen sind danach ohne Konto und gehen nur noch an Ziele mit „alle Konten“. Läuft in der
 * Transaktion des Löschens.
 */
export function discardForDeletedAccount(tx: Tx, accountId: string) {
  tx.delete(deliveries)
    .where(
      and(
        inArray(deliveries.status, ["pending", "failed"]),
        inArray(
          deliveries.invoiceId,
          sql`(select ${invoices.id} from ${invoices} where ${invoices.accountId} = ${accountId})`,
        ),
        inArray(
          deliveries.webhookId,
          sql`(select ${webhooks.id} from ${webhooks} where ${webhooks.allAccounts} = 0)`,
        ),
      ),
    )
    .run();
}

/**
 * Speichert eine geprüfte Auswahl. Fielen dabei offene Zustellungen weg, braucht es `discardOpen`; sonst 409 mit
 * der Anzahl und nichts ändert sich. Zugestellte bleiben immer. Läuft in der Transaktion des Aufrufers.
 */
export function saveSelection(
  tx: Tx,
  webhookId: string,
  selection: AccountSelection,
  discardOpen: boolean,
) {
  const target = tx
    .select({ id: webhooks.id, allAccounts: webhooks.allAccounts })
    .from(webhooks)
    .where(eq(webhooks.id, webhookId))
    .get();
  const previous: AccountSelection = target ? selectionOf(tx, target) : [];
  const condition = openDeliveriesFor(webhookId, accountRemoved(previous, selection));
  discardOpenDeliveries(tx, condition, discardOpen);
  writeSelection(tx, webhookId, selection);
}
