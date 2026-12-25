/** REST: Ziele der Weitergabe (Webhook, E-Mail), Ziel-Vorlagen und Zustellungen. Teil von createApi (../api.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Service } from "../service.ts";
import { placeholders } from "../webhook/template.ts";
import {
  body,
  DeliveryListItem,
  errors,
  idParam,
  json,
  TargetTemplate,
  Webhook,
  WebhookAccountSet,
  WebhookCreate,
  WebhookUpdate,
} from "./schemas.ts";

const getWebhooks = createRoute({
  method: "get",
  path: "/webhooks",
  tags: ["Forwarding"],
  summary: "Ziele der Weitergabe (Webhook oder E-Mail) auflisten, mit Platzhaltern",
  responses: {
    200: json(z.object({ data: z.array(Webhook), placeholders: z.record(z.string(), z.string()) })),
  },
});

const postWebhooks = createRoute({
  method: "post",
  path: "/webhooks",
  tags: ["Forwarding"],
  summary:
    "Ziel anlegen: Webhook (Vorgabe) oder mit kind „email“ eine Mail je Rechnung an eine Adresse",
  request: body(WebhookCreate),
  responses: { 201: json(Webhook, "Angelegt"), ...errors },
});

const patchWebhooksId = createRoute({
  method: "patch",
  path: "/webhooks/{id}",
  tags: ["Forwarding"],
  summary:
    "Ziel ändern (leere Header-Werte bleiben unverändert, außer die URL zeigt auf einen anderen Server; die Art bleibt). Fallen durch eine neue Auswahl der Konten offene Zustellungen weg, braucht es discardOpen, sonst 409",
  request: { params: idParam, ...body(WebhookUpdate) },
  responses: { 200: json(Webhook), ...errors },
});

const putWebhooksIdAccountsAccountId = createRoute({
  method: "put",
  path: "/webhooks/{id}/accounts/{accountId}",
  tags: ["Forwarding"],
  summary:
    "Ein Konto an einem Ziel an- oder abhaken: aus „all“ abgewählt bleiben die übrigen Konten ausgewählt, sind alle einzeln angehakt, wird daraus „all“",
  request: {
    params: z.object({
      id: z.string().openapi({ param: { name: "id", in: "path" } }),
      accountId: z.string().openapi({ param: { name: "accountId", in: "path" } }),
    }),
    ...body(WebhookAccountSet),
  },
  responses: { 200: json(Webhook), ...errors },
});

const deleteWebhooksId = createRoute({
  method: "delete",
  path: "/webhooks/{id}",
  tags: ["Forwarding"],
  summary: "Ziel löschen",
  request: { params: idParam },
  responses: { 204: { description: "Gelöscht" }, ...errors },
});

const postWebhooksIdSendExisting = createRoute({
  method: "post",
  path: "/webhooks/{id}/send-existing",
  tags: ["Forwarding"],
  summary: "Alle schon abgeholten Rechnungen der ausgewählten Konten an dieses Ziel schicken",
  request: { params: idParam },
  responses: { 202: json(z.object({ queued: z.number().int() }), "Eingereiht"), ...errors },
});

const getWebhooksIdExisting = createRoute({
  method: "get",
  path: "/webhooks/{id}/send-existing",
  tags: ["Forwarding"],
  summary: "Wie viele schon abgeholte Rechnungen „send-existing“ an dieses Ziel schicken würde",
  request: { params: idParam },
  responses: { 200: json(z.object({ count: z.number().int() })), ...errors },
});

const getTargetTemplates = createRoute({
  method: "get",
  path: "/target-templates",
  tags: ["Forwarding"],
  summary:
    "Ziel-Vorlagen (targets/<id>/): Felder, die man eingibt, und der Webhook mit {{feld}}; ohne Zugangsdaten",
  responses: { 200: json(z.object({ data: z.array(TargetTemplate) })) },
});

const getDeliveries = createRoute({
  method: "get",
  path: "/deliveries",
  tags: ["Forwarding"],
  summary: "Zustellungen auflisten",
  request: {
    query: z.object({
      webhookId: z.string().optional(),
      invoiceId: z.string().optional(),
      status: z.enum(["pending", "sent", "failed"]).optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
    }),
  },
  responses: { 200: json(z.object({ data: z.array(DeliveryListItem) })) },
});

const postDeliveriesIdRetry = createRoute({
  method: "post",
  path: "/deliveries/{id}/retry",
  tags: ["Forwarding"],
  summary: "Zustellung sofort erneut versuchen",
  request: { params: idParam },
  responses: { 200: json(DeliveryListItem), ...errors },
});

export function registerWebhooks(api: OpenAPIHono, service: Service) {
  api.openapi(getWebhooks, async (c) =>
    c.json({ data: await service.listWebhooks(), placeholders }, 200),
  );
  api.openapi(getTargetTemplates, (c) => c.json({ data: service.listTargetTemplates() }, 200));
  api.openapi(postWebhooks, async (c) =>
    c.json(await service.createWebhook(c.req.valid("json")), 201),
  );
  api.openapi(patchWebhooksId, async (c) =>
    c.json(await service.updateWebhook(c.req.valid("param").id, c.req.valid("json")), 200),
  );
  api.openapi(putWebhooksIdAccountsAccountId, async (c) => {
    const { id, accountId } = c.req.valid("param");
    return c.json(await service.setWebhookAccount(id, accountId, c.req.valid("json")), 200);
  });
  api.openapi(deleteWebhooksId, (c) => {
    service.deleteWebhook(c.req.valid("param").id);
    return c.body(null, 204);
  });
  api.openapi(getWebhooksIdExisting, (c) =>
    c.json(service.countExisting(c.req.valid("param").id), 200),
  );
  api.openapi(postWebhooksIdSendExisting, (c) =>
    c.json(service.sendExisting(c.req.valid("param").id), 202),
  );
  api.openapi(getDeliveries, (c) =>
    c.json({ data: service.listDeliveries(c.req.valid("query")) }, 200),
  );
  api.openapi(postDeliveriesIdRetry, async (c) =>
    c.json(await service.retryDelivery(c.req.valid("param").id), 200),
  );
}
