/**
 * Zustellungen an die Ziele der Weitergabe (Webhook oder E-Mail) mit Wiederholung: ein Ablauf, eine Tabelle,
 * je Art ein Zustellversuch. Teil von createService (../service.ts).
 */
import { and, asc, desc, eq, getTableColumns, lte } from "drizzle-orm";
import { accounts, deliveries, invoices, webhooks } from "../db/schema.ts";
import { UnreadableSecretError } from "../secrets.ts";
import { type SmtpSettings, sendMail } from "../smtp.ts";
import {
  type AttemptResult,
  attemptDelivery,
  type DeliveryFile,
  preparationFailed,
} from "../webhook/deliver.ts";
import { attemptEmailDelivery } from "../webhook/email.ts";
import type { PlaceholderValues } from "../webhook/template.ts";
import { type Ctx, retryDelaysMs, ServiceError } from "./context.ts";
import { getInvoiceFile, getInvoiceRow } from "./invoices.ts";
import { resolveSmtp, senderFor } from "./smtp.ts";

export function listDeliveries(
  c: Ctx,
  filter: {
    id?: string;
    webhookId?: string;
    invoiceId?: string;
    status?: string;
    limit?: number;
  },
) {
  const { db } = c;
  return db
    .select({
      id: deliveries.id,
      webhookId: deliveries.webhookId,
      invoiceId: deliveries.invoiceId,
      status: deliveries.status,
      attempts: deliveries.attempts,
      nextAttemptAt: deliveries.nextAttemptAt,
      responseStatus: deliveries.responseStatus,
      lastError: deliveries.lastError,
      lastErrorCode: deliveries.lastErrorCode,
      lastErrorParams: deliveries.lastErrorParams,
      lastErrorDetail: deliveries.lastErrorDetail,
      createdAt: deliveries.createdAt,
      deliveredAt: deliveries.deliveredAt,
      recipeId: invoices.recipeId,
      externalInvoiceId: invoices.invoiceId,
      date: invoices.date,
      /** Name des Kontos, damit die Liste „Amazon privat“ statt „amazon-de“ zeigt */
      accountName: accounts.name,
    })
    .from(deliveries)
    .innerJoin(invoices, eq(invoices.id, deliveries.invoiceId))
    .leftJoin(accounts, eq(accounts.id, invoices.accountId))
    .where(
      and(
        filter.id ? eq(deliveries.id, filter.id) : undefined,
        filter.webhookId ? eq(deliveries.webhookId, filter.webhookId) : undefined,
        filter.invoiceId ? eq(deliveries.invoiceId, filter.invoiceId) : undefined,
        filter.status
          ? eq(deliveries.status, filter.status as "pending" | "sent" | "failed")
          : undefined,
      ),
    )
    .orderBy(desc(deliveries.createdAt))
    .limit(filter.limit ?? 100)
    .all();
}

/** Gescheiterte oder wartende Zustellung sofort erneut versuchen. */
export async function retryDelivery(c: Ctx, id: string) {
  const { db, iso } = c;
  const row = db.select().from(deliveries).where(eq(deliveries.id, id)).get();
  if (!row) throw new ServiceError(404, "delivery_not_found", "Zustellung nicht gefunden");
  if (row.status === "sent")
    throw new ServiceError(409, "delivery_already_sent", "Schon zugestellt");
  db.update(deliveries)
    .set({ status: "pending", nextAttemptAt: iso() })
    .where(eq(deliveries.id, id))
    .run();
  await processDueDeliveries(c);
  // Neu gelesen über die Kennung, nicht aus den neuesten 100. Wurde sie währenddessen verworfen (Konto abgewählt oder
  // gelöscht, Ziel gelöscht), gibt es sie nicht mehr: 404, auch wenn für dasselbe Paar schon eine neue entstanden ist
  const after = listDeliveries(c, { id })[0];
  if (!after) throw new ServiceError(404, "delivery_not_found", "Zustellung nicht gefunden");
  return after;
}

type Target = typeof webhooks.$inferSelect;

type Attempt = (file: DeliveryFile, values: PlaceholderValues) => Promise<AttemptResult>;

/**
 * Bereitet einen Versuch je Art vor: Header entschlüsseln bzw. den SMTP-Zugang lesen (je Durchlauf einmal, `smtp`).
 * Was zurückkommt, ruft fetch bzw. den Versand ohne weiteres await auf; so liegt zwischen dem Neulesen der Zustellung
 * und dem Senden nichts, in dem sie verworfen werden könnte.
 */
async function prepareAttempt(
  c: Ctx,
  target: Target,
  smtp: () => Promise<SmtpSettings>,
): Promise<Attempt> {
  if (target.kind === "webhook") {
    const webhook = {
      url: target.url,
      headers: await c.cipher.decrypt(target.headersCiphertext),
      fileField: target.fileField,
      params: JSON.parse(target.params) as Record<string, string>,
    };
    return (file, values) => attemptDelivery(webhook, file, values, { fetch: c.options.fetch });
  }
  let settings: SmtpSettings;
  let from: string;
  try {
    settings = await smtp();
    from = senderFor(settings, target.emailFrom);
  } catch (error) {
    // Fehlt der Zugang, kann ihn jemand nachtragen: wie ein vorübergehender Fehler wiederholen
    const coded =
      error instanceof ServiceError || error instanceof UnreadableSecretError ? error : null;
    const result: AttemptResult = {
      outcome: "retry",
      status: null,
      error: (error as Error).message,
      ...(coded
        ? { messageCode: coded.messageCode, params: coded.params, detail: coded.detail }
        : {}),
    };
    return async () => result;
  }
  const send = c.options.sendMail ?? sendMail;
  const email = {
    from,
    to: target.emailTo ?? "",
    subject: target.emailSubject ?? "",
    text: target.emailText ?? "",
  };
  return (file, values) =>
    attemptEmailDelivery(email, file, values, (mail) => send(settings, mail));
}

async function placeholderValues(c: Ctx, invoiceRowId: string) {
  const { db, recipes } = c;
  const invoice = getInvoiceRow(c, invoiceRowId);
  const account = invoice.accountId
    ? db
        .select({ name: accounts.name })
        .from(accounts)
        .where(eq(accounts.id, invoice.accountId))
        .get()
    : undefined;
  const file = await getInvoiceFile(c, invoice.id);
  const values: PlaceholderValues = {
    recipe: invoice.recipeId,
    recipe_name: recipes.get(invoice.recipeId)?.recipe.name ?? invoice.recipeId,
    account: account?.name ?? "",
    invoice_id: invoice.invoiceId,
    date: invoice.date,
    title: invoice.title ?? "",
    filename: file.filename,
  };
  return { file, values };
}

function record(c: Ctx, delivery: typeof deliveries.$inferSelect, result: AttemptResult) {
  const { db, now, iso } = c;
  const attempts = delivery.attempts + 1;
  if (result.outcome === "sent") {
    db.update(deliveries)
      .set({
        status: "sent",
        attempts,
        responseStatus: result.status,
        lastError: null,
        lastErrorCode: null,
        lastErrorParams: null,
        lastErrorDetail: null,
        deliveredAt: iso(),
      })
      .where(eq(deliveries.id, delivery.id))
      .run();
    return;
  }
  const delay = retryDelaysMs[attempts - 1];
  const giveUp = result.outcome === "failed" || delay === undefined;
  db.update(deliveries)
    .set({
      status: giveUp ? "failed" : "pending",
      attempts,
      responseStatus: result.status,
      lastError: result.error,
      lastErrorCode: result.messageCode ?? null,
      lastErrorParams: result.messageCode ? (result.params ?? {}) : null,
      lastErrorDetail: result.detail ?? null,
      nextAttemptAt: giveUp
        ? delivery.nextAttemptAt
        : new Date(now().getTime() + delay).toISOString(),
    })
    .where(eq(deliveries.id, delivery.id))
    .run();
}

/** Die Zustellung, wenn es sie noch gibt und sie wartet und fällig ist; sonst undefined */
function stillDue(c: Ctx, id: string) {
  return c.db
    .select()
    .from(deliveries)
    .where(
      and(
        eq(deliveries.id, id),
        eq(deliveries.status, "pending"),
        lte(deliveries.nextAttemptAt, c.iso()),
      ),
    )
    .get();
}

/** Das Ziel, wie es gerade gespeichert ist; undefined, wenn es gelöscht wurde */
function currentTarget(c: Ctx, id: string) {
  return c.db.select().from(webhooks).where(eq(webhooks.id, id)).get();
}

/** Wie oft ein Versuch höchstens vorbereitet wird (die erste Vorbereitung mitgezählt), wenn sich das Ziel währenddessen
 * ändert; danach im nächsten Durchlauf */
const PREPARE_TRIES = 3;

/** Bereitet einen Versuch vor; was dabei scheitert, ist sein Ergebnis (#120) */
async function prepare(
  c: Ctx,
  listed: typeof deliveries.$inferSelect,
  target: Target,
  smtp: () => Promise<SmtpSettings>,
): Promise<() => Promise<AttemptResult>> {
  try {
    const { file, values } = await placeholderValues(c, listed.invoiceId);
    const attempt = await prepareAttempt(c, target, smtp);
    return () => attempt(file, values);
  } catch (error) {
    // Datei fehlt, Header lassen sich nicht entschlüsseln …: nur diese Zustellung scheitert
    const result = preparationFailed(error);
    return async () => result;
  }
}

/**
 * Ein Versuch für eine fällige Zustellung. Das Ziel wird unmittelbar davor gelesen (#120): Ausschalten wirkt nach dem
 * laufenden Versuch, geänderte Adresse, Header, Parameter oder E-Mail-Angaben ab dem nächsten. Ändert es sich
 * während der Vorbereitung (await), wird neu vorbereitet.
 */
async function deliverOne(
  c: Ctx,
  listed: typeof deliveries.$inferSelect,
  smtp: () => Promise<SmtpSettings>,
) {
  for (let tries = 0; tries < PREPARE_TRIES; tries++) {
    const target = currentTarget(c, listed.webhookId);
    if (!target?.enabled) return;
    const send = await prepare(c, listed, target, smtp);
    // Ab hier kein await bis zum Senden: Wurde die Zustellung inzwischen verworfen (Konto abgewählt oder gelöscht),
    // geht sie nicht raus
    const delivery = stillDue(c, listed.id);
    if (!delivery) return;
    // Während der Vorbereitung geändert, ausgeschaltet oder gelöscht: neu vorbereiten bzw. nichts senden
    if (JSON.stringify(currentTarget(c, listed.webhookId)) !== JSON.stringify(target)) continue;
    record(c, delivery, await send());
    return;
  }
}

/**
 * Arbeitet fällige Zustellungen ab; läuft höchstens einmal gleichzeitig. Ein Auslöser während eines Durchlaufs hängt
 * einen weiteren an. `state.delivering` ist immer der letzte angehängte; wer darauf wartet, bis er wieder leer ist,
 * wartet so auf alle (idle(), #120).
 */
export function processDueDeliveries(c: Ctx): Promise<void> {
  const previous = c.state.delivering;
  const run: Promise<void> = (async () => {
    // Scheitert der vorige, läuft dieser trotzdem; den Fehler bekommt, wer den vorigen ausgelöst hat
    if (previous) await previous.catch(() => {});
    await deliverDue(c);
  })();
  c.state.delivering = run;
  const clear = () => {
    if (c.state.delivering === run) c.state.delivering = null;
  };
  run.then(clear, clear);
  return run;
}

/**
 * Ein Durchlauf: bis zu 50 fällige Zustellungen eingeschalteter Ziele, nacheinander; der SMTP-Zugang wird einmal je
 * Durchlauf gelesen. Ausgeschaltete Ziele fallen vor dem Limit heraus, sonst verdrängen ihre wartenden die anderen.
 */
async function deliverDue(c: Ctx) {
  const { db, iso } = c;
  const due = db
    .select(getTableColumns(deliveries))
    .from(deliveries)
    .innerJoin(webhooks, eq(webhooks.id, deliveries.webhookId))
    .where(
      and(
        eq(deliveries.status, "pending"),
        lte(deliveries.nextAttemptAt, iso()),
        eq(webhooks.enabled, true),
      ),
    )
    .orderBy(asc(deliveries.nextAttemptAt))
    .limit(50)
    .all();
  let smtp: Promise<SmtpSettings> | null = null;
  const loadSmtp = () => {
    smtp ??= resolveSmtp(c);
    return smtp;
  };
  for (const listed of due) await deliverOne(c, listed, loadSmtp);
}
