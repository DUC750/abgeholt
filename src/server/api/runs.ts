/** REST: Abrufe. Teil von createApi (../api.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";

import type { Service } from "../service.ts";
import { body, errors, idParam, json, Run } from "./schemas.ts";

const postAccountsIdRuns = createRoute({
  method: "post",
  path: "/accounts/{id}/runs",
  tags: ["Runs"],
  summary: "Abruf starten; läuft im Hintergrund",
  request: {
    params: idParam,
    body: {
      content: {
        "application/json": {
          schema: z
            .object({
              since: z.string().date().optional(),
            })
            .strict(),
        },
      },
      required: false,
    },
  },
  responses: { 202: json(Run, "Gestartet"), ...errors },
});

const getRuns = createRoute({
  method: "get",
  path: "/runs",
  tags: ["Runs"],
  summary: "Abrufe auflisten, neueste zuerst",
  request: {
    query: z.object({
      accountId: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
    }),
  },
  responses: { 200: json(z.object({ data: z.array(Run) })) },
});

const getRunsId = createRoute({
  method: "get",
  path: "/runs/{id}",
  tags: ["Runs"],
  summary: "Abruf lesen, mit Fehlerbericht (Rezept, Version, Schritt)",
  request: { params: idParam },
  responses: { 200: json(Run), ...errors },
});

const postRunsIdAnswer = createRoute({
  method: "post",
  path: "/runs/{id}/answer",
  tags: ["Runs"],
  summary: "Offene Frage eines Abrufs beantworten (Code per SMS/Mail)",
  request: {
    params: idParam,
    ...body(z.object({ promptId: z.string(), code: z.string().min(1).max(200) }).strict()),
  },
  responses: { 200: json(Run), ...errors },
});

const postRunsAll = createRoute({
  method: "post",
  path: "/runs/all",
  tags: ["Runs"],
  summary: "Alle Konten nacheinander abrufen; läuft im Hintergrund",
  responses: { 202: json(z.object({ queued: z.number().int() }), "Eingereiht"), ...errors },
});

const getOverview = createRoute({
  method: "get",
  path: "/overview",
  tags: ["Runs"],
  summary:
    "Was Handeln braucht: Konten mit Fehler, Anmeldung oder offener Frage; gescheiterte Zustellungen",
  responses: {
    200: json(
      z.object({
        accountsNeedingAttention: z.number().int(),
        failedDeliveries: z.number().int(),
        fetchingAll: z.boolean(),
      }),
    ),
  },
});

export function registerRuns(api: OpenAPIHono, service: Service) {
  // Vor /runs/{id}: sonst nähme Hono „all“ als Kennung
  api.openapi(postRunsAll, (c) => c.json(service.startAllRuns(), 202));
  api.openapi(getOverview, (c) => c.json(service.overview(), 200));
  api.openapi(postAccountsIdRuns, async (c) => {
    const input = c.req.header("content-type")?.includes("json") ? c.req.valid("json") : {};
    return c.json(await service.startRun(c.req.valid("param").id, input ?? {}), 202);
  });
  api.openapi(getRuns, (c) => c.json({ data: service.listRuns(c.req.valid("query")) }, 200));
  api.openapi(getRunsId, (c) => c.json(service.getRun(c.req.valid("param").id), 200));
  api.openapi(postRunsIdAnswer, (c) =>
    c.json(service.answerPrompt(c.req.valid("param").id, c.req.valid("json")), 200),
  );
}
