/**
 * Konten je Ziel (#64), Wettläufe: Eine bestätigt verworfene Zustellung geht auch dann nicht mehr raus, wenn der
 * Zustell-Durchlauf schon läuft; ein Konto, das zwischen Prüfung und Speichern verschwindet, gibt 400 statt eines
 * Datenbankfehlers. Aus der Prüfung (Befunde S3, H1) übernommen.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { releasedAccount, testDir, until } from "./helpers.ts";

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

let service: Service;
let db: Db;
let cleanup: () => Promise<void>;
let options: Parameters<typeof createService>[0];
/** Zustellversuche, die beim Ziel ankamen */
let calls: string[];
/** Ist gesetzt, wartet der erste Versuch, bis release() gerufen wird */
let gate: Promise<void> | null;
let release: () => void;

beforeEach(async () => {
  const t = await testDir("target-accounts-delivery");
  cleanup = t.cleanup;
  calls = [];
  gate = null;
  release = () => {};
  db = openDb(`${t.dir}/abgeholt.db`);
  options = {
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
    now: () => new Date("2026-12-01T10:00:00Z"),
    fetch: (async (url: string) => {
      calls.push(String(url));
      if (gate && calls.length === 1) await gate;
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch,
  };
  service = createService(options);
});

afterEach(async () => {
  release();
  await service.idle();
  db.$client.close();
  await cleanup();
});

const account = (name: string, token: string) =>
  releasedAccount(service, { recipeId: "beispiel", name, secrets: { token } });

describe("Zustellung nach dem Abwählen", () => {
  it("ein bestätigt abgewähltes Konto schickt keine weitere Rechnung an das Ziel, auch wenn der Zustell-Durchlauf schon läuft, damit Verworfenes nicht doch rausgeht", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const hook = await service.createWebhook({
      name: "Ziel",
      url: "https://ziel.example/upload",
      accounts: [a.id, b.id],
    });
    // Das Ziel ist langsam: der erste Versuch hängt, der zweite steht schon im Durchlauf
    gate = new Promise<void>((r) => {
      release = r;
    });
    await service.startRun(b.id, { since: "2026-01-01" });
    await until(
      () => calls.length,
      (n) => n === 1,
    );
    await expect(
      service.setWebhookAccount(hook.id, b.id, { selected: false }),
    ).rejects.toMatchObject({ status: 409, params: { count: 2 } });
    await service.setWebhookAccount(hook.id, b.id, { selected: false, discardOpen: true });
    expect(service.listDeliveries({ webhookId: hook.id })).toEqual([]);
    release();
    await service.idle();
    // Der hängende Versuch lässt sich nicht zurückholen; der zweite, verworfene geht nicht mehr raus
    expect(calls).toHaveLength(1);
  });
});

describe("Erneut versuchen", () => {
  it("findet die Zustellung auch hinter den neuesten 100, damit „Jetzt senden“ bei vielen Zustellungen eine Antwort hat", async () => {
    const hook = await service.createWebhook({ name: "Ziel", url: "https://ziel.example/upload" });
    await Bun.write(`${options.dataDir}/x.pdf`, pdf("x"));
    const sql = db.$client;
    for (let i = 0; i <= 100; i++) {
      sql.run(
        `INSERT INTO invoices (id, recipe_id, invoice_id, date, kind, path, sha256, size) VALUES ('i${i}', 'beispiel', 'x-${i}', '2026-11-01', 'pdf', 'x.pdf', 'h', 1)`,
      );
      // Die älteste ist gescheitert, die 100 neueren sind zugestellt
      sql.run(
        `INSERT INTO deliveries (id, webhook_id, invoice_id, status, created_at) VALUES ('d${i}', '${hook.id}', 'i${i}', '${i === 0 ? "failed" : "sent"}', '2026-11-${String(1 + Math.floor(i / 10)).padStart(2, "0")}T00:00:${String(i % 60).padStart(2, "0")}.000Z')`,
      );
    }
    await expect(service.retryDelivery("d0")).resolves.toMatchObject({ id: "d0" });
  });
});

describe("Konto verschwindet während des Speicherns", () => {
  it("ein Konto, das zwischen Prüfung und Speichern gelöscht wird, gibt 400 statt eines Datenbankfehlers, damit die Person eine verständliche Meldung sieht", async () => {
    const a = await account("A", "a");
    const real = options.cipher;
    // Während die Header verschlüsselt werden (await), löscht eine zweite Anfrage das Konto
    const racing: Cipher = {
      ...real,
      encrypt: async (value) => {
        service.deleteAccount(a.id);
        return real.encrypt(value);
      },
    };
    const raced = createService({ ...options, cipher: racing });
    await expect(
      raced.createWebhook({ name: "Ziel", url: "https://ziel.example/upload", accounts: [a.id] }),
    ).rejects.toMatchObject({ status: 400, messageCode: "target_account_unknown" });
    expect(await service.listWebhooks()).toEqual([]);
  });

  it("dasselbe beim Ändern eines Ziels, damit auch dort 400 statt eines Datenbankfehlers kommt", async () => {
    const a = await account("A", "a");
    const hook = await service.createWebhook({ name: "Ziel", url: "https://ziel.example/upload" });
    const real = options.cipher;
    const racing: Cipher = {
      ...real,
      encrypt: async (value) => {
        service.deleteAccount(a.id);
        return real.encrypt(value);
      },
    };
    const raced = createService({ ...options, cipher: racing });
    await expect(
      raced.updateWebhook(hook.id, { name: "Neu", headers: { X: "y" }, accounts: [a.id] }),
    ).rejects.toMatchObject({ status: 400, messageCode: "target_account_unknown" });
    expect(await service.getWebhook(hook.id)).toMatchObject({ name: "Ziel", accounts: "all" });
  });
});
