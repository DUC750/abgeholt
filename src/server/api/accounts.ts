/** REST: Konten. Teil von createApi (../api.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";

import type { Service } from "../service.ts";
import { Account, AccountCreate, AccountUpdate, body, errors, idParam, json } from "./schemas.ts";

const CredentialSource = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z
      .object({ de: z.string(), en: z.string() })
      .nullable()
      .describe("Beschreibung der Vorlage in beiden Sprachen; null, wenn keine hinterlegt ist"),
    readme: z.string().nullable(),
  })
  .openapi("CredentialSource");

const getCredentialSources = createRoute({
  method: "get",
  path: "/credential-sources",
  tags: ["Accounts"],
  summary:
    "Zugangsdaten-Vorlagen (credential-sources/<id>/): Name, Beschreibung und README; kein Befehl und keine Zugangsdaten",
  responses: { 200: json(z.object({ data: z.array(CredentialSource) })) },
});

const getAccounts = createRoute({
  method: "get",
  path: "/accounts",
  tags: ["Accounts"],
  summary: "Konten auflisten",
  responses: { 200: json(z.object({ data: z.array(Account) })) },
});

const postAccounts = createRoute({
  method: "post",
  path: "/accounts",
  tags: ["Accounts"],
  summary: "Konto anlegen",
  request: body(AccountCreate),
  responses: { 201: json(Account, "Angelegt"), ...errors },
});

const getAccountsId = createRoute({
  method: "get",
  path: "/accounts/{id}",
  tags: ["Accounts"],
  summary: "Konto lesen",
  request: { params: idParam },
  responses: { 200: json(Account), ...errors },
});

const patchAccountsId = createRoute({
  method: "patch",
  path: "/accounts/{id}",
  tags: ["Accounts"],
  summary: "Konto ändern (leere Geheimnisse bleiben unverändert)",
  request: { params: idParam, ...body(AccountUpdate) },
  responses: { 200: json(Account), ...errors },
});

const deleteAccountsId = createRoute({
  method: "delete",
  path: "/accounts/{id}",
  tags: ["Accounts"],
  summary:
    "Konto löschen (abgeholte Rechnungen bleiben; seine wartenden und gescheiterten Zustellungen an Ziele ohne „alle Konten“ fallen weg)",
  request: { params: idParam },
  responses: { 204: { description: "Gelöscht" }, ...errors },
});

const postAccountsIdRelease = createRoute({
  method: "post",
  path: "/accounts/{id}/release",
  tags: ["Accounts"],
  summary:
    "Frage eines neuen Kontos beantworten: send true schickt die zurückgehaltenen Rechnungen an die eingeschalteten Ziele des Kontos, false nichts; beides gibt das Konto endgültig frei (409, wenn schon geschehen)",
  request: {
    params: idParam,
    ...body(z.object({ send: z.boolean() }).openapi("AccountRelease")),
  },
  responses: {
    200: json(
      z.object({
        queued: z.number().int().describe("Eingereihte Zustellungen"),
        targets: z
          .array(z.object({ id: z.string(), name: z.string() }))
          .describe("Ziele, an die gesendet wurde (bei send false leer); nur Kennung und Name"),
      }),
    ),
    ...errors,
  },
});

const postAccountsIdLogin = createRoute({
  method: "post",
  path: "/accounts/{id}/login",
  tags: ["Accounts"],
  summary: "Login-Fenster öffnen; der Nutzer meldet sich dort selbst an",
  request: { params: idParam },
  responses: { 202: json(Account, "Fenster geöffnet"), ...errors },
});

const putAccountsIdSession = createRoute({
  method: "put",
  path: "/accounts/{id}/session",
  tags: ["Accounts"],
  summary: "Sitzung übernehmen (Playwright storageState: cookies, origins)",
  request: {
    params: idParam,
    ...body(
      z
        .object({
          cookies: z.array(z.record(z.string(), z.unknown())),
          origins: z.array(z.record(z.string(), z.unknown())),
        })
        .openapi("Session"),
    ),
  },
  responses: { 200: json(Account), ...errors },
});

const deleteAccountsIdSession = createRoute({
  method: "delete",
  path: "/accounts/{id}/session",
  tags: ["Accounts"],
  summary: "Gespeicherte Sitzung vergessen",
  request: { params: idParam },
  responses: { 200: json(Account), ...errors },
});

export function registerAccounts(api: OpenAPIHono, service: Service) {
  api.openapi(getCredentialSources, (c) => c.json({ data: service.listCredentialSources() }, 200));
  api.openapi(getAccounts, async (c) => c.json({ data: await service.listAccounts() }, 200));
  api.openapi(postAccounts, async (c) =>
    c.json(await service.createAccount(c.req.valid("json")), 201),
  );
  api.openapi(getAccountsId, async (c) =>
    c.json(await service.getAccount(c.req.valid("param").id), 200),
  );
  api.openapi(patchAccountsId, async (c) =>
    c.json(await service.updateAccount(c.req.valid("param").id, c.req.valid("json")), 200),
  );
  api.openapi(deleteAccountsId, (c) => {
    service.deleteAccount(c.req.valid("param").id);
    return c.body(null, 204);
  });
  api.openapi(postAccountsIdRelease, (c) =>
    c.json(service.releaseAccount(c.req.valid("param").id, c.req.valid("json")), 200),
  );
  api.openapi(postAccountsIdLogin, async (c) =>
    c.json(await service.startLogin(c.req.valid("param").id), 202),
  );
  api.openapi(putAccountsIdSession, async (c) =>
    c.json(
      await service.importSession(
        c.req.valid("param").id,
        c.req.valid("json") as unknown as Parameters<typeof service.importSession>[1],
      ),
      200,
    ),
  );
  api.openapi(deleteAccountsIdSession, async (c) =>
    c.json(await service.forgetSession(c.req.valid("param").id), 200),
  );
}
