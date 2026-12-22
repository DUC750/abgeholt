/** Schemas und Bausteine der REST-API (OpenAPI über Zod). */
import { z } from "@hono/zod-openapi";
import { AUTOMATIC_LOGIN_METHODS, WINDOW_LOGIN_METHODS } from "../../recipe/login-methods.ts";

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

const loginMethod = z.enum([...AUTOMATIC_LOGIN_METHODS, ...WINDOW_LOGIN_METHODS]);

export const Recipe = z
  .object({
    id: z.string(),
    name: z.string(),
    version: z.string(),
    kind: z.enum(["api", "browser"]),
    secrets: z.array(z.object({ name: z.string(), label: z.string() })),
    autoLogin: z.boolean().describe("Kann sich mit hinterlegten Zugangsdaten selbst anmelden"),
    loginMethods: z
      .array(z.object({ method: loginMethod, mode: z.enum(["auto", "window"]) }))
      .describe(
        "Anmeldewege des Portals in der Reihenfolge des Rezepts; auto: Abgeholt meldet sich selbst an, window: nur im Login-Fenster. Leer: Das Rezept nennt keine",
      ),
    defaultLoginMethod: loginMethod
      .nullable()
      .describe("Weg eines Kontos, an dem keiner gewählt ist; null, wenn das Rezept keine nennt"),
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
    loginMethod: loginMethod
      .nullable()
      .describe("Gewählter Anmeldeweg; null: nie gewählt, dann gilt die Vorgabe des Rezepts"),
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
const accountLogin = {
  loginMethod: loginMethod
    .optional()
    .describe(
      "Anmeldeweg aus loginMethods des Rezepts. Ohne Wahl gilt password, wenn das Rezept es automatisch kann, sonst der erste automatische Weg",
    ),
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
    ...accountLogin,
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
    ...accountLogin,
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
    kind: z.enum(["pdf", "xml"]),
    sha256: z.string(),
    size: z.number().int(),
    originalFilename: z.string().nullable(),
    fetchedAt: z.string(),
    deliveries: z.array(Delivery),
  })
  .openapi("Invoice");

const stringMap = z.record(z.string().min(1).max(200), z.string().max(2000));
/** Welche Konten ein Ziel bekommt (#64) */
const accountSelection = z
  .union([z.literal("all"), z.array(z.string().min(1).max(100)).max(1000)])
  .describe(
    "„all“: Rechnungen aller Konten, auch künftiger und solcher ohne Konto. Sonst die Kennungen der Konten, deren Rechnungen das Ziel bekommt; eine leere Liste heißt nichts. Eine Liste bleibt eine Liste, auch wenn sie jedes Konto nennt",
  );
const targetCommon = {
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  createdAt: z.string(),
  deliveries: z.record(z.string(), z.number().int()),
  template: z
    .string()
    .nullable()
    .describe("Kennung der Ziel-Vorlage, aus der das Ziel entstand; nur zur Auskunft"),
  accounts: accountSelection,
};
/** Ziel der Weitergabe: Datei-Webhook oder E-Mail an eine Adresse (Feld `kind`) */
export const Webhook = z
  .discriminatedUnion("kind", [
    z.object({
      ...targetCommon,
      kind: z.literal("webhook"),
      url: z.string(),
      headerNames: z.array(z.string()),
      fileField: z.string(),
      params: stringMap,
    }),
    z.object({
      ...targetCommon,
      kind: z.literal("email"),
      to: z.string(),
      subject: z.string(),
      text: z.string(),
      /** Abweichender Absender; leer heißt die Adresse des SMTP-Zugangs */
      from: z.string(),
    }),
  ])
  .openapi("Webhook");
const webhookFields = {
  url: z.string().min(1).max(2000),
  headers: stringMap.optional(),
  fileField: z.string().max(100).optional(),
  params: stringMap.optional(),
};
const emailFields = {
  to: z.string().min(3).max(320),
  subject: z.string().min(1).max(500),
  text: z.string().max(5000).optional(),
  from: z.string().max(320).optional(),
};
const createCommon = {
  name: z.string().min(1).max(100),
  enabled: z.boolean().optional(),
  accounts: accountSelection
    .optional()
    .describe(
      "Konten, deren Rechnungen das Ziel bekommt; ohne Angabe „all“. Unbekannte oder doppelte Kennungen: 400",
    ),
};
/** Nur beim Anlegen: aus welcher Ziel-Vorlage das Ziel entstand (GET /target-templates) */
const fromTemplate = {
  template: z.string().max(100).optional().describe("Kennung einer Ziel-Vorlage gleicher Art"),
};
/** Ohne `kind` ein Webhook (wie vor dem E-Mail-Ziel) */
export const WebhookCreate = z
  .union([
    z
      .object({ ...createCommon, ...fromTemplate, kind: z.literal("email"), ...emailFields })
      .strict()
      .openapi("EmailTargetCreate"),
    z
      .object({
        ...createCommon,
        ...fromTemplate,
        kind: z.literal("webhook").optional(),
        ...webhookFields,
      })
      .strict()
      .openapi("WebhookTargetCreate"),
  ])
  .openapi("WebhookCreate");
/** Die Art bleibt; Felder der anderen Art lehnt der Dienst ab */
const discardOpen = z
  .boolean()
  .optional()
  .describe(
    "Bestätigt, dass wartende und gescheiterte Zustellungen von Rechnungen, die das Ziel nach der neuen Auswahl nicht mehr bekommt, verworfen werden. Ohne: 409 mit params.count (Anzahl) und params.withoutAccount (davon Zustellungen von Rechnungen ohne Konto), und nichts ändert sich",
  );
export const WebhookUpdate = z
  .object({
    ...createCommon,
    ...webhookFields,
    ...emailFields,
    accounts: accountSelection
      .optional()
      .describe(
        "Neue Auswahl der Konten; ohne Angabe bleibt sie unverändert. Unbekannte oder doppelte Kennungen: 400. Fallen offene Zustellungen weg: 409, siehe discardOpen",
      ),
    discardOpen,
  })
  .partial()
  .strict()
  .openapi("WebhookUpdate");
/** Ein Konto an einem Ziel an- oder abhaken */
export const WebhookAccountSet = z
  .object({
    selected: z.boolean().describe("true: das Ziel bekommt die Rechnungen dieses Kontos"),
    discardOpen,
  })
  .strict()
  .openapi("WebhookAccountSet");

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
