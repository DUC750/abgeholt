/** REST: Rezepte. Teil von createApi (../api.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";

import type { Service } from "../service.ts";
import { body, errors, idParam, json, Recipe } from "./schemas.ts";

const getRecipes = createRoute({
  method: "get",
  path: "/recipes",
  tags: ["Recipes"],
  summary: "Rezepte auflisten (mit Ladefehlern)",
  responses: {
    200: json(
      z.object({
        data: z.array(Recipe),
        errors: z.array(z.object({ id: z.string(), message: z.string() })),
      }),
    ),
  },
});

const RecipeSource = z
  .object({
    id: z.string(),
    origin: z.enum(["builtin", "own"]),
    source: z.string().describe("Inhalt von recipe.ts"),
    readme: z.string().nullable(),
  })
  .openapi("RecipeSource");

const getRecipeSource = createRoute({
  method: "get",
  path: "/recipes/{id}/source",
  tags: ["Recipes"],
  summary: "Quelltext und README eines Rezepts",
  request: { params: idParam },
  responses: { 200: json(RecipeSource), ...errors },
});

const deleteRecipe = createRoute({
  method: "delete",
  path: "/recipes/{id}",
  tags: ["Recipes"],
  summary: "Eigenes Rezept löschen (ein überdecktes eingebautes gilt dann wieder)",
  request: { params: idParam },
  responses: { 204: { description: "Gelöscht" }, ...errors },
});

const Submission = z
  .object({
    id: z.string(),
    repair: z.boolean().describe("Überdeckt ein eingebautes Rezept"),
    title: z.string().describe("Titel des Pull Requests"),
    findings: z.array(
      z.object({ file: z.string(), line: z.number().int(), kind: z.string(), text: z.string() }),
    ),
    readme: z.boolean(),
    testRun: z
      .object({ at: z.string(), found: z.number().int(), samples: z.number().int() })
      .nullable()
      .describe("Bestandener Testlauf des aktuellen Stands"),
    state: z
      .object({
        status: z.enum(["code", "running", "done", "error"]),
        code: z.string().optional(),
        url: z.string().optional(),
        expiresAt: z.string().optional(),
        step: z.string().optional(),
        pr: z.string().optional(),
        message: z.string().optional(),
      })
      .nullable()
      .describe("Laufende oder letzte Einreichung"),
  })
  .openapi("RecipeSubmission");

const getSubmissionRoute = createRoute({
  method: "get",
  path: "/recipes/{id}/submission",
  tags: ["Recipes"],
  summary: "Einreichen als Pull Request: Prüfung, Testlauf und Stand",
  request: { params: idParam },
  responses: { 200: json(Submission), ...errors },
});

const postSubmissionRoute = createRoute({
  method: "post",
  path: "/recipes/{id}/submission",
  tags: ["Recipes"],
  summary: "Einreichen starten: Code für die Anmeldung bei GitHub (nur aus der Oberfläche)",
  request: {
    params: idParam,
    ...body(z.object({ findingsReviewed: z.boolean() }).strict().openapi("RecipeSubmissionInput")),
  },
  responses: { 200: json(Submission), ...errors },
});

const postTestRoute = createRoute({
  method: "post",
  path: "/recipes/{id}/test",
  tags: ["Recipes"],
  summary: "Testlauf eines Rezepts: listen und bis zu zwei zur Probe laden, nichts speichern",
  request: {
    params: idParam,
    ...body(
      z.object({ accountId: z.string().nullable().optional() }).strict().openapi("RecipeTestInput"),
    ),
  },
  responses: {
    200: json(
      z
        .object({
          status: z.string(),
          outcome: z.enum(["passed", "login_required", "no_invoice", "failed"]),
          found: z.number().int(),
          invoices: z.array(
            z
              .object({
                id: z.string(),
                date: z.string(),
                amount: z.number().nullable(),
                currency: z.string(),
                title: z.string().nullable(),
                documentKind: z.string(),
              })
              .passthrough(),
          ),
          samples: z.array(
            z
              .object({
                id: z.string(),
                kind: z.string(),
                documentKind: z.string(),
                bytes: z.number().int(),
                filename: z.string().nullable(),
              })
              .passthrough(),
          ),
          errors: z.array(z.object({ step: z.string(), message: z.string() })),
          log: z.array(z.string()),
        })
        .passthrough()
        .openapi("RecipeTest"),
    ),
    ...errors,
  },
});

export function registerRecipes(api: OpenAPIHono, service: Service) {
  api.openapi(getRecipeSource, async (c) =>
    c.json(await service.getRecipeSource(c.req.valid("param").id), 200),
  );
  api.openapi(getSubmissionRoute, async (c) =>
    c.json(await service.getSubmission(c.req.valid("param").id), 200),
  );
  api.openapi(postSubmissionRoute, async (c) =>
    c.json(await service.startSubmission(c.req.valid("param").id, c.req.valid("json")), 200),
  );
  api.openapi(postTestRoute, async (c) =>
    c.json(
      await service.testRecipe(c.req.valid("param").id, {
        accountId: c.req.valid("json").accountId,
      }),
      200,
    ),
  );
  api.openapi(deleteRecipe, async (c) => {
    await service.deleteOwnRecipe(c.req.valid("param").id);
    return c.body(null, 204);
  });
  api.openapi(getRecipes, (c) =>
    c.json({ data: service.listRecipes(), errors: service.recipeErrors() }, 200),
  );
}
