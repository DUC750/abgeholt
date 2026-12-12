/**
 * Konten je Ziel (#64), „Erneut versuchen“ (REST `POST /deliveries/{id}/retry`, MCP `resend`) an einer Zustellung,
 * die während des Durchlaufs verworfen wird: Der zweite Aufruf kommt in die Lücke des Entschlüsselns der Header, wie
 * eine zweite HTTP-Anfrage sie trifft. Aus der Nachprüfung 4 übernommen.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { createApi } from "../src/server/api.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { webhooks } from "../src/server/db/schema.ts";
import { handleMcpRequest } from "../src/server/mcp/server.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { releasedAccount, testDir } from "./helpers.ts";

const SECRET = "Bearer geheim-pruef4";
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
let dir: string;
let cleanup: () => Promise<void>;
let clock: Date;
let answer: () => number;
let calls: string[];
let service: Service;
let trigger: string | null;
let race: () => unknown;

beforeEach(async () => {
  const t = await testDir("target-accounts-retry");
  dir = t.dir;
  cleanup = t.cleanup;
  clock = new Date("2026-12-01T10:00:00Z");
  answer = () => 500;
  calls = [];
  trigger = null;
  race = () => undefined;
  db = openDb(`${dir}/abgeholt.db`);
  const real = await loadCipher(dir);
  const racing: Cipher = {
    ...real,
    decrypt: async (ciphertext) => {
      if (trigger !== null && ciphertext === trigger) {
        trigger = null;
        await race();
      }
      return real.decrypt(ciphertext);
    },
  };
  service = createService({
    db,
    dataDir: dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: racing,
    now: () => clock,
    fetch: (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: answer() });
    }) as unknown as typeof fetch,
  });
});

afterEach(async () => {
  await service.idle();
  await service.processDueDeliveries();
  db.$client.close();
  await cleanup();
});

/** Ziel nur für A und B; die Rechnung von B wartet nach einem 500 auf die Wiederholung */
async function pendingDelivery() {
  const a = await releasedAccount(service, {
    recipeId: "beispiel",
    name: "A",
    secrets: { token: "a" },
  });
  const b = await releasedAccount(service, {
    recipeId: "beispiel",
    name: "B",
    secrets: { token: "b" },
  });
  const hook = await service.createWebhook({
    name: "Ziel",
    url: "https://ziel.example/upload",
    headers: { Authorization: SECRET },
    accounts: [a.id, b.id],
  });
  await service.startRun(b.id, { since: "2026-01-01" });
  await service.idle();
  const [pending] = service.listDeliveries({ webhookId: hook.id, status: "pending" });
  expect(pending).toBeDefined();
  answer = () => 201;
  calls = [];
  clock = new Date("2026-12-02T10:00:00Z");
  const headers = db.select().from(webhooks).where(eq(webhooks.id, hook.id)).get()!;
  return { a, b, hook, delivery: pending!, headersCiphertext: headers.headersCiphertext };
}

async function rest(method: string, path: string) {
  const response = await createApi(service).request(`http://localhost${path}`, {
    method,
    headers: { host: "localhost" },
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
}

async function mcp(token: string, name: string, args: unknown) {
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
        params: { name, arguments: args },
      }),
    }),
  );
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
}

describe("REST: POST /deliveries/{id}/retry während des Verwerfens", () => {
  it("antwortet mit 404 delivery_not_found im Fehlerformat der API, ohne Header des Ziels und ohne Senden, damit Programme eine verständliche Antwort bekommen", async () => {
    const { b, hook, delivery, headersCiphertext } = await pendingDelivery();
    trigger = headersCiphertext;
    race = () => service.setWebhookAccount(hook.id, b.id, { selected: false, discardOpen: true });
    const response = await rest("POST", `/deliveries/${delivery.id}/retry`);
    expect(trigger).toBeNull();
    expect(calls).toEqual([]);
    expect(response.status).toBe(404);
    expect(response.json).toMatchObject({
      error: { code: "not_found", messageCode: "delivery_not_found" },
    });
    expect(response.text).not.toContain("geheim-pruef4");
  });

  it("sieht 404 für den Pfad in der OpenAPI-Beschreibung vor, damit Programme damit rechnen", async () => {
    const doc = (await rest("GET", "/openapi.json")).json;
    expect(Object.keys(doc.paths["/deliveries/{id}/retry"].post.responses)).toContain("404");
  });

  it("gibt nicht eine andere Zustellung zurück, wenn das Paar währenddessen verworfen und per „Vorhandene senden“ neu angelegt wird, damit die Antwort zur angefragten Kennung gehört", async () => {
    const { b, hook, delivery, headersCiphertext } = await pendingDelivery();
    trigger = headersCiphertext;
    race = async () => {
      await service.setWebhookAccount(hook.id, b.id, { selected: false, discardOpen: true });
      await service.setWebhookAccount(hook.id, b.id, { selected: true });
      service.sendExisting(hook.id);
    };
    const response = await rest("POST", `/deliveries/${delivery.id}/retry`);
    expect(trigger).toBeNull();
    // Entweder die angefragte Zustellung oder 404; nie eine fremde Kennung mit 200
    if (response.status === 200) expect(response.json.id).toBe(delivery.id);
    else expect(response.status).toBe(404);
  });
});

describe("MCP resend während des Verwerfens", () => {
  it("meldet mit Recht fetch einen verständlichen Werkzeugfehler statt eines TypeError, ohne interne Daten, damit KI-Assistenten nicht abstürzen", async () => {
    const { b, hook, delivery, headersCiphertext } = await pendingDelivery();
    await service.setAccessEnabled(true);
    const { token } = await service.createAccessToken({ name: "Agent", scopes: ["fetch"] });
    trigger = headersCiphertext;
    race = () => service.setWebhookAccount(hook.id, b.id, { selected: false, discardOpen: true });
    const response = await mcp(token, "resend", { delivery: delivery.id });
    expect(trigger).toBeNull();
    expect(calls).toEqual([]);
    expect(response.status).toBe(200);
    expect(response.json.result.isError).toBe(true);
    expect(response.text).toContain("Zustellung nicht gefunden");
    expect(response.text).not.toMatch(/TypeError|undefined|geheim-pruef4|at \//);
  });
});

describe("Weitere Eingänge von retryDelivery", () => {
  it("ein ausgeschaltetes Ziel bekommt nichts; die Antwort ist die angefragte, wartende Zustellung, damit „Aus“ auch für „Jetzt senden“ gilt", async () => {
    const { hook, delivery } = await pendingDelivery();
    await service.updateWebhook(hook.id, { enabled: false });
    const response = await rest("POST", `/deliveries/${delivery.id}/retry`);
    expect(response.status).toBe(200);
    expect(response.json).toMatchObject({ id: delivery.id, status: "pending" });
    expect(calls).toEqual([]);
  });

  it("unbekannte Kennung, gelöschtes Ziel und schon Zugestelltes antworten mit 404 bzw. 409 ohne Senden, damit nichts doppelt oder ins Leere geht", async () => {
    expect((await rest("POST", "/deliveries/gibt-es-nicht/retry")).status).toBe(404);
    const { hook, delivery } = await pendingDelivery();
    await service.processDueDeliveries();
    expect(calls).toHaveLength(1);
    expect((await rest("POST", `/deliveries/${delivery.id}/retry`)).json).toMatchObject({
      error: { messageCode: "delivery_already_sent" },
    });
    service.deleteWebhook(hook.id);
    expect((await rest("POST", `/deliveries/${delivery.id}/retry`)).json).toMatchObject({
      error: { messageCode: "delivery_not_found" },
    });
    expect(calls).toHaveLength(1);
  });
});
