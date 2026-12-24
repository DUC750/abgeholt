/** REST: Einstellungen. Teil von createApi (../api.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { mailPresets } from "../mail.ts";
import { CLIENT_ID_PATTERN, TENANT_PATTERN } from "../microsoft.ts";
import type { Service } from "../service.ts";
import { body, errors, json } from "./schemas.ts";

/** Verbindung eines mit Microsoft verbundenen Kontos, ohne Tokens */
const MicrosoftConnection = z.object({
  /** Eigene Client-ID, leer bei der mitgelieferten */
  clientId: z.string(),
  tenant: z.string(),
  /** Microsoft hat die Verbindung abgelehnt (abgelaufen, widerrufen): erneut verbinden */
  needsReconnect: z.boolean(),
});

const MailSettings = z
  .object({
    host: z.string(),
    port: z.number().int(),
    user: z.string(),
    folder: z.string(),
    hasPassword: z.boolean(),
    /** Nur bei einem mit Microsoft verbundenen Konto */
    microsoft: MicrosoftConnection.optional(),
  })
  .openapi("MailSettings");

const getSettingsMail = createRoute({
  method: "get",
  path: "/settings/mail",
  tags: ["Settings"],
  summary: "Postfach für Einmalcodes (ohne Passwort) und Vorlagen bekannter Anbieter",
  responses: {
    200: json(
      z.object({
        data: MailSettings.nullable(),
        presets: z.record(
          z.string(),
          z.object({
            host: z.string(),
            port: z.number().int(),
            /** Server zum Senden (Weitergabe per E-Mail) */
            smtp: z.object({ host: z.string(), port: z.number().int() }),
          }),
        ),
        /** Ob Abgeholt eine Client-ID für Microsoft mitbringt; sonst braucht „Mit Microsoft verbinden“ eine eigene */
        microsoft: z.object({ builtInClientId: z.boolean() }),
      }),
    ),
  },
});

const putSettingsMail = createRoute({
  method: "put",
  path: "/settings/mail",
  tags: ["Settings"],
  summary: "Postfach speichern (leeres Passwort behält das gespeicherte)",
  request: body(
    z
      .object({
        host: z.string().min(1).max(253),
        port: z.number().int().min(1).max(65535),
        user: z.string().min(1).max(320),
        password: z.string().max(1000).optional(),
        folder: z.string().max(200).optional(),
      })
      .strict()
      .openapi("MailSettingsInput"),
  ),
  responses: { 200: json(MailSettings), ...errors },
});

const deleteSettingsMail = createRoute({
  method: "delete",
  path: "/settings/mail",
  tags: ["Settings"],
  summary: "Postfach entfernen",
  responses: { 204: { description: "Entfernt" } },
});

const postSettingsMailTest = createRoute({
  method: "post",
  path: "/settings/mail/test",
  tags: ["Settings"],
  summary: "Am Postfach anmelden und den Ordner öffnen",
  responses: { 200: json(z.object({ messages: z.number().int() })), ...errors },
});

const MicrosoftStatus = z
  .object({
    status: z.enum(["idle", "pending", "connected", "declined", "expired", "failed"]),
    /** Code zum Eintippen bei Microsoft und der Link dorthin, solange das Verbinden läuft */
    userCode: z.string().nullable(),
    verificationUri: z.string().nullable(),
    user: z.string().nullable(),
    /** Bei „failed“: consent (Zustimmung fehlt, Administrator fragen), client (App falsch eingerichtet) */
    reason: z.enum(["consent", "client"]).nullable(),
    message: z.string().nullable(),
    /** Bei „failed“: Code der Meldung wie bei den Fehlern (#80) und die rohe Antwort von Microsoft */
    messageCode: z.string().nullable(),
    detail: z.string().nullable(),
  })
  .openapi("MicrosoftStatus");

/** Adresse (Anmeldung an IMAP und SMTP) und App, für Postfach und Versandkonto */
const microsoftAccount = {
  user: z
    .string()
    .max(320)
    .regex(/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/, "E-Mail-Adresse"),
  /** Eigene App bei Microsoft; leer nimmt die mitgelieferte */
  clientId: z.union([z.literal(""), z.string().regex(CLIENT_ID_PATTERN, "GUID")]).optional(),
  tenant: z.union([z.literal(""), z.string().regex(TENANT_PATTERN, "Mandant")]).optional(),
};

const DeviceCodeStart = z.object({
  userCode: z.string(),
  verificationUri: z.string(),
  expiresIn: z.number(),
});

const postSettingsMailMicrosoft = createRoute({
  method: "post",
  path: "/settings/mail/microsoft",
  tags: ["Settings"],
  summary:
    "Mit Microsoft verbinden (Gerätecode): liefert Code und Link; nach der Bestätigung bei Microsoft ist das Postfach verbunden",
  request: body(
    z
      .object({
        ...microsoftAccount,
        folder: z.string().max(200).optional(),
      })
      .strict()
      .openapi("MicrosoftConnectInput"),
  ),
  responses: {
    200: json(DeviceCodeStart),
    ...errors,
  },
});

const getSettingsMailMicrosoft = createRoute({
  method: "get",
  path: "/settings/mail/microsoft",
  tags: ["Settings"],
  summary: "Stand von „Mit Microsoft verbinden“",
  responses: { 200: json(MicrosoftStatus) },
});

const deleteSettingsMailMicrosoft = createRoute({
  method: "delete",
  path: "/settings/mail/microsoft",
  tags: ["Settings"],
  summary: "Laufendes Verbinden mit Microsoft abbrechen",
  responses: { 204: { description: "Abgebrochen" } },
});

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
  responses: { 200: json(z.object({ data: SmtpSettings.nullable() })) },
});

const putSettingsSmtp = createRoute({
  method: "put",
  path: "/settings/smtp",
  tags: ["Settings"],
  summary:
    "Zugang zum Senden speichern: Zugang des Postfachs für Einmalcodes oder ein eigener (leeres Passwort behält das gespeicherte)",
  request: body(
    z
      .discriminatedUnion("source", [
        // Server und Port nur nötig, wenn das Postfach keine Anbieter-Vorlage nutzt
        z
          .object({
            source: z.literal("mailbox"),
            host: server.host.optional(),
            port: server.port.optional(),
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

const Schedule = z
  .object({
    enabled: z.boolean(),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM"),
    lastRun: z.string().nullable(),
  })
  .openapi("Schedule");

const getSettingsSchedule = createRoute({
  method: "get",
  path: "/settings/schedule",
  tags: ["Settings"],
  summary: "Automatisch abrufen: an oder aus, Uhrzeit, letzter automatischer Abruf",
  responses: { 200: json(Schedule) },
});

const putSettingsSchedule = createRoute({
  method: "put",
  path: "/settings/schedule",
  tags: ["Settings"],
  summary: "Automatisch abrufen einstellen (täglich zur Uhrzeit alle Konten)",
  request: body(Schedule.pick({ enabled: true, time: true }).strict().openapi("ScheduleInput")),
  responses: { 200: json(Schedule), ...errors },
});

const WindowSettings = z
  .object({
    open: z.enum(["app", "browser"]),
    browser: z.string().nullable(),
    local: z.boolean(),
  })
  .openapi("WindowSettings");

const getSettingsWindow = createRoute({
  method: "get",
  path: "/settings/window",
  tags: ["Settings"],
  summary: "Wie sich die Oberfläche öffnet: eigenes Fenster (App-Modus) oder Tab im Browser",
  responses: { 200: json(WindowSettings) },
});

const putSettingsWindow = createRoute({
  method: "put",
  path: "/settings/window",
  tags: ["Settings"],
  summary: "Öffnen als Fenster oder im Browser einstellen",
  request: body(
    z
      .object({ open: z.enum(["app", "browser"]) })
      .strict()
      .openapi("WindowSettingsInput"),
  ),
  responses: { 200: json(WindowSettings), ...errors },
});

export function registerSettings(api: OpenAPIHono, service: Service) {
  api.openapi(getSettingsMail, async (c) =>
    c.json(
      {
        data: await service.getMailSettings(),
        presets: mailPresets,
        microsoft: service.microsoftInfo(),
      },
      200,
    ),
  );
  api.openapi(putSettingsMail, async (c) =>
    c.json((await service.saveMailSettings(c.req.valid("json")))!, 200),
  );
  api.openapi(deleteSettingsMail, (c) => {
    service.deleteMailSettings();
    return c.body(null, 204);
  });
  api.openapi(postSettingsMailTest, async (c) => c.json(await service.testMail(), 200));
  api.openapi(postSettingsMailMicrosoft, async (c) =>
    c.json(await service.startMicrosoft(c.req.valid("json")), 200),
  );
  api.openapi(getSettingsMailMicrosoft, (c) => c.json(service.getMicrosoftStatus(), 200));
  api.openapi(deleteSettingsMailMicrosoft, (c) => {
    service.cancelMicrosoft();
    return c.body(null, 204);
  });
  api.openapi(getSettingsSmtp, async (c) => c.json({ data: await service.getSmtpSettings() }, 200));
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
  api.openapi(getSettingsWindow, async (c) => c.json(await service.getWindowSettings(), 200));
  api.openapi(putSettingsWindow, async (c) =>
    c.json(await service.saveWindowSettings(c.req.valid("json")), 200),
  );
  api.openapi(getSettingsSchedule, async (c) => c.json(await service.getSchedule(), 200));
  api.openapi(putSettingsSchedule, async (c) =>
    c.json(await service.saveSchedule(c.req.valid("json")), 200),
  );
}
