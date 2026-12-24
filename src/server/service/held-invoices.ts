/**
 * Zurückgehaltene Rechnungen eines neuen Kontos (#84). Bis einschließlich seines ersten erfolgreichen Abrufs reiht
 * ein Konto, das noch nicht freigegeben ist, seine neuen Rechnungen nicht für die Ziele ein. Die Kontenseite fragt
 * dann „N Rechnungen von <Konto> abgeholt. An <Ziele> senden?“; die erste Antwort gibt das Konto endgültig frei.
 * Teil von createService (../service.ts).
 */
import { and, asc, eq, type SQL, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { accounts, deliveries, invoices, runs, webhooks } from "../db/schema.ts";
import { type Ctx, ServiceError } from "./context.ts";
import { processDueDeliveries } from "./deliveries.ts";
import { targetAccountsFor, targetsFor } from "./target-accounts.ts";

type Reader = Pick<Db, "select">;
type TargetRow = { id: string; name: string };

/**
 * Hält das Konto eine neue Rechnung zurück? Ja, solange es nicht freigegeben ist und noch keinen erfolgreichen
 * Abruf hat; der laufende Abruf steht dabei noch auf „running“. Läuft in der Transaktion des Speicherns, damit eine
 * gleichzeitige Antwort keine Rechnung doppelt oder gar nicht behandelt.
 */
export function holdsInvoices(db: Reader, accountId: string) {
  const row = db
    .select({
      released: accounts.released,
      hadOk: sql<number>`exists (select 1 from ${runs} where ${runs.accountId} = ${accountId} and ${runs.status} = 'ok')`,
    })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .get();
  return row !== undefined && !row.released && !row.hadOk;
}

/**
 * Bedingung auf invoices: die zurückgehaltenen Rechnungen des Kontos, also die aus seinen Abrufen bis einschließlich
 * des ersten erfolgreichen. Die Reihenfolge der Abrufe gibt die rowid (ein Konto ruft nie zweimal zugleich ab), nicht
 * die Startzeit: Zwei Abrufe können in derselben Millisekunde beginnen.
 */
function heldOf(accountId: string): SQL | undefined {
  return and(
    eq(invoices.accountId, accountId),
    sql`${invoices.runId} in (select r.id from runs r where r.account_id = ${accountId} and r.rowid <= coalesce((select min(o.rowid) from runs o where o.account_id = ${accountId} and o.status = 'ok'), 9223372036854775807))`,
  );
}

/** Die zurückgehaltenen Dokumente des Kontos mit ihrer Art */
function heldDocuments(db: Reader, accountId: string) {
  return db
    .select({ id: invoices.id, documentKind: invoices.documentKind })
    .from(invoices)
    .where(heldOf(accountId))
    .all();
}

/** Eingeschaltete Ziele, die das Konto im Moment und diese Dokumentenart bekommen, nach Name */
function targetsOf(db: Reader, accountId: string, documentKind: string) {
  return db
    .select({ id: webhooks.id, name: webhooks.name })
    .from(webhooks)
    .where(and(eq(webhooks.enabled, true), targetsFor(accountId, documentKind)))
    .orderBy(asc(webhooks.name))
    .all();
}

/** Eingeschaltete Ziele, die das Konto im Moment bekommen, ohne Rücksicht auf die Art, nach Name */
function accountTargetsOf(db: Reader, accountId: string) {
  return db
    .select({ id: webhooks.id, name: webhooks.name })
    .from(webhooks)
    .where(and(eq(webhooks.enabled, true), targetAccountsFor(accountId)))
    .orderBy(asc(webhooks.name))
    .all();
}

/** Je Dokumentenart die eingeschalteten Ziele, die sie bekommen */
function targetsByKind(db: Reader, accountId: string, kinds: string[]) {
  const byKind = new Map<string, TargetRow[]>();
  for (const kind of kinds) byKind.set(kind, targetsOf(db, accountId, kind));
  return byKind;
}

/** Alle Ziele aus der Zuordnung je Art, ohne Dopplung, nach Name */
function uniqueTargets(byKind: Map<string, TargetRow[]>) {
  const targets = new Map<string, TargetRow>();
  for (const list of byKind.values()) for (const target of list) targets.set(target.id, target);
  return [...targets.values()].sort((a, b) => a.name.localeCompare(b.name, "de"));
}

/**
 * Die offene Frage eines Kontos: Anzahl der zurückgehaltenen Dokumente, die an mindestens ein eingeschaltetes Ziel
 * gehen würden, und diese Ziele. null, wenn das Konto freigegeben ist, nichts zurückhält oder kein eingeschaltetes
 * Ziel ein zurückgehaltenes Dokument bekommt.
 */
export function heldInvoices(db: Reader, account: { id: string; released: boolean }) {
  if (account.released) return null;
  const held = heldDocuments(db, account.id);
  if (held.length === 0) return null;
  const byKind = targetsByKind(db, account.id, [...new Set(held.map((i) => i.documentKind))]);
  const targets = uniqueTargets(byKind);
  const count = held.filter((i) => (byKind.get(i.documentKind)?.length ?? 0) > 0).length;
  if (count === 0 || targets.length === 0) return null;
  return { count, targets };
}

/**
 * Text der Desktop-Meldung zur offenen Frage des Kontos, je Konto genau einmal: null ohne Frage oder wenn schon
 * gemeldet. Gerufen am Ende eines Abrufs; entstand die Frage durch ein später angelegtes oder eingeschaltetes Ziel,
 * kommt die Meldung also am Ende des nächsten Abrufs. Prüfen und Merken laufen in einer Transaktion.
 */
export function questionNoticeOnce(c: Ctx, accountId: string) {
  return c.db.transaction((tx) => {
    const account = tx
      .select({
        id: accounts.id,
        released: accounts.released,
        notifiedAt: accounts.questionNotifiedAt,
      })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .get();
    if (!account || account.notifiedAt) return null;
    const question = heldInvoices(tx, account);
    if (!question) return null;
    tx.update(accounts)
      .set({ questionNotifiedAt: c.iso() })
      .where(eq(accounts.id, accountId))
      .run();
    return noticeText(question);
  });
}

function noticeText(question: NonNullable<ReturnType<typeof heldInvoices>>) {
  const n = question.count === 1 ? "1 Dokument" : `${question.count} Dokumente`;
  const names = question.targets.map((t) => t.name).join(", ");
  return `${n} abgeholt. An ${names} senden? Antwort in Abgeholt unter „Konten“`;
}

/** Konten mit offener Frage, für den Punkt in der Navigation */
export function accountsWithQuestion(c: Ctx) {
  return c.db
    .select({ id: accounts.id, released: accounts.released })
    .from(accounts)
    .where(eq(accounts.released, false))
    .all()
    .filter((a) => heldInvoices(c.db, a) !== null)
    .map((a) => a.id);
}

/**
 * Antwort auf die Frage: gibt das Konto frei und schickt mit `send` jedes zurückgehaltene Dokument an jedes
 * eingeschaltete Ziel, das das Konto und seine Art jetzt bekommt. Schon vorhandene Zustellungen (etwa aus „Vorhandene
 * senden“) bleiben, wie sie sind. Gibt die Zahl neuer Zustellungen und die Ziele zurück, an die gesendet wurde (bei
 * „Nicht senden“ leer), nur mit Kennung und Name. Unbekanntes Konto 404, schon freigegebenes 409, beides ohne etwas
 * einzureihen. „Senden“ ohne eingeschaltetes Ziel für das Konto: 409, das Konto bleibt unbeantwortet.
 */
export function releaseAccount(c: Ctx, accountId: string, input: { send: boolean }) {
  const result = c.db.transaction((tx) => {
    const row = tx
      .select({ released: accounts.released })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .get();
    if (!row) throw new ServiceError(404, "account_not_found", "Konto nicht gefunden");
    if (row.released)
      throw new ServiceError(
        409,
        "account_already_released",
        "Die Frage zu diesem Konto ist schon beantwortet",
      );
    if (!input.send) {
      tx.update(accounts).set({ released: true }).where(eq(accounts.id, accountId)).run();
      return { queued: 0, targets: [] };
    }
    const held = heldDocuments(tx, accountId);
    const byKind = targetsByKind(tx, accountId, [...new Set(held.map((i) => i.documentKind))]);
    // Ohne zurückgehaltene Dokumente gelten die Ziele des Kontos wie bisher; sonst nur Ziele, die eine Art bekommen
    const targets = held.length === 0 ? accountTargetsOf(tx, accountId) : uniqueTargets(byKind);
    // „Senden“ ohne geltendes Ziel sendet nichts: Das Konto bleibt unbeantwortet, statt still freigegeben zu werden
    if (targets.length === 0)
      throw new ServiceError(
        409,
        "release_no_target",
        "Kein Ziel mehr eingeschaltet, nichts gesendet",
      );
    tx.update(accounts).set({ released: true }).where(eq(accounts.id, accountId)).run();
    let n = 0;
    for (const target of targets) {
      for (const invoice of held) {
        const accepted = byKind
          .get(invoice.documentKind)
          ?.some((candidate) => candidate.id === target.id);
        if (!accepted) continue;
        n += tx
          .insert(deliveries)
          .values({
            id: crypto.randomUUID(),
            webhookId: target.id,
            invoiceId: invoice.id,
            nextAttemptAt: c.iso(),
          })
          .onConflictDoNothing()
          .returning({ id: deliveries.id })
          .all().length;
      }
    }
    return { queued: n, targets };
  });
  if (result.queued > 0) void processDueDeliveries(c).catch(console.error);
  return result;
}
