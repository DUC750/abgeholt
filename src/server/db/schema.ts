import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

/** Ein Konto: ein Rezept mit dem Zugang des Nutzers (Browserprofil oder Token). */
export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  recipeId: text("recipe_id").notNull(),
  name: text("name").notNull(),
  /** Geheimnisse des Rezepts als AES-GCM-Chiffrat (secrets.ts), nie im Klartext. */
  secretsCiphertext: text("secrets_ciphertext"),
  /** Zugangsdaten: gespeichert (wie bisher, verschlüsselt) oder aus einer Vorlage in credential-sources/ */
  credentialMode: text("credential_mode").$type<"stored" | "source">().notNull().default("stored"),
  /** Kennung der Zugangsdaten-Vorlage bei Modus source; sonst leer */
  credentialTemplate: text("credential_template"),
  /** Vom Nutzer bestätigter Verweis für die Vorlage (Domain oder Eintrags-ID), kein Geheimnis */
  credentialRef: text("credential_ref"),
  /** Browser-Rezepte: Sitzung (Playwright storageState) als Chiffrat */
  sessionCiphertext: text("session_ciphertext"),
  sessionSavedAt: text("session_saved_at"),
  /**
   * Erster Tag, ab dem Rechnungen geholt werden (YYYY-MM-DD), beim Anlegen gewählt und danach fest: der erste Abruf
   * beginnt hier, spätere nie davor. null bei Konten von vor dieser Spalte.
   */
  startDate: text("start_date"),
  /**
   * Freigegeben für die Weitergabe (#84). Ein neues Konto hält seine Rechnungen bis einschließlich des ersten
   * erfolgreichen Abrufs zurück, bis jemand die Frage „An die Ziele senden?“ beantwortet; die erste Antwort setzt
   * das Merkmal endgültig. Konten von vor dieser Spalte sind freigegeben.
   */
  released: integer("released", { mode: "boolean" }).notNull().default(false),
  /** Wann die Desktop-Meldung zur Frage kam (#84); je Konto höchstens einmal, null: noch nicht gemeldet */
  questionNotifiedAt: text("question_notified_at"),
  createdAt: text("created_at").notNull().default(now),
});

/** Ein Abruf eines Kontos. */
export const runs = sqliteTable(
  "runs",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    recipeId: text("recipe_id").notNull(),
    recipeVersion: text("recipe_version").notNull(),
    status: text("status")
      .$type<"running" | "waiting" | "ok" | "failed" | "login_required">()
      .notNull(),
    since: text("since").notNull(),
    found: integer("found").notNull().default(0),
    downloaded: integer("downloaded").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    /** JSON: [{ step, message, invoiceId? }] */
    errors: text("errors").notNull().default("[]"),
    /** JSON: Protokollzeilen */
    log: text("log").notNull().default("[]"),
    startedAt: text("started_at").notNull().default(now),
    finishedAt: text("finished_at"),
    /**
     * Für das Standardfenster gilt die Lückenregel (service/run-window.ts). false bei Läufen von vor ihr: Die zählen
     * wie damals jeder, damit nach dem Update nicht ungefragt Älteres geholt und zugestellt wird.
     */
    gapRule: integer("gap_rule", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [index("runs_account_idx").on(t.accountId, t.startedAt)],
);

/** Eine abgeholte Rechnung; Rezept + Rechnungs-ID gibt es nur einmal. */
export const invoices = sqliteTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    recipeId: text("recipe_id").notNull(),
    accountId: text("account_id").references(() => accounts.id, { onDelete: "set null" }),
    runId: text("run_id"),
    invoiceId: text("invoice_id").notNull(),
    date: text("date").notNull(),
    total: integer("total"),
    currency: text("currency"),
    title: text("title"),
    /** Dokumentenart: Rechnung (`invoice`) oder eine vom Rezept deklarierte Art */
    documentKind: text("document_kind").notNull().default("invoice"),
    /** Dateiformat */
    kind: text("kind").$type<"pdf" | "xml" | "csv">().notNull(),
    /** Pfad relativ zum Datenordner */
    path: text("path").notNull(),
    sha256: text("sha256").notNull(),
    size: integer("size").notNull(),
    originalFilename: text("original_filename"),
    fetchedAt: text("fetched_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("invoices_recipe_invoice_uq").on(t.recipeId, t.invoiceId),
    index("invoices_date_idx").on(t.date),
  ],
);

/**
 * Ziel der Weitergabe, zwei Arten: Datei-Webhook (wie die Webhook-Aktion von Paperless-ngx) oder E-Mail an eine
 * Adresse. Die Felder der jeweils anderen Art bleiben leer; den SMTP-Zugang hält die Einstellung `smtp`, nie das Ziel.
 */
export const webhooks = sqliteTable("webhooks", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind").$type<"webhook" | "email">().notNull().default("webhook"),
  /** Webhook: Adresse mit Platzhaltern; bei E-Mail leer */
  url: text("url").notNull(),
  /** JSON: { Name: Wert } mit Platzhaltern; als Chiffrat, da oft ein Token darin steht */
  headersCiphertext: text("headers_ciphertext"),
  /** Name des Datei-Felds im multipart-Formular */
  fileField: text("file_field").notNull().default("file"),
  /** JSON: { Name: Wert } mit Platzhaltern */
  params: text("params").notNull().default("{}"),
  /** E-Mail: Empfängeradresse */
  emailTo: text("email_to"),
  /** E-Mail: Betreff und Text mit Platzhaltern */
  emailSubject: text("email_subject"),
  emailText: text("email_text"),
  /** E-Mail: abweichender Absender; leer heißt die Adresse des SMTP-Zugangs */
  emailFrom: text("email_from"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  /**
   * Bekommt Rechnungen aller Konten, auch künftiger und solcher ohne Konto. Sonst nur die der Konten in
   * webhookAccounts; keine Zeile dort heißt: das Ziel bekommt nichts.
   */
  allAccounts: integer("all_accounts", { mode: "boolean" }).notNull().default(true),
  /** Kennung der Ziel-Vorlage (targets/<kennung>/), aus der das Ziel entstand; sonst leer. Nur zur Auskunft */
  template: text("template"),
  createdAt: text("created_at").notNull().default(now),
});

/** Auswahl der Konten eines Ziels, das nicht „alle Konten“ bekommt; je Paar eine Zeile. */
export const webhookAccounts = sqliteTable(
  "webhook_accounts",
  {
    webhookId: text("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.webhookId, t.accountId] }),
    index("webhook_accounts_account_idx").on(t.accountId),
  ],
);

/** Dokumentenarten, die ein Ziel bekommt; je Paar eine Zeile. Leer: das Ziel bekommt nichts. */
export const webhookDocumentKinds = sqliteTable(
  "webhook_document_kinds",
  {
    webhookId: text("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    documentKind: text("document_kind").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.webhookId, t.documentKind] }),
    index("webhook_document_kinds_kind_idx").on(t.documentKind),
  ],
);

/** Zustellung einer Rechnung an ein Ziel (Webhook oder E-Mail), mit Wiederholung. */
export const deliveries = sqliteTable(
  "deliveries",
  {
    id: text("id").primaryKey(),
    webhookId: text("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    status: text("status").$type<"pending" | "sent" | "failed">().notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: text("next_attempt_at").notNull().default(now),
    /** HTTP-Status beim Webhook, SMTP-Antwortcode bei E-Mail */
    responseStatus: integer("response_status"),
    /** Deutsche Meldung des letzten Fehlers, für API, MCP und Einträge von vor Issue #80 */
    lastError: text("last_error"),
    /** Code der Meldung (service/error-codes.ts), den die Oberfläche übersetzt; leer bei älteren Einträgen */
    lastErrorCode: text("last_error_code"),
    /** Die in die Meldung eingesetzten Werte, etwa der HTTP-Status */
    lastErrorParams: text("last_error_params", { mode: "json" }).$type<
      Record<string, string | number>
    >(),
    /** Rohe Antwort des Ziels */
    lastErrorDetail: text("last_error_detail"),
    createdAt: text("created_at").notNull().default(now),
    deliveredAt: text("delivered_at"),
  },
  (t) => [
    uniqueIndex("deliveries_webhook_invoice_uq").on(t.webhookId, t.invoiceId),
    index("deliveries_due_idx").on(t.status, t.nextAttemptAt),
    index("deliveries_invoice_idx").on(t.invoiceId),
  ],
);

/** Einstellungen der App, je Schlüssel ein Chiffrat (etwa das Postfach für Einmalcodes). */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  valueCiphertext: text("value_ciphertext").notNull(),
  updatedAt: text("updated_at").notNull().default(now),
});
