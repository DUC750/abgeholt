/**
 * Konten je Ziel (#64), Wettläufe innerhalb eines Zustellversuchs und beim Speichern: Was verworfen wird, während die
 * Header des Ziels entschlüsselt werden, geht nicht raus; ein Ziel, das während des Speicherns gelöscht wird, gibt
 * 404. Aus der Nachprüfung (Befunde N2, N1) übernommen.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { webhooks } from "../src/server/db/schema.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { releasedAccount, testDir } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [{ name: "token", label: "API-Token" }],
  async listInvoices({ secrets }) {
    return [
      { id: `${secrets.token}-2`, date: "2026-11-02", total: 100, title: "November" },
      { id: `${secrets.token}-1`, date: "2026-10-02", total: 100, title: "Oktober" },
    ];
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
/** Zustellversuche, die beim Ziel ankamen */
let calls: string[];
let services: Service[];

beforeEach(async () => {
  const t = await testDir("target-accounts-race");
  dir = t.dir;
  cleanup = t.cleanup;
  clock = new Date("2026-12-01T10:00:00Z");
  answer = () => 201;
  calls = [];
  services = [];
  db = openDb(`${dir}/abgeholt.db`);
});

afterEach(async () => {
  for (const s of services) await s.idle();
  db.$client.close();
  await cleanup();
});

async function makeService(cipher?: Cipher) {
  const service = createService({
    db,
    dataDir: dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: cipher ?? (await loadCipher(dir)),
    now: () => clock,
    fetch: (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: answer() });
    }) as unknown as typeof fetch,
  });
  services.push(service);
  return service;
}

const account = (service: Service, name: string, token: string) =>
  releasedAccount(service, { recipeId: "beispiel", name, secrets: { token } });

describe("Verwerfen während des Zustellversuchs", () => {
  it("eine Zustellung, die verworfen wird, während die Header des Ziels entschlüsselt werden, geht nicht raus, damit Verworfenes nicht doch zugestellt wird", async () => {
    const real = await loadCipher(dir);
    let armed = false;
    let headers: string | null = "";
    let service: Service;
    let b = "";
    let hookId = "";
    // Entschlüsseln ist asynchron: In dieser Lücke bestätigt eine zweite Anfrage das Abwählen des Kontos
    const racing: Cipher = {
      ...real,
      decrypt: async (ciphertext) => {
        if (armed && ciphertext === headers) {
          armed = false;
          await service.setWebhookAccount(hookId, b, { selected: false, discardOpen: true });
        }
        return real.decrypt(ciphertext);
      },
    };
    service = await makeService(racing);
    const a = await account(service, "A", "a");
    b = (await account(service, "B", "b")).id;
    const hook = await service.createWebhook({
      name: "Ziel",
      url: "https://ziel.example/upload",
      headers: { Authorization: "Bearer beispiel" },
      accounts: [a.id, b],
    });
    hookId = hook.id;
    headers = db.select().from(webhooks).where(eq(webhooks.id, hook.id)).get()!.headersCiphertext;
    // Das Ziel ist erst nicht erreichbar: die Rechnungen von B warten auf die Wiederholung
    answer = () => 500;
    await service.startRun(b, { since: "2026-01-01" });
    await service.idle();
    expect(service.listDeliveries({ webhookId: hook.id, status: "pending" })).toHaveLength(2);

    answer = () => 201;
    calls = [];
    clock = new Date("2026-12-02T10:00:00Z");
    armed = true;
    await service.processDueDeliveries();
    expect(service.listDeliveries({ webhookId: hook.id })).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("Ziel verschwindet während des Speicherns", () => {
  it("ein Ziel, das gelöscht wird, während seine Änderung verschlüsselt wird, gibt 404 statt eines Datenbankfehlers, damit die Person eine verständliche Meldung sieht", async () => {
    const service = await makeService();
    const a = await account(service, "A", "a");
    const hook = await service.createWebhook({ name: "Ziel", url: "https://ziel.example/upload" });
    const real = await loadCipher(dir);
    // Während die Header verschlüsselt werden (await), löscht eine zweite Anfrage das Ziel
    const racing: Cipher = {
      ...real,
      encrypt: async (value) => {
        service.deleteWebhook(hook.id);
        return real.encrypt(value);
      },
    };
    const raced = await makeService(racing);
    await expect(
      raced.updateWebhook(hook.id, { headers: { X: "y" }, accounts: [a.id] }),
    ).rejects.toMatchObject({ status: 404, messageCode: "target_not_found" });
  });
});
