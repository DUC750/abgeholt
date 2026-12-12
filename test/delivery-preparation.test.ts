/**
 * Scheitert die Vorbereitung einer Zustellung (#120): Rechnungsdatei fehlt, Header lassen sich nicht entschlüsseln.
 * Die Zustellung ist mit einem Versuch endgültig gescheitert, mit eigenem Code; die übrigen gehen raus, der Durchlauf
 * endet ohne Fehler, und „Erneut senden“ versucht sie wie jede gescheiterte.
 */
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { invoices, webhooks } from "../src/server/db/schema.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import type { OutgoingMail } from "../src/server/smtp.ts";
import { storedErrorText } from "../src/ui/errors.ts";
import { releasedAccount, testDir } from "./helpers.ts";

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [{ name: "token", label: "API-Token" }],
  async listInvoices() {
    return [
      { id: "r-2", date: "2026-11-02", total: 100, title: "November" },
      { id: "r-1", date: "2026-10-02", total: 100, title: "Oktober" },
    ];
  },
  async download(_ctx, invoice) {
    return {
      bytes: new TextEncoder().encode(`%PDF-1.4\n% ${invoice.id}\n%%EOF\n`),
      filename: `${invoice.id}.pdf`,
    };
  },
});

let db: Db;
let dir: string;
let cleanup: () => Promise<void>;
let clock: Date;
let answer: () => number;
let calls: string[];
/** Betreffe der Mails, die beim Mailserver ankamen */
let mails: string[];
let service: Service;
/** Header-Chiffrat, dessen Entschlüsseln scheitert */
let broken: string | null;

beforeEach(async () => {
  const t = await testDir("delivery-preparation");
  dir = t.dir;
  cleanup = t.cleanup;
  clock = new Date("2026-12-01T10:00:00Z");
  answer = () => 500;
  calls = [];
  mails = [];
  broken = null;
  db = openDb(`${dir}/abgeholt.db`);
  const real = await loadCipher(dir);
  const cipher: Cipher = {
    ...real,
    decrypt: async (ciphertext) => {
      if (ciphertext === broken) throw new Error("Entschlüsseln gescheitert");
      return real.decrypt(ciphertext);
    },
  };
  service = createService({
    db,
    dataDir: dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher,
    now: () => clock,
    fetch: (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: answer() });
    }) as unknown as typeof fetch,
    // Der Mailserver antwortet wie die Webhook-Ziele: erst vorübergehend nicht, dann ja
    sendMail: async (_settings: unknown, mail: OutgoingMail) => {
      mails.push(mail.subject);
      return answer() < 300 ? { ok: true } : { ok: false, code: 451, error: "451 Try again later" };
    },
  } as Parameters<typeof createService>[0]);
});

afterEach(async () => {
  await service.idle();
  db.$client.close();
  await cleanup();
});

/** Zwei Ziele, beide Rechnungen warten nach einem 500 auf die Wiederholung; danach antworten die Ziele mit 201 */
async function pendingDeliveries(pending = 4) {
  const first = await service.createWebhook({
    name: "Eins",
    url: "https://eins.example/upload?r={{invoice_id}}",
  });
  const second = await service.createWebhook({
    name: "Zwei",
    url: "https://zwei.example/upload?r={{invoice_id}}",
  });
  const account = await releasedAccount(service, {
    recipeId: "beispiel",
    name: "A",
    secrets: { token: "t" },
  });
  await service.startRun(account.id, { since: "2026-01-01" });
  await service.idle();
  expect(service.listDeliveries({ status: "pending" })).toHaveLength(pending);
  answer = () => 201;
  calls = [];
  clock = new Date("2026-12-02T10:00:00Z");
  return { first, second };
}

const statusOf = (webhookId: string) =>
  service
    .listDeliveries({ webhookId })
    .map((d) => [d.externalInvoiceId, d.status, d.attempts, d.lastErrorCode])
    .sort();

describe("Vorbereitung einer Zustellung scheitert", () => {
  it("eine fehlende Rechnungsdatei verbucht diese Zustellung als gescheitert, damit sie nicht alle anderen und den Server aufhält", async () => {
    const { first, second } = await pendingDeliveries();
    const row = db.select().from(invoices).where(eq(invoices.invoiceId, "r-2")).get()!;
    await rename(join(dir, row.path), join(dir, `${row.path}.weg`));

    await expect(service.processDueDeliveries()).resolves.toBeUndefined();
    for (const hook of [first, second]) {
      expect(statusOf(hook.id)).toEqual([
        ["r-1", "sent", 2, null],
        ["r-2", "failed", 2, "delivery_preparation_failed"],
      ]);
    }
    expect(calls.sort()).toEqual([
      "https://eins.example/upload?r=r-1",
      "https://zwei.example/upload?r=r-1",
    ]);

    // „Erneut senden“, wenn die Datei wieder da ist
    await rename(join(dir, `${row.path}.weg`), join(dir, row.path));
    const failed = service.listDeliveries({ webhookId: first.id, status: "failed" })[0]!;
    const after = await service.retryDelivery(failed.id);
    expect(after).toMatchObject({ status: "sent", attempts: 3, lastErrorCode: null });
  });

  it("Header, die sich nicht entschlüsseln lassen, verbuchen nur die Zustellungen dieses Ziels als gescheitert, damit die anderen Ziele beliefert werden", async () => {
    const { first, second } = await pendingDeliveries();
    broken = db.select().from(webhooks).where(eq(webhooks.id, first.id)).get()!.headersCiphertext;

    await expect(service.processDueDeliveries()).resolves.toBeUndefined();
    expect(statusOf(first.id)).toEqual([
      ["r-1", "failed", 2, "delivery_preparation_failed"],
      ["r-2", "failed", 2, "delivery_preparation_failed"],
    ]);
    expect(statusOf(second.id)).toEqual([
      ["r-1", "sent", 2, null],
      ["r-2", "sent", 2, null],
    ]);
    const failed = service.listDeliveries({ webhookId: first.id, status: "failed" })[0]!;
    expect(failed.lastErrorDetail).toBe("Entschlüsseln gescheitert");

    broken = null;
    const after = await service.retryDelivery(failed.id);
    expect(after).toMatchObject({ status: "sent", attempts: 3 });
  });

  it("gilt sofort als endgültig gescheitert statt wiederholt zu werden, weil eine Wiederholung am selben Fehler scheiterte", async () => {
    const { first } = await pendingDeliveries();
    broken = db.select().from(webhooks).where(eq(webhooks.id, first.id)).get()!.headersCiphertext;
    await service.processDueDeliveries();
    clock = new Date("2026-12-09T10:00:00Z");
    await service.processDueDeliveries();
    expect(statusOf(first.id).map((d) => d[2])).toEqual([2, 2]);
  });

  it("zeigt die Meldung auf Deutsch und Englisch, damit man in der Oberfläche sieht, warum die Zustellung scheiterte", async () => {
    const { first } = await pendingDeliveries();
    broken = db.select().from(webhooks).where(eq(webhooks.id, first.id)).get()!.headersCiphertext;
    await service.processDueDeliveries();
    const failed = service.listDeliveries({ webhookId: first.id, status: "failed" })[0]!;
    const stored = {
      message: failed.lastError,
      messageCode: failed.lastErrorCode,
      params: failed.lastErrorParams,
      detail: failed.lastErrorDetail,
    };
    expect(storedErrorText(stored, "de")).toBe(
      "Zustellung ließ sich nicht vorbereiten: Entschlüsseln gescheitert",
    );
    expect(storedErrorText(stored, "en")).toBe(
      "The delivery could not be prepared: Entschlüsseln gescheitert",
    );
  });

  it("eine fehlende Rechnungsdatei lässt auch eine Zustellung per E-Mail sofort scheitern, damit sie die anderen Ziele nicht aufhält", async () => {
    await service.saveSmtpSettings({
      source: "own",
      host: "127.0.0.1",
      port: 2525,
      user: "abgeholt-test@example.invalid",
      password: "Pw-beispiel",
    });
    const mail = await service.createWebhook({
      kind: "email",
      name: "Mail",
      to: "belege@example.invalid",
      subject: "Rechnung {{invoice_id}}",
    });
    // Zwei Rechnungen an drei Ziele
    const { first } = await pendingDeliveries(6);
    mails = [];
    const row = db.select().from(invoices).where(eq(invoices.invoiceId, "r-2")).get()!;
    await rename(join(dir, row.path), join(dir, `${row.path}.weg`));

    await expect(service.processDueDeliveries()).resolves.toBeUndefined();
    expect(statusOf(mail.id)).toEqual([
      ["r-1", "sent", 2, null],
      ["r-2", "failed", 2, "delivery_preparation_failed"],
    ]);
    expect(mails).toEqual(["Rechnung r-1"]);
    expect(statusOf(first.id)).toEqual([
      ["r-1", "sent", 2, null],
      ["r-2", "failed", 2, "delivery_preparation_failed"],
    ]);
  });
});
