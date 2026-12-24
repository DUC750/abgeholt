/**
 * secret.key fehlt oder passt nicht (etwa eine Sicherung ohne ihn): Die App bleibt bedienbar, sagt, was neu
 * hinterlegt werden muss, gibt keine Geheimnisse aus und löscht nichts ungefragt.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db/index.ts";
import { accounts, settings, webhooks } from "../src/server/db/schema.ts";
import { UnreadableSecretError } from "../src/server/secrets.ts";
import { preparationFailed } from "../src/server/webhook/deliver.ts";
import { testDir } from "./helpers.ts";

type App = Awaited<ReturnType<typeof createApp>>;
let app: App;
let dir: string;
let cleanup: () => Promise<void>;
let apiId: string;
let browserId: string;
let emptyId: string;
let hookId: string;

const start = () => createApp({ dataDir: dir, recipesDir: "recipes", deliveryIntervalMs: 0 });

async function call(method: string, path: string, body?: unknown) {
  const response = await app.app.request(`http://localhost/api/v1${path}`, {
    method,
    headers: { host: "localhost", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
}

/** Alle Chiffrate, um zu sehen, dass Lesen und Umbenennen nichts überschreiben */
function stored() {
  const db = openDb(join(dir, "abgeholt.db"));
  const rows = {
    accounts: db.select().from(accounts).all(),
    webhooks: db.select().from(webhooks).all(),
    settings: db.select().from(settings).all(),
  };
  db.$client.close();
  return {
    accounts: rows.accounts.map((a) => [a.id, a.secretsCiphertext, a.sessionCiphertext]).sort(),
    webhooks: rows.webhooks.map((w) => [w.id, w.headersCiphertext]),
    settings: rows.settings.map((s) => [s.key, s.valueCiphertext]).sort(),
  };
}

let before: ReturnType<typeof stored>;

beforeAll(async () => {
  const t = await testDir("unreadable-secrets");
  dir = t.dir;
  cleanup = t.cleanup;
  app = await start();
  const account = async (body: object) => (await call("POST", "/accounts", body)).json.id;
  apiId = await account({ recipeId: "cloudflare", name: "A", secrets: { token: "streng-geheim" } });
  browserId = await account({
    recipeId: "github",
    name: "B",
    secrets: { "login.username": "ich@example.com", "login.password": "streng-geheim" },
  });
  await call("PUT", `/accounts/${browserId}/session`, { cookies: [], origins: [] });
  emptyId = await account({ recipeId: "amazon-de", name: "C" });
  hookId = (
    await call("POST", "/webhooks", {
      name: "H",
      url: "https://example.com/hook",
      headers: { Authorization: "streng-geheim" },
    })
  ).json.id;
  await call("PUT", "/settings/mail", {
    host: "imap.example.com",
    port: 993,
    user: "ich@example.com",
    password: "streng-geheim",
  });
  await call("PUT", "/settings/smtp", {
    source: "own",
    host: "smtp.example.com",
    port: 465,
    user: "ich@example.com",
    password: "streng-geheim",
  });
  await call("PUT", "/settings/schedule", { enabled: true, time: "06:00" });
  await call("PUT", "/settings/window", { open: "browser" });
  await call("PUT", "/settings/access", { enabled: true });
  await app.close();
  await rm(join(dir, "secret.key"));
  before = stored();
  app = await start();
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

describe("secret.key fehlt oder passt nicht", () => {
  it("Konten erscheinen und sagen, was neu hinterlegt werden muss", async () => {
    const r = await call("GET", "/accounts");
    expect(r.status).toBe(200);
    expect(r.text).not.toContain("streng-geheim");
    const [a, b, c] = r.json.data;
    expect(a).toMatchObject({ secretsUnreadable: true, sessionUnreadable: false });
    expect(a.secretNames).toEqual([]);
    expect(b).toMatchObject({ secretsUnreadable: true, sessionUnreadable: true });
    expect(b.sessionSavedAt).toBeNull();
    // Nie etwas hinterlegt: nichts verloren
    expect(c).toMatchObject({ id: emptyId, secretsUnreadable: false, sessionUnreadable: false });
    expect((await call("GET", `/accounts/${apiId}`)).status).toBe(200);
  });

  it("Ziele und Einstellungen bleiben lesbar und melden Unlesbares", async () => {
    const hooks = await call("GET", "/webhooks");
    expect(hooks.status).toBe(200);
    expect(hooks.json.data[0]).toMatchObject({ headersUnreadable: true, headerNames: [] });
    for (const path of ["/settings/mail", "/settings/smtp"]) {
      const r = await call("GET", path);
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ data: null, unreadable: true });
    }
    for (const path of ["/settings/schedule", "/settings/access"]) {
      const r = await call("GET", path);
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ enabled: false, unreadable: true });
    }
    expect((await call("GET", "/settings/window")).status).toBe(200);
  });

  it("Eine Zustellung ohne lesbare Header scheitert mit eigenem Code", () => {
    const result = preparationFailed(new UnreadableSecretError());
    expect(result).toMatchObject({ outcome: "failed", messageCode: "secret_unreadable" });
  });

  it("Testen sagt 409 mit Code statt 500", async () => {
    for (const path of ["/settings/mail/test", "/settings/smtp/test"]) {
      const r = await call("POST", path);
      expect(r.status).toBe(409);
      expect(r.json.error.messageCode).toBe("secret_unreadable");
    }
  });

  it("Ein Abruf scheitert mit Meldung, statt hängen zu bleiben", async () => {
    const run = await call("POST", `/accounts/${apiId}/runs`, {});
    expect(run.status).toBe(202);
    await app.service.idle();
    const done = await call("GET", `/runs/${run.json.id}`);
    expect(done.json.status).toBe("failed");
    expect(done.json.errors[0].message).toContain("secret.key");
  });

  it("Lesen und Umbenennen überschreiben nichts Gespeichertes", async () => {
    await call("PATCH", `/accounts/${apiId}`, { name: "A2", secrets: { token: "" } });
    await call("PATCH", `/accounts/${browserId}`, { name: "B2" });
    const renamed = await call("PATCH", `/webhooks/${hookId}`, { name: "H2", headers: {} });
    expect(renamed.status).toBe(200);
    expect(stored()).toEqual(before);
  });

  it("Neu Hinterlegtes gilt", async () => {
    const a = await call("PATCH", `/accounts/${apiId}`, { secrets: { token: "neu" } });
    expect(a.json).toMatchObject({ secretsUnreadable: false, secretNames: ["token"] });
    await call("PUT", `/accounts/${browserId}/session`, { cookies: [], origins: [] });
    expect((await call("GET", `/accounts/${browserId}`)).json.sessionUnreadable).toBe(false);
    const h = await call("PATCH", `/webhooks/${hookId}`, { headers: { "X-Key": "neu" } });
    expect(h.json).toMatchObject({ headersUnreadable: false, headerNames: ["X-Key"] });
    const mail = { host: "imap.example.com", port: 993, user: "ich@example.com" };
    expect((await call("PUT", "/settings/mail", mail)).status).toBe(400);
    expect((await call("PUT", "/settings/mail", { ...mail, password: "neu" })).status).toBe(200);
    const smtp = { source: "own", host: "smtp.example.com", port: 465, user: "ich@example.com" };
    expect((await call("PUT", "/settings/smtp", { ...smtp, password: "neu" })).status).toBe(200);
    const plan = await call("PUT", "/settings/schedule", { enabled: true, time: "07:00" });
    expect(plan.json.unreadable).toBeUndefined();
  });
});
