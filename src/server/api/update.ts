/** REST: Hinweis auf eine neue Version (Einstellungen). Teil von createApi (../api.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Service } from "../service.ts";
import { body, errors, json } from "./schemas.ts";

const UpdateStatus = z
  .object({
    supported: z.boolean(),
    enabled: z.boolean(),
    newer: z.object({ version: z.string(), url: z.string() }).nullable(),
  })
  .openapi("UpdateStatus");

const getSettingsUpdate = createRoute({
  method: "get",
  path: "/settings/update",
  tags: ["Settings"],
  summary: "Neuere Version, falls veröffentlicht, und ob Abgeholt danach fragt",
  responses: { 200: json(UpdateStatus) },
});

const putSettingsUpdate = createRoute({
  method: "put",
  path: "/settings/update",
  tags: ["Settings"],
  summary: "Hinweis auf neue Versionen an oder aus (einmal am Tag eine Anfrage an GitHub)",
  request: body(z.object({ enabled: z.boolean() }).strict().openapi("UpdateSettingsInput")),
  responses: { 200: json(UpdateStatus), ...errors },
});

export function registerUpdate(api: OpenAPIHono, service: Service) {
  api.openapi(getSettingsUpdate, async (c) => c.json(await service.getUpdateStatus(), 200));
  api.openapi(putSettingsUpdate, async (c) =>
    c.json(await service.saveUpdateSettings(c.req.valid("json")), 200),
  );
}
