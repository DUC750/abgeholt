/**
 * Nachprüfung 5 zu #64, Sicherheit: „Erneut versuchen“ mit leerer Kennung. `listDeliveries` filtert nur nach einer
 * gesetzten `id` (`filter.id ? … : undefined`); käme eine leere Kennung bis zum Neulesen, wäre die Antwort die
 * neueste Zustellung überhaupt. Heute hält die erste Abfrage in `retryDelivery` sie auf. Absicherung: auf dem
 * geprüften Stand grün.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { createApi } from "../src/server/api.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { handleMcpRequest } from "../src/server/mcp/server.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { releasedAccount, testDir } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [{ name: "token", label: "API-Token" }],
  async listInvoices({ secrets }) {
    return [{ id: `${secrets.token}-1`, date: "2026-10-02", total: 100, title: "Oktober" }];
  },
  async download(_ctx, invoice) {
    return { bytes: pdf(invoice.id), filename: `${invoice.id}.pdf` };
  },
});

let db: Db;
let cleanup: () => Promise<void>;
let clock: Date;
let answer: () => number;
let calls: string[];
let service: Service;

beforeEach(async () => {
  const t = await testDir("target-accounts-retry-empty-id");
  cleanup = t.cleanup;
  clock = new Date("2026-12-01T10:00:00Z");
  answer = () => 500;
  calls = [];
  db = openDb(`${t.dir}/abgeholt.db`);
  service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
    now: () => clock,
    fetch: (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: answer() });
    }) as unknown as typeof fetch,
  });
});

afterEach(async () => {
  await service.idle();
  db.$client.close();
  await cleanup();
});

/** Eine wartende Zustellung nach einem 500; danach würde das Ziel annehmen */
async function pendingDelivery() {
  const a = await releasedAccount(service, {
    recipeId: "beispiel",
    name: "A",
    secrets: { token: "a" },
  });
  const hook = await service.createWebhook({
    name: "Ziel",
    url: "https://ziel.example/upload",
    accounts: "all",
  });
  await service.startRun(a.id, { since: "2026-01-01" });
  await service.idle();
  const [pending] = service.listDeliveries({ webhookId: hook.id, status: "pending" });
  expect(pending).toBeDefined();
  answer = () => 201;
  calls = [];
  clock = new Date("2026-12-02T10:00:00Z");
  return pending!;
}

async function mcpResend(token: string, delivery: unknown) {
  const response = await handleMcpRequest(
    service,
    new Request("http://localhost/api/mcp", {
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
        params: { name: "resend", arguments: { delivery } },
      }),
    }),
  );
  return response.text();
}

describe("Nachprüfung 5 #64: Erneut versuchen mit leerer Kennung", () => {
  it("Absicherung: MCP resend mit leerer Kennung meldet einen Fehler, sendet nichts und nennt keine andere Zustellung", async () => {
    const pending = await pendingDelivery();
    await service.setAccessEnabled(true);
    const { token } = await service.createAccessToken({ name: "Agent", scopes: ["fetch"] });
    const text = await mcpResend(token, "");
    expect(text).toContain('"isError":true');
    expect(text).not.toContain('"status":"sent"');
    expect(calls).toEqual([]);
    expect(service.listDeliveries({ id: pending.id })[0]?.status).toBe("pending");
  });

  it("Absicherung: REST mit leerem Pfadstück erreicht keine Zustellung und sendet nichts", async () => {
    const pending = await pendingDelivery();
    const response = await createApi(service).request("http://localhost/deliveries//retry", {
      method: "POST",
      headers: { host: "localhost" },
    });
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain(pending.id);
    expect(calls).toEqual([]);
  });
});
