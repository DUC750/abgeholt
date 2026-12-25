/** Schemas und Bausteine der REST-API (OpenAPI über Zod). */
import { z } from "@hono/zod-openapi";

export {
  Webhook,
  WebhookAccountSet,
  WebhookCreate,
  WebhookUpdate,
} from "./target-schemas.ts";

/** Die in eine Meldung eingesetzten Werte (Issue #80) */
const messageParams = z.record(z.string(), z.union([z.string(), z.number()]));

const ErrorBody = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      /** Code der Meldung, den die Oberfläche übersetzt (service/error-codes.ts) */
      messageCode: z.string().optional(),
      params: messageParams.optional(),
      /** Rohe Antwort eines fremden Systems */
      detail: z.string().optional(),
    }),
  })
  .openapi("Error");

const RunError = z.object({
  step: z.string(),
  message: z.string(),
  invoiceId: z.string().optional(),
  messageCode: z
    .string()
    .optional()
    .describe("Code der Meldung (service/error-codes.ts), den die Oberfläche übersetzt"),
});
export const Run = z
  .object({
    id: z.string(),
    accountId: z.string(),
    recipeId: z.string(),
    recipeVersion: z.string(),
    status: z.enum(["running", "waiting", "ok", "failed", "login_required"]),
    since: z.string(),
    found: z.number().int(),
    downloaded: z.number().int(),
    skipped: z.number().int(),
    errors: z.array(RunError),
    log: z.array(z.string()),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
    prompt: z
      .object({ id: z.string(), kind: z.enum(["code"]), label: z.string() })
      .nullable()
      .describe("Offene Frage an den Nutzer, solange der Status waiting ist"),
  })
  .openapi("Run");

export const Recipe = z
  .object({
    id: z.string(),
    name: z.string(),
    version: z.string(),
    kind: z.enum(["api", "browser"]),
    secrets: z.array(z.object({ name: z.string(), label: z.string() })),
    documentKinds: z
      .array(
        z.object({
          id: z.string(),
          label: z.object({ de: z.string(), en: z.string() }),
        }),
      )
      .describe("Zusätzliche Dokumentarten neben Rechnungen (`invoice`), mit Anzeigename de/en"),
    autoLogin: z.boolean().describe("Kann sich mit hinterlegten Zugangsdaten selbst anmelden"),
    readme: z.string().nullable(),
    origin: z
      .enum(["builtin", "own"])
      .describe("own: im Datenordner, überdeckt ein eingebautes gleicher Kennung"),
    hosts: z.array(z.string()).describe("Domains, die das Rezept aufruft (Angabe, keine Sperre)"),
    country: z
      .string()
      .nullable()
      .describe(
        "Land aus dem Ordner (recipes/<land>/), etwa de oder uk; null für ein globales Rezept",
      ),
  })
  .openapi("Recipe");

export const Account = z
  .object({
    id: z.string(),
    recipeId: z.string(),
    name: z.string(),
    secretNames: z.array(z.string()),
    secretsUnreadable: z
      .boolean()
      .describe("Geheimnisse nicht lesbar (secret.key fehlt oder passt nicht): neu hinterlegen"),
    sessionUnreadable: z.boolean().describe("Sitzung nicht lesbar: neu anmelden"),
    credentialMode: z
      .enum(["stored", "source"])
      .describe(
        "Zugangsdaten im Konto gespeichert oder aus einer Vorlage (credential-sources/) geholt",
      ),
    credentialTemplate: z
      .string()
      .nullable()
      .describe("Kennung der Zugangsdaten-Vorlage bei credentialMode source; sonst null"),
    credentialRef: z
      .string()
      .nullable()
      .describe(
        "Vom Nutzer bestätigter Verweis für die Vorlage (Domain oder Eintrags-ID), kein Geheimnis",
      ),
    sessionSavedAt: z.string().nullable(),
    startDate: z
      .string()
      .nullable()
      .describe(
        "Erster Tag, ab dem Abrufe ohne since Rechnungen holen (YYYY-MM-DD); null: ein Jahr vor dem ersten Abruf",
      ),
    login: z
      .object({
        status: z.enum(["open", "ok", "cancelled", "timeout", "failed"]),
        message: z
          .string()
          .nullable()
          .describe("Deutsche Meldung, wenn die Anmeldung nicht klappte"),
        messageCode: z
          .string()
          .nullable()
          .describe("Code der Meldung (service/error-codes.ts), den die Oberfläche übersetzt"),
        params: messageParams.describe("Die in die Meldung eingesetzten Werte"),
        detail: z.string().nullable().describe("Rohe Meldung eines anderen Fehlers"),
      })
      .nullable()
      .describe("Stand des Login-Fensters seit dem Start der App"),
    createdAt: z.string(),
    lastRun: Run.nullable(),
    heldInvoices: z
      .object({
        count: z.number().int().describe("Zurückgehaltene Rechnungen"),
        targets: z
          .array(z.object({ id: z.string(), name: z.string() }))
          .describe("Eingeschaltete Ziele, die das Konto jetzt bekommen; an sie geht „send: true“"),
      })
      .nullable()
      .describe(
        "Offene Frage eines neuen Kontos „N Rechnungen abgeholt. An <Ziele> senden?“; beantworten mit POST /accounts/{id}/release. null: keine Frage",
      ),
  })
  .openapi("Account");

const secrets = z
  .record(z.string(), z.string().max(4000))
  .optional()
  .describe(
    "Geheimnisse des Rezepts und Zugangsdaten (login.username, login.password, login.totp); leer behält, - löscht. Bei credentialMode source werden login.* nicht gespeichert",
  );
const credentialSource = {
  credentialMode: z
    .enum(["stored", "source"])
    .optional()
    .describe(
      "stored: Zugangsdaten verschlüsselt am Konto (wie bisher). source: Vorlage und Verweis, kein Befehl und keine Zugangsdaten am Konto",
    ),
  credentialTemplate: z
    .string()
    .max(100)
    .optional()
    .describe("Kennung einer Vorlage aus GET /credential-sources (nur bei credentialMode source)"),
  credentialRef: z
    .string()
    .max(200)
    .optional()
    .describe(
      "Vom Nutzer bestätigter Verweis für die Vorlage, etwa Domain oder Eintrags-ID; nur Buchstaben, Ziffern und . _ : -, nicht mit -, höchstens 200 Zeichen",
    ),
};
export const AccountCreate = z
  .object({
    recipeId: z.string(),
    name: z.string().min(1).max(100),
    secrets,
    ...credentialSource,
    startDate: z
      .string()
      .date()
      .optional()
      .describe(
        "Erster Tag, ab dem Rechnungen geholt werden (YYYY-MM-DD); später nicht änderbar. Ohne: ein Jahr vor dem ersten Abruf",
      ),
  })
  .strict()
  .openapi("AccountCreate");
export const AccountUpdate = z
  .object({
    name: z.string().min(1).max(100).optional(),
    secrets,
    ...credentialSource,
  })
  .strict()
  .openapi("AccountUpdate");

const Delivery = z.object({
  id: z.string(),
  webhookId: z.string(),
  status: z.enum(["pending", "sent", "failed"]),
  attempts: z.number().int(),
  responseStatus: z.number().int().nullable(),
  lastError: z.string().nullable().describe("Deutsche Meldung des letzten Fehlers"),
  lastErrorCode: z
    .string()
    .nullable()
    .describe(
      "Code der Meldung (service/error-codes.ts), den die Oberfläche übersetzt; null bei Einträgen von vor dem Code",
    ),
  lastErrorParams: messageParams.nullable().describe("Die in die Meldung eingesetzten Werte"),
  lastErrorDetail: z
    .string()
    .nullable()
    .describe(
      "Kann Einzelheiten zum Fehler enthalten, etwa die rohe Antwort des Ziels; sonst null",
    ),
});

export const Invoice = z
  .object({
    id: z.string(),
    recipeId: z.string(),
    accountId: z.string().nullable(),
    runId: z.string().nullable(),
    invoiceId: z.string(),
    date: z.string(),
    total: z.number().int().nullable(),
    currency: z.string().nullable(),
    title: z.string().nullable(),
    documentKind: z
      .string()
      .describe("Art des Dokuments: `invoice` oder eine vom Rezept deklarierte Art"),
    kind: z.enum(["pdf", "xml", "csv"]).describe("Dateiformat"),
    sha256: z.string(),
    size: z.number().int(),
    originalFilename: z.string().nullable(),
    fetchedAt: z.string(),
    deliveries: z.array(Delivery),
  })
  .openapi("Invoice");

const localized = z.object({ de: z.string(), en: z.string() });
/** Ziel-Vorlage aus targets/<id>/target.json; enthält nie Zugangsdaten, nur die Felder, die man eingibt */
export const TargetTemplate = z
  .object({
    id: z.string(),
    name: z.string(),
    kind: z.enum(["webhook"]),
    description: localized,
    fields: z.array(
      z.object({
        name: z.string(),
        type: z.enum(["url", "secret", "text"]),
        label: localized,
        hint: localized.optional(),
        example: z.string().optional(),
      }),
    ),
    webhook: z.object({
      url: z.string(),
      headers: z.record(z.string(), z.string()).optional(),
      fileField: z.string(),
      params: z.record(z.string(), z.string()).optional(),
    }),
    readme: z.string().nullable(),
  })
  .openapi("TargetTemplate");

export const DeliveryListItem = Delivery.extend({
  invoiceId: z.string(),
  nextAttemptAt: z.string(),
  createdAt: z.string(),
  deliveredAt: z.string().nullable(),
  recipeId: z.string(),
  externalInvoiceId: z.string(),
  date: z.string(),
  accountName: z.string().nullable(),
}).openapi("Delivery");

export const idParam = z.object({ id: z.string().openapi({ param: { name: "id", in: "path" } }) });
export const json = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
export const errors = {
  400: json(ErrorBody, "Eingabe ungültig"),
  404: json(ErrorBody, "Nicht gefunden"),
  409: json(ErrorBody, "Konflikt"),
  415: json(ErrorBody, "Content-Type nicht application/json"),
};
export const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
