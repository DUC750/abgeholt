/**
 * Durchläufe der Zustellung laufen nacheinander (#120): Ein Auslöser während eines Durchlaufs hängt einen weiteren an,
 * der erst nach dem vorigen beginnt, auch wenn der vorige mit einem Fehler endet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import type { OutgoingMail } from "../src/server/smtp.ts";
import { releasedAccount, testDir } from "./helpers.ts";

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [{ name: "token", label: "API-Token" }],
  async listInvoices() {
    return [
      { id: "r-2", date: "2026-11-02", total: 100, title: "Zwei" },
      { id: "r-1", date: "2026-11-01", total: 100, title: "Eins" },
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
let cleanup: () => Promise<void>;
let clock: Date;
let status: number;
let calls: string[];
let gate: Promise<void>;
let open: () => void;
let arrived: () => void;
/** Ersetzt den Versand einer Mail; Standard: angenommen */
let mailer: (mail: OutgoingMail) => Promise<{ ok: true }>;
let mails: OutgoingMail[];
let service: Service;

beforeEach(async () => {
  const t = await testDir("delivery-serial");
  cleanup = t.cleanup;
  clock = new Date("2026-12-01T10:00:00Z");
  status = 500;
  calls = [];
  mails = [];
  gate = Promise.resolve();
  open = () => {};
  arrived = () => {};
  mailer = async () => ({ ok: true });
  db = openDb(`${t.dir}/abgeholt.db`);
  service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
    now: () => clock,
    fetch: (async (url: string) => {
      calls.push(String(url));
      arrived();
      await gate;
      return new Response("{}", { status });
    }) as unknown as typeof fetch,
    sendMail: async (_settings: unknown, mail: OutgoingMail) => {
      mails.push(mail);
      return mailer(mail);
    },
  } as Parameters<typeof createService>[0]);
});

afterEach(async () => {
  open();
  await service.idle();
  db.$client.close();
  await cleanup();
});

async function fetchInvoices() {
  const account = await releasedAccount(service, {
    recipeId: "beispiel",
    name: "A",
    secrets: { token: "t" },
  });
  await service.startRun(account.id, { since: "2026-01-01" });
  await service.idle();
  expect(service.listDeliveries({ status: "pending" }).length).toBeGreaterThan(0);
  calls = [];
  mails = [];
  clock = new Date("2026-12-02T10:00:00Z");
}

describe("Durchläufe nacheinander", () => {
  it("ein zweiter Auslöser während eines Durchlaufs sendet keine Rechnung doppelt, weil er erst nach dem ersten beginnt", async () => {
    await service.createWebhook({
      name: "Ziel",
      url: "https://ziel.example/upload?r={{invoice_id}}",
    });
    await fetchInvoices();
    status = 201;
    gate = new Promise((resolve) => {
      open = resolve;
    });
    const reached = new Promise<void>((resolve) => {
      arrived = () => resolve();
    });
    const first = service.processDueDeliveries();
    await reached;
    const second = service.processDueDeliveries();
    // Der erste hängt beim Ziel; der zweite darf in der Zeit nichts senden
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toHaveLength(1);
    open();
    await Promise.all([first, second]);
    expect(calls.map((u) => new URL(u).searchParams.get("r")).sort()).toEqual(["r-1", "r-2"]);
    expect(service.listDeliveries({}).map((d) => [d.status, d.attempts])).toEqual([
      ["sent", 2],
      ["sent", 2],
    ]);
  });

  it("ein angehängter Durchlauf läuft auch, wenn der vorige mit einem Fehler endet, damit fällige Rechnungen nicht liegen bleiben", async () => {
    await service.saveSmtpSettings({
      source: "own",
      host: "127.0.0.1",
      port: 2525,
      user: "abgeholt-test@example.invalid",
      password: "Pw-beispiel",
    });
    await service.createWebhook({
      kind: "email",
      name: "Mail",
      to: "ziel@example.invalid",
      subject: "Rechnung {{invoice_id}}",
    });
    mailer = async () => ({ ok: false, code: 451, error: "451 Try again later" }) as never;
    await fetchInvoices();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered: () => void = () => {};
    const inFirst = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let count = 0;
    // Der erste Versand im ersten Durchlauf wirft (etwa ein Fehler im Versand selbst); danach nimmt das Ziel an
    mailer = async () => {
      count++;
      if (count === 1) {
        entered();
        await held;
        throw new Error("Versand abgebrochen");
      }
      return { ok: true };
    };
    const first = service.processDueDeliveries();
    first.catch(() => {});
    await inFirst;
    const second = service.processDueDeliveries();
    release();
    await expect(first).rejects.toThrow("Versand abgebrochen");
    await expect(second).resolves.toBeUndefined();
    expect(service.listDeliveries({ status: "sent" }).length).toBeGreaterThan(0);
  });

  it("ein Durchlauf, den ein Abruf im Hintergrund auslöst, schreibt seinen Fehler ins Log, damit er nicht unbemerkt bleibt", async () => {
    await service.saveSmtpSettings({
      source: "own",
      host: "127.0.0.1",
      port: 2525,
      user: "abgeholt-test@example.invalid",
      password: "Pw-beispiel",
    });
    await service.createWebhook({
      kind: "email",
      name: "Mail",
      to: "ziel@example.invalid",
      subject: "Rechnung {{invoice_id}}",
    });
    mailer = async () => {
      throw new Error("Versand abgebrochen");
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const account = await releasedAccount(service, {
        recipeId: "beispiel",
        name: "A",
        secrets: { token: "t" },
      });
      await service.startRun(account.id, { since: "2026-01-01" });
      await service.idle();
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Versand abgebrochen" }),
      );
    } finally {
      logged.mockRestore();
    }
  });
});
