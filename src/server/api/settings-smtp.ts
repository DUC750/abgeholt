/** REST: Einstellungen zum Senden per E-Mail. Teil von registerSettings (settings.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Service } from "../service.ts";
import { body, errors, json } from "./schemas.ts";
import {
  DeviceCodeStart,
  MicrosoftConnection,
  MicrosoftStatus,
  microsoftAccount,
  readStored,
  UNREADABLE,
} from "./settings-shared.ts";

const server = { host: z.string().min(1).max(253), port: z.number().int().min(1).max(65535) };

const SmtpSettings = z
  .object({
    /** mailbox: Benutzer und Passwort des Postfachs für Einmalcodes; own: eigene */
    source: z.enum(["mailbox", "own"]),
    host: z.string(),
    port: z.number().int(),
    user: z.string(),
    hasPassword: z.boolean(),
    /** Der Server zum Senden folgt der Anbieter-Vorlage des Postfachs */
    serverFromMailbox: z.boolean(),
    /** Nur bei einem eigenen, mit Microsoft verbundenen Konto; Tokens kommen nie heraus */
    microsoft: MicrosoftConnection.optional(),
    /** Standard-Absender aller E-Mail-Ziele; fehlt, wenn keiner eingetragen ist */
    from: z.string().optional(),
  })
  .openapi("SmtpSettings");

const getSettingsSmtp = createRoute({
  method: "get",
  path: "/settings/smtp",
  tags: ["Settings"],
  summary: "Zugang zum Senden per E-Mail (ohne Passwort)",
  responses: {
    200: json(
      z.object({
        data: SmtpSettings.nullable(),
        unreadable: z.boolean().optional().describe(UNREADABLE),
      }),
    ),
  },
});

const putSettingsSmtp = createRoute({
  method: "put",
  path: "/settings/smtp",
  tags: ["Settings"],
  summary:
    "Zugang zum Senden speichern: Zugang des Postfachs für Einmalcodes oder ein eigener (leeres Passwort behält das gespeicherte, außer bei einem anderen Server)",
  request: body(
    z
      .discriminatedUnion("source", [
        // Server und Port nur nötig, wenn das Postfach keine Anbieter-Vorlage nutzt
        z
          .object({
            source: z.literal("mailbox"),
            host: server.host.optional(),
            port: server.port.optional(),
            /** Passwort des Postfachs, nötig für einen neuen Server ohne Anbieter-Vorlage */
            password: z.string().max(1000).optional(),
            from: z.string().max(320).optional(),
          })
          .strict(),
        z
          .object({
            source: z.literal("own"),
            ...server,
            user: z.string().min(1).max(320),
            password: z.string().max(1000).optional(),
            from: z.string().max(320).optional(),
          })
          .strict(),
      ])
      .openapi("SmtpSettingsInput"),
  ),
  responses: { 200: json(SmtpSettings), ...errors },
});

const patchSettingsSmtp = createRoute({
  method: "patch",
  path: "/settings/smtp",
  tags: ["Settings"],
  summary: "Nur den Standard-Absender ändern (leer entfernt ihn); der Zugang bleibt",
  request: body(
    z
      .object({ from: z.string().max(320) })
      .strict()
      .openapi("SmtpSenderInput"),
  ),
  responses: { 200: json(SmtpSettings), ...errors },
});

const deleteSettingsSmtp = createRoute({
  method: "delete",
  path: "/settings/smtp",
  tags: ["Settings"],
  summary: "Zugang zum Senden entfernen",
  responses: { 204: { description: "Entfernt" } },
});

const postSettingsSmtpMicrosoft = createRoute({
  method: "post",
  path: "/settings/smtp/microsoft",
  tags: ["Settings"],
  summary:
    "Eigenes Versandkonto mit Microsoft verbinden (Gerätecode, nur SMTP.Send): nach der Bestätigung ist es der Zugang zum Senden",
  request: body(
    z
      .object({
        ...microsoftAccount,
        /** Standard-Absender; ohne Angabe bleibt der gespeicherte, leer entfernt ihn */
        from: z.string().max(320).optional(),
      })
      .strict()
      .openapi("MicrosoftSenderInput"),
  ),
  responses: { 200: json(DeviceCodeStart), ...errors },
});

const getSettingsSmtpMicrosoft = createRoute({
  method: "get",
  path: "/settings/smtp/microsoft",
  tags: ["Settings"],
  summary: "Stand von „Mit Microsoft verbinden“ für das Versandkonto",
  responses: { 200: json(MicrosoftStatus) },
});

const deleteSettingsSmtpMicrosoft = createRoute({
  method: "delete",
  path: "/settings/smtp/microsoft",
  tags: ["Settings"],
  summary: "Laufendes Verbinden des Versandkontos abbrechen",
  responses: { 204: { description: "Abgebrochen" } },
});

const postSettingsSmtpTest = createRoute({
  method: "post",
  path: "/settings/smtp/test",
  tags: ["Settings"],
  summary: "Testmail an die eigene Adresse des Zugangs senden",
  responses: { 200: json(z.object({ to: z.string() })), ...errors },
});

export function registerSmtpSettings(api: OpenAPIHono, service: Service) {
  api.openapi(getSettingsSmtp, async (c) =>
    c.json(await readStored(service.getSmtpSettings()), 200),
  );
  api.openapi(putSettingsSmtp, async (c) =>
    c.json((await service.saveSmtpSettings(c.req.valid("json")))!, 200),
  );
  api.openapi(patchSettingsSmtp, async (c) =>
    c.json(await service.saveSmtpSender(c.req.valid("json")), 200),
  );
  api.openapi(deleteSettingsSmtp, (c) => {
    service.deleteSmtpSettings();
    return c.body(null, 204);
  });
  api.openapi(postSettingsSmtpMicrosoft, async (c) =>
    c.json(await service.startMicrosoft(c.req.valid("json"), "smtp"), 200),
  );
  api.openapi(getSettingsSmtpMicrosoft, (c) => c.json(service.getMicrosoftStatus("smtp"), 200));
  api.openapi(deleteSettingsSmtpMicrosoft, (c) => {
    service.cancelMicrosoft("smtp");
    return c.body(null, 204);
  });
  api.openapi(postSettingsSmtpTest, async (c) => c.json(await service.testSmtp(), 200));
}
