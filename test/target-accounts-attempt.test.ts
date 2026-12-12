/**
 * Konten je Ziel (#64), Wettläufe in der Vorbereitung eines Zustellversuchs und in updateWebhook: Jeder Test schiebt
 * einen zweiten Aufruf in die Lücke eines await (Entschlüsseln), wie eine zweite HTTP-Anfrage sie trifft. Aus der
 * Nachprüfung 3 übernommen.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { settings, webhooks } from "../src/server/db/schema.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import type { OutgoingMail, SendResult } from "../src/server/smtp.ts";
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
let dir: string;
let cleanup: () => Promise<void>;
let clock: Date;
let answer: () => number;
let mailAnswer: () => SendResult;
let calls: string[];
let mails: OutgoingMail[];
let services: Service[];
/** Ciphertext, bei dessen Entschlüsseln der zweite Aufruf dazwischenkommt; null = nicht scharf */
let trigger: string | null;
let race: () => unknown;

beforeEach(async () => {
  const t = await testDir("target-accounts-attempt");
  dir = t.dir;
  cleanup = t.cleanup;
  clock = new Date("2026-12-01T10:00:00Z");
  answer = () => 500;
  mailAnswer = () => ({ ok: false, code: 451, error: "später", messageCode: "smtp_rejected" });
  calls = [];
  mails = [];
  services = [];
  trigger = null;
  race = () => undefined;
  db = openDb(`${dir}/abgeholt.db`);
});

afterEach(async () => {
  for (const s of services) await s.idle();
  db.$client.close();
  await cleanup();
});

async function makeService() {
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
  const service = createService({
    db,
    dataDir: dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: racing,
    now: () => clock,
    fetch: (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: answer() });
    }) as unknown as typeof fetch,
    sendMail: async (_settings, mail) => {
      mails.push(mail);
      return mailAnswer();
    },
  });
  services.push(service);
  return service;
}

const account = (service: Service, name: string, token: string) =>
  releasedAccount(service, { recipeId: "beispiel", name, secrets: { token } });

const headersOf = (id: string) =>
  db.select().from(webhooks).where(eq(webhooks.id, id)).get()!.headersCiphertext;

/** Webhook-Ziel nur für A und B; die Rechnung von B wartet nach einem 500 auf die Wiederholung */
async function pendingWebhook() {
  const service = await makeService();
  const a = await account(service, "A", "a");
  const b = await account(service, "B", "b");
  const hook = await service.createWebhook({
    name: "Ziel",
    url: "https://ziel.example/upload",
    headers: { Authorization: "Bearer beispiel" },
    accounts: [a.id, b.id],
  });
  await service.startRun(b.id, { since: "2026-01-01" });
  await service.idle();
  const [pending] = service.listDeliveries({ webhookId: hook.id, status: "pending" });
  expect(pending).toBeDefined();
  answer = () => 201;
  calls = [];
  clock = new Date("2026-12-02T10:00:00Z");
  return { service, a, b, hook, delivery: pending! };
}

describe("Verwerfen während der Vorbereitung des Versuchs", () => {
  it("eine E-Mail-Zustellung, die verworfen wird, während der SMTP-Zugang entschlüsselt wird, geht nicht raus, damit Verworfenes nicht per Mail zugestellt wird", async () => {
    const service = await makeService();
    const a = await account(service, "A", "a");
    const b = await account(service, "B", "b");
    await service.saveSmtpSettings({
      source: "own",
      host: "smtp.example",
      port: 587,
      user: "abgeholt@example.org",
      password: "geheim",
    });
    const hook = await service.createWebhook({
      kind: "email",
      name: "Kanzlei",
      to: "belege@kanzlei.example",
      subject: "Rechnung",
      accounts: [a.id, b.id],
    });
    await service.startRun(b.id, { since: "2026-01-01" });
    await service.idle();
    await service.processDueDeliveries();
    expect(service.listDeliveries({ webhookId: hook.id, status: "pending" })).toHaveLength(1);

    mails = [];
    mailAnswer = () => ({ ok: true });
    clock = new Date("2026-12-02T10:00:00Z");
    trigger = db.select().from(settings).where(eq(settings.key, "smtp")).get()!.valueCiphertext;
    race = () => service.setWebhookAccount(hook.id, b.id, { selected: false, discardOpen: true });
    await service.processDueDeliveries();
    expect(trigger).toBeNull();
    expect(mails).toEqual([]);
    expect(service.listDeliveries({ webhookId: hook.id })).toEqual([]);
  });

  it("ein Konto, das gelöscht wird, während die Header entschlüsselt werden, schickt seine wartende Rechnung nicht mehr an ein Ziel ohne „alle Konten“, damit S1 auch im Versuch gilt", async () => {
    const { service, b, hook } = await pendingWebhook();
    trigger = headersOf(hook.id);
    race = () => service.deleteAccount(b.id);
    await service.processDueDeliveries();
    expect(trigger).toBeNull();
    expect(calls).toEqual([]);
  });

  it("ein Ziel, das gelöscht wird, während seine Header entschlüsselt werden, bekommt nichts mehr, damit gelöschte Ziele keine Rechnungen erhalten", async () => {
    const { service, hook } = await pendingWebhook();
    trigger = headersOf(hook.id);
    race = () => service.deleteWebhook(hook.id);
    await service.processDueDeliveries();
    expect(trigger).toBeNull();
    expect(calls).toEqual([]);
  });

  it("„Erneut versuchen“ an einer Zustellung, die währenddessen verworfen wird, antwortet mit 404 statt ohne Zustellung, damit API und MCP eine verständliche Antwort bekommen", async () => {
    const { service, b, hook, delivery } = await pendingWebhook();
    trigger = headersOf(hook.id);
    race = () => service.setWebhookAccount(hook.id, b.id, { selected: false, discardOpen: true });
    const outcome = await service.retryDelivery(delivery.id).then(
      (value) => ({ value }),
      (error: { status?: number; messageCode?: string }) => ({ error }),
    );
    expect(trigger).toBeNull();
    expect(calls).toEqual([]);
    expect(outcome).toMatchObject({
      error: { status: 404, messageCode: "delivery_not_found" },
    });
  });
});

describe("Ziel verschwindet während updateWebhook", () => {
  it("eine Änderung nur der Header (ohne accounts), während der das Ziel gelöscht wird, gibt 404, damit nichts ins Leere geschrieben wird", async () => {
    const service = await makeService();
    const hook = await service.createWebhook({
      name: "Ziel",
      url: "https://ziel.example/upload",
      headers: { X: "alt" },
    });
    trigger = headersOf(hook.id);
    race = () => service.deleteWebhook(hook.id);
    await expect(service.updateWebhook(hook.id, { headers: { X: "neu" } })).rejects.toMatchObject({
      status: 404,
      messageCode: "target_not_found",
    });
    expect(db.select().from(webhooks).all()).toEqual([]);
  });
});
