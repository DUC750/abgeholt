/**
 * Ziele der Weitergabe, zwei Arten in einer Tabelle: Datei-Webhook und E-Mail an eine Adresse. Beide reiht dasselbe
 * enqueueDeliveries ein; die Zustellung steht in deliveries.ts. Teil von createService (../service.ts).
 */
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { accounts, deliveries, invoices, webhooks } from "../db/schema.ts";
import { isAddress } from "../smtp.ts";
import { unknownPlaceholders } from "../webhook/template.ts";
import { type WebhookUrlProblem, webhookUrlProblem } from "../webhook/url.ts";
import { type Ctx, ServiceError } from "./context.ts";
import { processDueDeliveries } from "./deliveries.ts";
import {
  type AccountSelection,
  accountRemoved,
  checkSelection,
  discardOpenDeliveries,
  invoicesFor,
  openDeliveriesFor,
  saveSelection,
  selectionOf,
  targetsFor,
  toggled,
  writeSelection,
} from "./target-accounts.ts";
import { changedOnly } from "./target-changes.ts";
import { checkKinds, kindsOf, kindsRemoved, writeKinds } from "./target-kinds.ts";

type WebhookFields = {
  url: string;
  headers?: Record<string, string>;
  fileField?: string;
  params?: Record<string, string>;
};
type EmailFields = { to: string; subject: string; text?: string; from?: string };

export type TargetInput = {
  name: string;
  enabled?: boolean;
  template?: string;
  /** Ohne Angabe „alle Konten“ */
  accounts?: AccountSelection;
  /** Dokumentenarten; ohne Angabe nur Rechnungen (`invoice`) */
  documentKinds?: string[];
} & (({ kind?: "webhook" } & WebhookFields) | ({ kind: "email" } & EmailFields));
type TargetFields = { name?: string; enabled?: boolean } & Partial<WebhookFields> &
  Partial<EmailFields>;
type TargetUpdate = TargetFields & {
  accounts?: AccountSelection;
  /** Ohne Angabe bleibt die Auswahl der Dokumentenarten unverändert */
  documentKinds?: string[];
  /** Bestätigt, dass offene Zustellungen nicht mehr ausgewählter Konten oder Arten verworfen werden */
  discardOpen?: boolean;
};

const WEBHOOK_FIELDS = ["url", "headers", "fileField", "params"] as const;
const EMAIL_FIELDS = ["to", "subject", "text", "from"] as const;

function rejectPlaceholders(texts: string[]) {
  const unknown = [...new Set(texts.flatMap(unknownPlaceholders))];
  if (unknown.length > 0) {
    const placeholders = unknown.map((u) => `{{${u}}}`).join(", ");
    throw new ServiceError(
      400,
      "webhook_unknown_placeholders",
      `Unbekannte Platzhalter: ${placeholders}`,
      { params: { placeholders } },
    );
  }
}

/** Felder der anderen Art bedeuten nichts und werden abgelehnt, statt still zu entfallen. */
function rejectForeign(kind: "webhook" | "email", input: object) {
  const foreign = (kind === "email" ? WEBHOOK_FIELDS : EMAIL_FIELDS).filter((f) => f in input);
  if (foreign.length > 0) {
    const label = kind === "email" ? "E-Mail-Ziel" : "Webhook";
    const fields = foreign.join(", ");
    throw new ServiceError(
      400,
      "target_field_not_applicable",
      `Gilt nicht für ein ${label}: ${fields}`,
      {
        params: { kind, fields },
      },
    );
  }
}

const urlMessages: Record<WebhookUrlProblem, string> = {
  webhook_url_invalid: "URL ist ungültig",
  webhook_url_protocol: "URL muss mit http:// oder https:// beginnen",
  webhook_url_userinfo: "URL darf keine Zugangsdaten (@) enthalten",
  webhook_url_placeholder_host: "Host der URL darf keinen Platzhalter enthalten",
};

function validateWebhook(input: Partial<WebhookFields>) {
  rejectPlaceholders([
    input.url ?? "",
    ...Object.values(input.headers ?? {}),
    ...Object.values(input.params ?? {}),
  ]);
  if (input.url !== undefined) {
    const problem = webhookUrlProblem(input.url);
    if (problem) throw new ServiceError(400, problem, urlMessages[problem]);
  }
}

function validateEmail(input: Partial<EmailFields>) {
  if (input.to !== undefined && !isAddress(input.to.trim())) {
    throw new ServiceError(400, "email_to_invalid", "Empfänger ist keine E-Mail-Adresse");
  }
  if (input.subject !== undefined && !input.subject.trim()) {
    throw new ServiceError(400, "email_subject_missing", "Betreff fehlt");
  }
  if (input.from?.trim() && !isAddress(input.from.trim())) {
    throw new ServiceError(400, "email_from_invalid", "Absender ist keine E-Mail-Adresse");
  }
  rejectPlaceholders([input.subject ?? "", input.text ?? ""]);
}

/** Die Vorlage, aus der ein Ziel entsteht, muss es geben und von derselben Art sein. */
function checkTemplate(c: Ctx, kind: "webhook" | "email", id: string | undefined) {
  if (id === undefined) return null;
  const template = (c.options.targetTemplates ?? []).find((t) => t.id === id);
  if (!template || template.kind !== kind)
    throw new ServiceError(400, "target_template_unknown", `Unbekannte Ziel-Vorlage: ${id}`, {
      params: { id },
    });
  return id;
}

export function listTargetTemplates(c: Ctx) {
  return c.options.targetTemplates ?? [];
}

function validate(kind: "webhook" | "email", input: TargetFields) {
  rejectForeign(kind, input);
  if (kind === "email") validateEmail(input);
  else validateWebhook(input);
}

async function webhookView(c: Ctx, row: typeof webhooks.$inferSelect) {
  const { db, cipher } = c;
  const counts = db
    .select({ status: deliveries.status, n: sql<number>`count(*)` })
    .from(deliveries)
    .where(eq(deliveries.webhookId, row.id))
    .groupBy(deliveries.status)
    .all();
  const common = {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    template: row.template,
    accounts: selectionOf(c.db, row),
    documentKinds: kindsOf(c.db, row),
    createdAt: row.createdAt,
    deliveries: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>,
  };
  if (row.kind === "email") {
    return {
      ...common,
      kind: "email" as const,
      to: row.emailTo ?? "",
      subject: row.emailSubject ?? "",
      text: row.emailText ?? "",
      from: row.emailFrom ?? "",
    };
  }
  const headers = await cipher.decrypt(row.headersCiphertext);
  return {
    ...common,
    kind: "webhook" as const,
    url: row.url,
    /** Header-Namen; die Werte (oft ein Token) gibt die API nie heraus. */
    headerNames: Object.keys(headers),
    fileField: row.fileField,
    params: JSON.parse(row.params) as Record<string, string>,
  };
}

export async function listWebhooks(c: Ctx) {
  const { db } = c;
  return Promise.all(
    db
      .select()
      .from(webhooks)
      .orderBy(asc(webhooks.name))
      .all()
      .map((row) => webhookView(c, row)),
  );
}

function rowOrThrow(c: Ctx, id: string) {
  const row = c.db.select().from(webhooks).where(eq(webhooks.id, id)).get();
  if (!row) throw new ServiceError(404, "target_not_found", "Ziel nicht gefunden");
  return row;
}

export async function getWebhook(c: Ctx, id: string) {
  return webhookView(c, rowOrThrow(c, id));
}

export async function createWebhook(c: Ctx, input: TargetInput) {
  const { db, cipher } = c;
  const kind = input.kind ?? "webhook";
  const { kind: _, name, enabled, template, accounts: selection, documentKinds, ...fields } = input;
  validate(kind, fields);
  const kinds = checkKinds(documentKinds ?? ["invoice"]);
  const id = crypto.randomUUID();
  const common = {
    id,
    name,
    kind,
    enabled: enabled ?? true,
    template: checkTemplate(c, kind, template),
  };
  const values: typeof webhooks.$inferInsert =
    input.kind === "email"
      ? {
          ...common,
          url: "",
          emailTo: input.to.trim(),
          emailSubject: input.subject,
          emailText: input.text ?? "",
          emailFrom: input.from?.trim() || null,
        }
      : {
          ...common,
          url: input.url,
          headersCiphertext: await cipher.encrypt(input.headers ?? {}),
          fileField: input.fileField || "file",
          params: JSON.stringify(input.params ?? {}),
        };
  db.transaction((tx) => {
    tx.insert(webhooks).values(values).run();
    saveSelection(tx, id, checkSelection(tx, selection ?? "all"), false);
    writeKinds(tx, id, kinds);
  });
  return getWebhook(c, id);
}

/** Die Felder einer Änderung als Spalten; Header-Werte: leer behält den gespeicherten (die UI kennt ihn nicht) */
async function patchFor(c: Ctx, row: typeof webhooks.$inferSelect, input: TargetFields) {
  const patch: Partial<typeof webhooks.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.enabled !== undefined) patch.enabled = input.enabled;
  if (input.url !== undefined) patch.url = input.url;
  if (input.fileField !== undefined) patch.fileField = input.fileField || "file";
  if (input.params !== undefined) patch.params = JSON.stringify(input.params);
  if (input.to !== undefined) patch.emailTo = input.to.trim();
  if (input.subject !== undefined) patch.emailSubject = input.subject;
  if (input.text !== undefined) patch.emailText = input.text;
  if (input.from !== undefined) patch.emailFrom = input.from.trim() || null;
  if (input.headers !== undefined) {
    // Fehlende Namen entfallen
    const current = await c.cipher.decrypt(row.headersCiphertext);
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.headers)) {
      const value = v || current[k];
      if (value) next[k] = value;
    }
    patch.headersCiphertext = await c.cipher.encrypt(next);
  }
  return patch;
}

export async function updateWebhook(c: Ctx, id: string, input: TargetUpdate) {
  const row = rowOrThrow(c, id);
  const { accounts: selection, documentKinds, discardOpen, ...fields } = input;
  // Felder der anderen Art zählen alle, der Inhalt nur, soweit er sich ändert
  rejectForeign(row.kind, fields);
  const headers = fields.headers ? await c.cipher.decrypt(row.headersCiphertext) : {};
  validate(row.kind, changedOnly(row, headers, fields));
  const patch = await patchFor(c, row, fields);
  const kinds = documentKinds !== undefined ? checkKinds(documentKinds) : undefined;
  // Eine Transaktion: lehnt die Änderung der Auswahlen ab (409), bleiben auch die übrigen Felder, wie sie waren
  c.db.transaction((tx) => {
    // Während des Verschlüsselns (await) kann das Ziel gelöscht worden sein: 404 statt Fremdschlüssel-Fehler
    const current = rowOrThrow(c, id);
    const nextSelection = selection !== undefined ? checkSelection(tx, selection) : undefined;
    if (nextSelection !== undefined || kinds !== undefined) {
      const removed = or(
        nextSelection !== undefined
          ? accountRemoved(selectionOf(tx, current), nextSelection)
          : undefined,
        kinds !== undefined ? kindsRemoved(kindsOf(tx, current), kinds) : undefined,
      );
      discardOpenDeliveries(tx, openDeliveriesFor(id, removed), discardOpen ?? false);
      if (nextSelection !== undefined) writeSelection(tx, id, nextSelection);
      if (kinds !== undefined) writeKinds(tx, id, kinds);
    }
    if (Object.keys(patch).length > 0)
      tx.update(webhooks).set(patch).where(eq(webhooks.id, id)).run();
  });
  return getWebhook(c, id);
}

/** Ein Konto an einem Ziel an- oder abhaken (Haken in der Kontenliste); sonst wie updateWebhook mit `accounts` */
export async function setWebhookAccount(
  c: Ctx,
  id: string,
  accountId: string,
  input: { selected: boolean; discardOpen?: boolean },
) {
  const row = rowOrThrow(c, id);
  const known = c.db.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!known)
    throw new ServiceError(400, "target_account_unknown", `Unbekanntes Konto: ${accountId}`, {
      params: { id: accountId },
    });
  c.db.transaction((tx) => {
    const next = checkSelection(tx, toggled(c, selectionOf(tx, row), accountId, input.selected));
    saveSelection(tx, id, next, input.discardOpen ?? false);
  });
  return getWebhook(c, id);
}

export function deleteWebhook(c: Ctx, id: string) {
  const { db } = c;
  const deleted = db
    .delete(webhooks)
    .where(eq(webhooks.id, id))
    .returning({ id: webhooks.id })
    .all();
  if (deleted.length === 0) throw new ServiceError(404, "target_not_found", "Ziel nicht gefunden");
}

/**
 * Neues Dokument: eine Zustellung je eingeschaltetem Ziel, gleich welcher Art, das Konto und Dokumentenart bekommt
 * („alle Konten“ oder in der Auswahl). Ein Dokument ohne Konto geht nur an Ziele mit „alle Konten“.
 */
export function enqueueDeliveries(c: Ctx, tx: Pick<Db, "select" | "insert">, invoiceRowId: string) {
  const { iso } = c;
  const invoice = tx
    .select({ accountId: invoices.accountId, documentKind: invoices.documentKind })
    .from(invoices)
    .where(eq(invoices.id, invoiceRowId))
    .get();
  const targets = tx
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(
      and(
        eq(webhooks.enabled, true),
        targetsFor(invoice?.accountId ?? null, invoice?.documentKind ?? "invoice"),
      ),
    )
    .all();
  for (const target of targets) {
    tx.insert(deliveries)
      .values({
        id: crypto.randomUUID(),
        webhookId: target.id,
        invoiceId: invoiceRowId,
        nextAttemptAt: iso(),
      })
      .onConflictDoNothing()
      .run();
  }
}

/** Wie viele schon vorhandene Dokumente „Vorhandene senden“ an dieses Ziel schicken würde (Konten und Arten). */
export function countExisting(c: Ctx, webhookId: string) {
  const target = rowOrThrow(c, webhookId);
  const row = c.db
    .select({ n: sql<number>`count(*)` })
    .from(invoices)
    .where(
      and(
        invoicesFor(target),
        sql`not exists (select 1 from ${deliveries} where ${deliveries.invoiceId} = ${invoices.id} and ${deliveries.webhookId} = ${webhookId})`,
      ),
    )
    .get();
  return { count: row?.n ?? 0 };
}

/** Schickt schon vorhandene Dokumente der ausgewählten Konten und Arten an ein Ziel (etwa nach dem Anlegen). */
export function sendExisting(c: Ctx, webhookId: string) {
  const { db, iso } = c;
  const target = rowOrThrow(c, webhookId);
  const all = db.select({ id: invoices.id }).from(invoices).where(invoicesFor(target)).all();
  let queued = 0;
  for (const invoice of all) {
    const result = db
      .insert(deliveries)
      .values({ id: crypto.randomUUID(), webhookId, invoiceId: invoice.id, nextAttemptAt: iso() })
      .onConflictDoNothing()
      .returning({ id: deliveries.id })
      .all();
    queued += result.length;
  }
  void processDueDeliveries(c).catch(console.error);
  return { queued };
}
