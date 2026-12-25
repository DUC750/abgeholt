/** GET /invoices: Zeitraum, Suche und Summen über alle passenden Rechnungen, nicht nur die geladenen (#204) */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { insertInvoices } from "./invoice-rows.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;
let accountId: string;

beforeAll(async () => {
  const t = await testDir("invoice-filter");
  cleanup = t.cleanup;
  app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
  accountId = (await app.service.createAccount({ recipeId: "cloudflare", name: "Büro Müller" })).id;
  insertInvoices(t.dir, [
    // 600 neuere Rechnungen: die von 2024 liegen jenseits der 500, die die Oberfläche lädt
    ...Array.from({ length: 600 }, (_, n) => ({
      id: `neu-${n}`,
      date: "2026-05-01",
      total: 100,
    })),
    { id: "alt-1", date: "2024-01-01", total: 1000, accountId, title: "Jahresbeitrag" },
    { id: "alt-2", date: "2024-12-31", total: 500, currency: "USD", documentKind: "statement" },
    { id: "davor", date: "2023-12-31" },
    { id: "danach", date: "2025-01-01" },
  ]);
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

async function list(query: string) {
  const response = await app.app.request(`http://localhost/api/v1/invoices?${query}`, {
    headers: { host: "localhost" },
  });
  return { status: response.status, body: await response.json() };
}
const ids = (body: { data: { id: string }[] }) => body.data.map((i) => i.id);

describe("Rechnungen filtern", () => {
  it("Zeitraum mit beiden Grenzen einschließlich, auch jenseits der ersten 500", async () => {
    const { body } = await list("from=2024-01-01&to=2024-12-31&limit=500");
    expect(ids(body)).toEqual(["alt-2", "alt-1"]);
    expect(body.total).toBe(2);
  });

  it("nur von oder nur bis", async () => {
    expect(ids((await list("to=2024-01-01")).body)).toEqual(["alt-1", "davor"]);
    expect((await list("from=2025-01-01&limit=1")).body.total).toBe(601);
  });

  it("Summen je Währung über alle passenden, nicht nur die gelieferte Seite", async () => {
    const { body } = await list("from=2025-02-01&limit=10");
    expect(body.data).toHaveLength(10);
    expect(body.total).toBe(600);
    expect(body.sums).toEqual([{ currency: "EUR", total: 60000 }]);
  });

  it("Monate und Arten aller Rechnungen für die Auswahl, unabhängig vom Filter", async () => {
    const { body } = await list("from=2024-01-01&to=2024-01-31");
    expect(body.months).toEqual(["2026-05", "2025-01", "2024-12", "2024-01", "2023-12"]);
    expect(body.kinds.sort()).toEqual(["invoice", "statement"]);
  });

  it("Suche in Nummer, Titel und Kontoname, auch mit Umlaut in anderer Schreibung", async () => {
    expect(ids((await list("q=jahresbeitrag")).body)).toEqual(["alt-1"]);
    expect(ids((await list("q=ALT-2")).body)).toEqual(["alt-2"]);
    expect(ids((await list("q=m%C3%9CLLER")).body)).toEqual(["alt-1"]);
  });

  it("weist ein Datum ab, das keines ist", async () => {
    expect((await list("from=2024-02-30")).status).toBe(400);
    expect((await list("to=31.12.2024")).status).toBe(400);
  });

  it("das MCP-Werkzeug findet den Zeitraum auch jenseits der ersten 500", async () => {
    const found = await callInvoices({ from: "2024-01-01", to: "2024-12-31" });
    expect(found.count).toBe(2);
    expect(found.truncated).toBeUndefined();
  });

  it("das MCP-Werkzeug sucht über alle Rechnungen, nicht nur die neuesten 500", async () => {
    const found = await callInvoices({ search: "jahresbeitrag" });
    expect(found).toMatchObject({ count: 1, totalEuro: 10 });
    expect(found.invoices.map((i: { id: string }) => i.id)).toEqual(["alt-1"]);
  });

  it("das MCP-Werkzeug zählt und summiert alle und sagt, wenn die Liste gekürzt ist", async () => {
    const found = await callInvoices({ limit: 10 });
    expect(found).toMatchObject({ count: 604, totalEuro: 612 });
    expect(found.invoices).toHaveLength(10);
    expect(found.truncated).toContain("10 of 604");
  });
});

async function callInvoices(args: Record<string, unknown>) {
  await app.service.setAccessEnabled(true);
  const { token } = await app.service.createAccessToken({ name: "Test", scopes: ["read"] });
  const response = await app.app.request("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      host: "localhost",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "invoices", arguments: args },
    }),
  });
  const { result } = await response.json();
  return JSON.parse(result.content[0].text);
}
