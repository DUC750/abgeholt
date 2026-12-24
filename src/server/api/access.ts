/** REST: Zugang für KI-Assistenten und Programme (API-Tokens). Teil von createApi (../api.ts); nur aus der Oberfläche. */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type Service, TOKEN_SCOPES } from "../service.ts";
import { body, errors, idParam, json } from "./schemas.ts";

const Scope = z.enum(TOKEN_SCOPES);

const AccessToken = z
  .object({
    id: z.string(),
    name: z.string(),
    prefix: z.string(),
    scopes: z.array(Scope),
    createdAt: z.string(),
    lastUsedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
  })
  .openapi("AccessToken");

const AccessSettings = z
  .object({
    enabled: z.boolean(),
    unreadable: z
      .boolean()
      .optional()
      .describe("Gespeicherter Zugang nicht lesbar (secret.key fehlt oder passt nicht)"),
    tokens: z.array(AccessToken),
    calls: z.array(
      z.object({
        at: z.string(),
        tokenId: z.string(),
        tokenName: z.string().nullable(),
        action: z.string(),
        ok: z.boolean(),
        ms: z.number(),
      }),
    ),
  })
  .openapi("AccessSettings");

const getAccess = createRoute({
  method: "get",
  path: "/settings/access",
  tags: ["Access"],
  summary: "Zugang für MCP und REST: Schalter, Tokens (ohne Klartext) und die letzten Aufrufe",
  responses: { 200: json(AccessSettings) },
});

const putAccess = createRoute({
  method: "put",
  path: "/settings/access",
  tags: ["Access"],
  summary: "Zugang ein- oder ausschalten",
  request: body(z.object({ enabled: z.boolean() }).strict()),
  responses: { 200: json(AccessSettings) },
});

const postToken = createRoute({
  method: "post",
  path: "/settings/access/tokens",
  tags: ["Access"],
  summary: "Token anlegen; der Klartext steht nur in dieser Antwort",
  request: body(
    z.object({ name: z.string().min(1).max(100), scopes: z.array(Scope).min(1) }).strict(),
  ),
  responses: { 201: json(AccessToken.extend({ token: z.string() }), "Angelegt"), ...errors },
});

const deleteToken = createRoute({
  method: "delete",
  path: "/settings/access/tokens/{id}",
  tags: ["Access"],
  summary: "Token widerrufen",
  request: { params: idParam },
  responses: { 204: { description: "Widerrufen" }, ...errors },
});

export function registerAccess(api: OpenAPIHono, service: Service) {
  api.openapi(getAccess, async (c) => c.json(await service.getAccessSettings(), 200));
  api.openapi(putAccess, async (c) =>
    c.json(await service.setAccessEnabled(c.req.valid("json").enabled), 200),
  );
  api.openapi(postToken, async (c) =>
    c.json(await service.createAccessToken(c.req.valid("json")), 201),
  );
  api.openapi(deleteToken, async (c) => {
    await service.revokeAccessToken(c.req.valid("param").id);
    return c.body(null, 204);
  });
}
