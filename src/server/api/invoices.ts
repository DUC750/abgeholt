/** REST: Rechnungen. Teil von createApi (../api.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { contentTypes } from "../../recipe/file-kind.ts";
import type { Service } from "../service.ts";
import { errors, Invoice, idParam, json } from "./schemas.ts";

const getInvoices = createRoute({
  method: "get",
  path: "/invoices",
  tags: ["Invoices"],
  summary: "Rechnungen auflisten, neueste zuerst",
  request: {
    query: z.object({
      recipeId: z.string().optional(),
      accountId: z.string().optional(),
      documentKind: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }),
  },
  responses: {
    200: json(
      z.object({
        data: z.array(Invoice),
        total: z.number().int(),
        limit: z.number().int(),
        offset: z.number().int(),
      }),
    ),
  },
});

const getInvoicesId = createRoute({
  method: "get",
  path: "/invoices/{id}",
  tags: ["Invoices"],
  summary: "Rechnung lesen",
  request: { params: idParam },
  responses: { 200: json(Invoice), ...errors },
});

const getInvoicesIdFile = createRoute({
  method: "get",
  path: "/invoices/{id}/file",
  tags: ["Invoices"],
  summary: "Datei des Dokuments (PDF, XML oder CSV)",
  request: {
    params: idParam,
    query: z.object({ download: z.enum(["1"]).optional() }),
  },
  responses: {
    200: {
      description: "Die Datei",
      content: {
        "application/pdf": { schema: z.any() },
        "application/xml": { schema: z.any() },
        "text/csv": { schema: z.any() },
      },
    },
    ...errors,
  },
});

export function registerInvoices(api: OpenAPIHono, service: Service) {
  api.openapi(getInvoices, (c) => c.json(service.listInvoices(c.req.valid("query")), 200));
  api.openapi(getInvoicesId, (c) => c.json(service.getInvoice(c.req.valid("param").id), 200));
  api.openapi(getInvoicesIdFile, async (c) => {
    const file = await service.getInvoiceFile(c.req.valid("param").id);
    const disposition = c.req.valid("query").download ? "attachment" : "inline";
    return c.body(file.bytes as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": contentTypes[file.kind],
      "Content-Disposition": `${disposition}; filename="${file.filename}"`,
      "X-Content-Type-Options": "nosniff",
      // XML im Rahmen der UI anzeigen, ohne Skripte darin auszuführen. Nicht für PDF: In einem
      // sandbox-Dokument verweigert Chrome seinen PDF-Viewer, die Vorschau bliebe leer.
      ...(file.kind === "xml"
        ? { "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'" }
        : {}),
    });
  });
}
