/**
 * Das Ziel wird unmittelbar vor jedem Zustellversuch neu gelesen (#120): Wer es während eines Durchlaufs ausschaltet
 * oder Adresse, Header, Parameter oder E-Mail-Angaben ändert, bei dem gilt das ab dem nächsten Versuch, nicht erst im
 * nächsten Durchlauf. Auch eine Änderung während der Vorbereitung (Header entschlüsseln) gilt schon für diesen Versuch.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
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
      { id: "r-3", date: "2026-11-03", total: 100, title: "Drei" },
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

interface Call {
  url: string;
  token: string | null;
  field: string | null;
}

let db: Db;
let cleanup: () => Promise<void>;
let clock: Date;
let ok: boolean;
let calls: Call[];
let mails: OutgoingMail[];
let service: Service;
/** Läuft während eines Versuchs, bevor das Ziel antwortet */
let duringAttempt: (() => Promise<unknown>) | null;
/** Läuft während die Header entschlüsselt werden, also zwischen dem Lesen des Ziels und dem Senden */
let duringDecrypt: (() => Promise<unknown>) | null;

beforeEach(async () => {
  const t = await testDir("delivery-target-reload");
  cleanup = t.cleanup;
  clock = new Date("2026-12-01T10:00:00Z");
  ok = false;
  calls = [];
  mails = [];
  duringAttempt = null;
  duringDecrypt = null;
  db = openDb(`${t.dir}/abgeholt.db`);
  const real = await loadCipher(t.dir);
  const cipher: Cipher = {
    ...real,
    decrypt: async (ciphertext) => {
      const hook = duringDecrypt;
      duringDecrypt = null;
      await hook?.();
      return real.decrypt(ciphertext);
    },
  };
  const attempt = async () => {
    const hook = duringAttempt;
    duringAttempt = null;
    await hook?.();
  };
  service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher,
    now: () => clock,
    fetch: (async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      const form = init.body as FormData;
      calls.push({
        url: String(url),
        token: headers.get("x-token"),
        field: form.get("feld") as string | null,
      });
      await attempt();
      return new Response("{}", { status: ok ? 201 : 500 });
    }) as unknown as typeof fetch,
    sendMail: async (_settings: unknown, mail: OutgoingMail) => {
      mails.push(mail);
      await attempt();
      return ok ? { ok: true } : { ok: false, code: 451, error: "451 Try again later" };
    },
  } as Parameters<typeof createService>[0]);
});

afterEach(async () => {
  await service.idle();
  db.$client.close();
  await cleanup();
});

/** Ein Webhook-Ziel, drei Rechnungen warten nach einem 500 auf die Wiederholung, danach nimmt das Ziel an */
async function pendingWebhook() {
  const hook = await service.createWebhook({
    name: "Ziel",
    url: "https://alt.example/upload",
    headers: { "X-Token": "alt" },
    params: { feld: "alt" },
  });
  await fetchInvoices();
  return hook;
}

async function fetchInvoices() {
  const account = await releasedAccount(service, {
    recipeId: "beispiel",
    name: "A",
    secrets: { token: "t" },
  });
  await service.startRun(account.id, { since: "2026-01-01" });
  await service.idle();
  expect(service.listDeliveries({ status: "pending" })).toHaveLength(3);
  ok = true;
  calls = [];
  mails = [];
  clock = new Date("2026-12-02T10:00:00Z");
}

describe("Ziel ändert sich während eines Durchlaufs", () => {
  it("nach dem Ausschalten geht nach dem laufenden Versuch nichts mehr an das Ziel, statt die übrigen Rechnungen des Durchlaufs noch zu senden", async () => {
    const hook = await pendingWebhook();
    duringAttempt = () => service.updateWebhook(hook.id, { enabled: false });
    await service.processDueDeliveries();
    expect(calls).toHaveLength(1);
    const list = service.listDeliveries({ webhookId: hook.id });
    expect(list.filter((d) => d.status === "sent")).toHaveLength(1);
    // Die übrigen warten, bis das Ziel wieder eingeschaltet ist
    expect(list.filter((d) => d.status === "pending" && d.attempts === 1)).toHaveLength(2);
  });

  it("eine geänderte Adresse gilt ab dem nächsten Versuch, statt erst im nächsten Durchlauf", async () => {
    const hook = await pendingWebhook();
    duringAttempt = () => service.updateWebhook(hook.id, { url: "https://neu.example/upload" });
    await service.processDueDeliveries();
    expect(calls.map((c) => c.url)).toEqual([
      "https://alt.example/upload",
      "https://neu.example/upload",
      "https://neu.example/upload",
    ]);
  });

  it("geänderte Header und Parameter gelten ab dem nächsten Versuch, statt dass der alte Token weiter mitgeht", async () => {
    const hook = await pendingWebhook();
    duringAttempt = () =>
      service.updateWebhook(hook.id, { headers: { "X-Token": "neu" }, params: { feld: "neu" } });
    await service.processDueDeliveries();
    expect(calls.map((c) => [c.token, c.field])).toEqual([
      ["alt", "alt"],
      ["neu", "neu"],
      ["neu", "neu"],
    ]);
  });

  it("geänderte E-Mail-Angaben gelten ab dem nächsten Versuch, damit keine Rechnung mehr an die alte Adresse geht", async () => {
    await service.saveSmtpSettings({
      source: "own",
      host: "127.0.0.1",
      port: 2525,
      user: "abgeholt-test@example.invalid",
      password: "Pw-beispiel",
    });
    const hook = await service.createWebhook({
      kind: "email",
      name: "Mail",
      to: "alt@example.invalid",
      subject: "Rechnung {{invoice_id}}",
    });
    await fetchInvoices();
    duringAttempt = () =>
      service.updateWebhook(hook.id, {
        to: "neu@example.invalid",
        subject: "Beleg {{invoice_id}}",
      });
    await service.processDueDeliveries();
    expect(mails.map((m) => [m.to, m.subject.split(" ")[0]])).toEqual([
      ["alt@example.invalid", "Rechnung"],
      ["neu@example.invalid", "Beleg"],
      ["neu@example.invalid", "Beleg"],
    ]);
  });
});

describe("Ziel ändert sich während der Vorbereitung eines Versuchs", () => {
  it("ein Ziel, das ausgeschaltet wird, während seine Header entschlüsselt werden, bekommt nichts mehr", async () => {
    const hook = await pendingWebhook();
    duringDecrypt = () => service.updateWebhook(hook.id, { enabled: false });
    await service.processDueDeliveries();
    expect(calls).toEqual([]);
    expect(service.listDeliveries({ webhookId: hook.id, status: "pending" })).toHaveLength(3);
  });

  it("eine Adresse, die geändert wird, während die Header entschlüsselt werden, gilt schon für diesen Versuch", async () => {
    const hook = await pendingWebhook();
    duringDecrypt = () => service.updateWebhook(hook.id, { url: "https://neu.example/upload" });
    await service.processDueDeliveries();
    expect(calls.map((c) => c.url)).toEqual([
      "https://neu.example/upload",
      "https://neu.example/upload",
      "https://neu.example/upload",
    ]);
  });
});
