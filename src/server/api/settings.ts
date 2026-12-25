/** REST: Einstellungen. Teil von createApi (../api.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { mailPresets } from "../mail.ts";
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
import { registerSmtpSettings } from "./settings-smtp.ts";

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
        unreadable: z.boolean().optional().describe(UNREADABLE),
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
  summary:
    "Postfach speichern (leeres Passwort behält das gespeicherte, außer bei einem anderen Server)",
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

const Schedule = z
  .object({
    enabled: z.boolean(),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM"),
    lastRun: z.string().nullable(),
    unreadable: z.boolean().optional().describe(UNREADABLE),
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
        ...(await readStored(service.getMailSettings())),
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
  registerSmtpSettings(api, service);
  api.openapi(getSettingsWindow, async (c) => c.json(await service.getWindowSettings(), 200));
  api.openapi(putSettingsWindow, async (c) =>
    c.json(await service.saveWindowSettings(c.req.valid("json")), 200),
  );
  api.openapi(getSettingsSchedule, async (c) => c.json(await service.getSchedule(), 200));
  api.openapi(putSettingsSchedule, async (c) =>
    c.json(await service.saveSchedule(c.req.valid("json")), 200),
  );
}
