/** Schemas der Ziele der Weitergabe (Webhook oder E-Mail), ihrer Auswahlen und Ziel-Vorlagen. */
import { z } from "@hono/zod-openapi";

const stringMap = z.record(z.string().min(1).max(200), z.string().max(2000));
/** Welche Konten ein Ziel bekommt (#64) */
const accountSelection = z
  .union([z.literal("all"), z.array(z.string().min(1).max(100)).max(1000)])
  .describe(
    "„all“: Rechnungen aller Konten, auch künftiger und solcher ohne Konto. Sonst die Kennungen der Konten, deren Rechnungen das Ziel bekommt; eine leere Liste heißt nichts. Eine Liste bleibt eine Liste, auch wenn sie jedes Konto nennt",
  );
const documentKindList = z
  .array(z.string())
  .max(100)
  .describe(
    "Dokumentenarten, die das Ziel bekommt: `invoice` und deklarierte Arten der Rezepte; eine leere Liste heißt nichts",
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
  documentKinds: documentKindList,
};
/** Ziel der Weitergabe: Datei-Webhook oder E-Mail an eine Adresse (Feld `kind`) */
export const Webhook = z
  .discriminatedUnion("kind", [
    z.object({
      ...targetCommon,
      kind: z.literal("webhook"),
      url: z.string(),
      headerNames: z.array(z.string()),
      headersUnreadable: z
        .boolean()
        .describe("Header nicht lesbar (secret.key fehlt oder passt nicht): neu eintragen"),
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
  documentKinds: documentKindList
    .optional()
    .describe(
      "Dokumentenarten; ohne Angabe nur Rechnungen (`invoice`). Ungültige Kennung: messageCode target_kind_invalid, doppelte: target_kind_duplicate; jeweils 400",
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
    "Bestätigt, dass wartende und gescheiterte Zustellungen von Dokumenten, die das Ziel nach der neuen Auswahl nicht mehr bekommt, verworfen werden. Ohne: 409 mit params.count (Anzahl) und params.withoutAccount (davon Zustellungen von Dokumenten ohne Konto), und nichts ändert sich",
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
    documentKinds: documentKindList
      .optional()
      .describe(
        "Neue Auswahl der Dokumentenarten; ohne Angabe bleibt sie unverändert. Fallen offene Zustellungen weg: 409, siehe discardOpen",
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
