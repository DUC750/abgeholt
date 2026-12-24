/** Review zu den unlesbaren Geheimnissen: Wechsel zur Quelle, und was bei der Zustellung nie passieren darf. */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe, defineBrowserRecipe } from "../src/recipe/contract.ts";
import { createApp } from "../src/server/app.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
import { createService } from "../src/server/service.ts";
import { releasedAccount, testDir } from "./helpers.ts";

let dir: string;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ dir, cleanup } = await testDir("unreadable-secrets-review"));
});
afterEach(() => cleanup());

describe("Konto mit unlesbaren Zugangsdaten auf eine Quelle umstellen", () => {
  it("ist danach lesbar, denn bei einem Rezept ohne eigene Geheimnisse gibt es nichts neu einzugeben", async () => {
    const start = () =>
      createApp({
        dataDir: dir,
        recipesDir: "recipes",
        credentialSourcesDir: "credential-sources",
        deliveryIntervalMs: 0,
      });
    const first = await start();
    const { id } = await first.service.createAccount({
      recipeId: "github",
      name: "GitHub",
      secrets: { "login.username": "ich@example.com", "login.password": "geheim" },
    });
    await first.close();
    await rm(join(dir, "secret.key"));
    const app = await start();
    try {
      // wie das Formular: keine Felder für Geheimnisse, nur die Quelle
      const account = await app.service.updateAccount(id, {
        secrets: {},
        credentialMode: "source",
        credentialTemplate: "bw",
        credentialRef: "github.com",
      });
      expect(account).toMatchObject({ credentialMode: "source", secretsUnreadable: false });
    } finally {
      await app.close();
    }
  });
});

/** Wie ein eigenes Rezept: automatische Anmeldung und zusätzlich ein eigenes Geheimnis */
const withOwnSecret = defineBrowserRecipe({
  id: "eigenes",
  name: "Eigenes",
  version: "1.0.0",
  hosts: ["example.com"],
  secrets: [{ name: "token", label: "API-Token" }],
  loginUrl: "https://example.com/login",
  async isLoggedIn() {
    return false;
  },
  async login() {},
  async listInvoices() {
    return [];
  },
  async download() {
    return { bytes: new Uint8Array(), filename: "x.pdf" };
  },
});

describe("Speichern ohne Eingaben lässt Unlesbares liegen, der passende Schlüssel bringt es zurück", () => {
  const own = withOwnSecret.secrets;
  it.each([
    ["im Modus „Hier eingeben“", [], { credentialMode: "stored" as const }],
    [
      "beim Wechsel zur Quelle, wenn das Rezept eigene Geheimnisse hat",
      own,
      { credentialMode: "source" as const, credentialTemplate: "bw", credentialRef: "x" },
    ],
  ])("%s", async (_, secrets, change) => {
    const db = openDb(join(dir, "abgeholt.db"));
    try {
      const service = async () =>
        createService({
          db,
          dataDir: dir,
          recipes: new Map([["eigenes", { recipe: { ...withOwnSecret, secrets }, readme: null }]]),
          cipher: await loadCipher(dir),
          credentialSources: [{ id: "bw" }],
        } as unknown as Parameters<typeof createService>[0]);
      const first = await service();
      const { id } = await first.createAccount({
        recipeId: "eigenes",
        name: "E",
        secrets: { token: "t", "login.username": "ich", "login.password": "geheim" },
      });
      const key = await readFile(join(dir, "secret.key"), "utf8");
      await rm(join(dir, "secret.key"));
      const second = await service();
      // wie das Formular mit leeren Feldern
      const account = await second.updateAccount(id, { name: "E2", secrets: {}, ...change });
      expect(account.secretsUnreadable).toBe(true);
      await writeFile(join(dir, "secret.key"), key);
      const restored = await (await service()).getAccount(id);
      expect(restored.secretNames).toContain("login.password");
    } finally {
      db.$client.close();
    }
  });
});

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [{ name: "token", label: "API-Token" }],
  async listInvoices() {
    return [{ id: "r-1", date: "2026-10-02", total: 100, title: "Oktober" }];
  },
  async download() {
    return { bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF\n"), filename: "r-1.pdf" };
  },
});

/** Ein Dienst mit Webhook- und E-Mail-Ziel, deren Zustellung nach einem 500 bzw. 451 wartet */
async function waitingDeliveries(db: Db, cipher: Cipher) {
  let clock = new Date("2026-12-01T10:00:00Z");
  const sent: string[] = [];
  const options = (current: Cipher) =>
    ({
      db,
      dataDir: dir,
      recipes: new Map([["beispiel", { recipe, readme: null }]]),
      cipher: current,
      now: () => clock,
      fetch: (async (url: string) => {
        sent.push(String(url));
        return new Response("{}", { status: 500 });
      }) as unknown as typeof fetch,
      sendMail: async () => {
        sent.push("mail");
        return { ok: false, code: 451, error: "451 Try again later" };
      },
    }) as unknown as Parameters<typeof createService>[0];
  const service = createService(options(cipher));
  await service.saveSmtpSettings({
    source: "own",
    host: "127.0.0.1",
    port: 2525,
    user: "ich@example.com",
    password: "geheim",
  });
  const hook = await service.createWebhook({
    name: "H",
    url: "https://example.com/hook",
    headers: { Authorization: "geheim" },
  });
  const mail = await service.createWebhook({
    kind: "email",
    name: "M",
    to: "buchhaltung@example.com",
    subject: "Rechnung",
  });
  const account = await releasedAccount(service, {
    recipeId: "beispiel",
    name: "A",
    secrets: { token: "t" },
  });
  await service.startRun(account.id, { since: "2026-01-01" });
  await service.idle();
  sent.length = 0;
  clock = new Date("2026-12-02T10:00:00Z");
  return { options, sent, hook, mail };
}

describe("Zustellung nach verlorenem secret.key", () => {
  it("sendet nichts, weder ohne Header noch ohne Zugang, und nennt den Grund", async () => {
    const db = openDb(join(dir, "abgeholt.db"));
    try {
      const { options, sent, hook, mail } = await waitingDeliveries(db, await loadCipher(dir));
      await rm(join(dir, "secret.key"));
      const service = createService(options(await loadCipher(dir)));
      await service.processDueDeliveries();
      expect(sent).toEqual([]);
      expect(service.listDeliveries({ webhookId: hook.id })[0]).toMatchObject({
        status: "failed",
        lastErrorCode: "secret_unreadable",
      });
      // Fehlt nur der Zugang zum Senden, wartet die Mail auf das Neu-Hinterlegen
      expect(service.listDeliveries({ webhookId: mail.id })[0]).toMatchObject({
        status: "pending",
        lastErrorCode: "secret_unreadable",
      });
    } finally {
      db.$client.close();
    }
  });
});
