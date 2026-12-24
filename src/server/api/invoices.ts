/** REST: Rechnungen. Teil von createApi (../api.ts). */
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { contentTypes } from "../../recipe/file-kind.ts";
import type { Service } from "../service.ts";
import { errors, Invoice, idParam, json } from "./schemas.ts";

/** Filter der Liste; der Export nimmt dieselben */
const filterQuery = z.object({
  recipeId: z.string().optional(),
  accountId: z.string().optional(),
  documentKind: z.string().optional(),
  from: z.string().date().optional().describe("Rechnungsdatum ab (YYYY-MM-DD), einschließlich"),
  to: z.string().date().optional().describe("Rechnungsdatum bis (YYYY-MM-DD), einschließlich"),
  q: z.string().optional().describe("Teil von Nummer, Titel oder Kontoname"),
});

const getInvoices = createRoute({
  method: "get",
  path: "/invoices",
  tags: ["Invoices"],
  summary: "Rechnungen auflisten, neueste zuerst",
  request: {
    query: filterQuery.extend({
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
        sums: z
          .array(z.object({ currency: z.string(), total: z.number().int() }))
          .describe("Summen in Cent über alle passenden Rechnungen"),
        months: z.array(z.string()).describe("Monate (YYYY-MM) aller Rechnungen, neueste zuerst"),
        kinds: z.array(z.string()).describe("Dokumentenarten aller Rechnungen"),
      }),
    ),
  },
});

const getInvoicesExport = createRoute({
  method: "get",
  path: "/invoices/export",
  tags: ["Invoices"],
  summary: "Die passenden Rechnungen als ZIP mit CSV",
  request: {
    query: filterQuery.extend({
      language: z
        .enum(["de", "en"])
        .optional()
        .describe("Sprache und Zahlenformat der CSV; Vorgabe de"),
    }),
  },
  responses: {
    200: { description: "ZIP", content: { "application/zip": { schema: z.any() } } },
    ...errors,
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
  // Vor /invoices/{id}, sonst gälte „export“ als Kennung
  api.openapi(getInvoicesExport, (c) => {
    // Ein Link oder eine Weiterleitung einer fremden Seite schickt keinen Origin, den localGuard prüfen könnte, und
    // legte so alle Rechnungen in den Download-Ordner. Browser nennen die Herkunft in Sec-Fetch-Site
    // (https://www.w3.org/TR/fetch-metadata/); Programme ohne Browser schicken den Header nicht.
    const site = c.req.header("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none")
      return c.json({ error: { code: "forbidden", message: "Origin nicht erlaubt" } }, 403);
    const { stream, filename } = service.exportInvoices(c.req.valid("query"));
    return c.body(stream as ReadableStream<Uint8Array<ArrayBuffer>>, 200, {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Content-Type-Options": "nosniff",
    });
  });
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
