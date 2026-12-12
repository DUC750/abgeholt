/**
 * Konten je Ziel (#64), gelöschte Konten: Die Rechnungen eines gelöschten Kontos sind danach ohne Konto und gehen nur
 * an Ziele mit „alle Konten“ (Auftrag Punkt 3); ein Ziel, dessen angehakte Konten alle gelöscht sind, bekommt nichts
 * (Prüfkriterium 5). Die Rückfrage beim Ändern der Auswahl zählt nur, was genau diese Änderung wegnimmt (Punkt 7).
 * Aus der Prüfung (Befunde S1, S2, H4) und der Nachprüfung übernommen und zusammengeführt.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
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
let answer: () => number;
let clock: Date;
/** Zustellversuche, die beim Ziel ankamen */
let calls: string[];

beforeEach(async () => {
  const t = await testDir("target-accounts-deleted");
  cleanup = t.cleanup;
  answer = () => 201;
  calls = [];
  clock = new Date("2026-12-01T10:00:00Z");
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

const account = (name: string, token: string) =>
  releasedAccount(service, { recipeId: "beispiel", name, secrets: { token } });

async function fetchInvoices(accountId: string) {
  await service.startRun(accountId, { since: "2026-01-01" });
  await service.idle();
}

const target = (name: string, accounts: "all" | string[]) =>
  service.createWebhook({ name, url: `https://${name.toLowerCase()}.example/upload`, accounts });

const deliveredTo = (webhookId: string, status?: "pending" | "sent" | "failed") =>
  service
    .listDeliveries({ webhookId, ...(status ? { status } : {}) })
    .map((d) => d.externalInvoiceId)
    .sort();

describe("Gelöschtes Konto mit offenen Zustellungen", () => {
  it("sind alle angehakten Konten eines Ziels gelöscht, bekommt es nichts mehr, auch nicht ihre wartenden Rechnungen, damit „Kein Konto ausgewählt“ stimmt", async () => {
    const a = await account("A", "a");
    const onlyA = await target("NurA", [a.id]);
    const all = await target("Alle", "all");
    answer = () => 500; // Ziel gerade nicht erreichbar: Zustellungen bleiben wartend
    await fetchInvoices(a.id);
    expect(deliveredTo(onlyA.id, "pending")).toEqual(["a-1", "a-2"]);
    service.deleteAccount(a.id);
    expect((await service.getWebhook(onlyA.id)).accounts).toEqual([]);
    // Das Ziel mit „alle Konten“ behält sie: Rechnungen ohne Konto gehen weiter dorthin
    expect(deliveredTo(all.id, "pending")).toEqual(["a-1", "a-2"]);

    // Später ist das Ziel wieder erreichbar, die Wiederholung fällig, auch von Hand angestoßen
    answer = () => 201;
    calls = [];
    clock = new Date("2026-12-03T10:00:00Z");
    expect(deliveredTo(onlyA.id)).toEqual([]);
    for (const d of service.listDeliveries({ webhookId: onlyA.id }))
      await service.retryDelivery(d.id).catch(() => undefined);
    await service.processDueDeliveries();
    expect(calls.filter((u) => u.includes("nura"))).toEqual([]);
    expect(deliveredTo(all.id, "sent")).toEqual(["a-1", "a-2"]);
  });

  it("auch gescheiterte Zustellungen eines gelöschten Kontos fallen bei Zielen mit Auswahl weg, damit „Jetzt senden“ sie nicht doch noch schickt", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const hook = await target("AB", [a.id, b.id]);
    answer = () => 400; // gescheitert
    await fetchInvoices(a.id);
    expect(deliveredTo(hook.id, "failed")).toEqual(["a-1", "a-2"]);
    service.deleteAccount(a.id);
    expect(deliveredTo(hook.id)).toEqual([]);
  });
});

describe("Gelöschtes Konto mit zugestellten Rechnungen", () => {
  it("zugestellte Rechnungen eines gelöschten Kontos bleiben bei einem Ziel mit Auswahl in der Liste, sonst verschwindet beim Löschen der Nachweis, was schon rausging", async () => {
    const a = await account("A", "a");
    await account("B", "b");
    const hook = await target("NurA", [a.id]);
    await fetchInvoices(a.id);
    await service.processDueDeliveries();
    expect(deliveredTo(hook.id, "sent")).toEqual(["a-1", "a-2"]);
    service.deleteAccount(a.id);
    expect(deliveredTo(hook.id, "sent")).toEqual(["a-1", "a-2"]);
  });
});

describe("Rückfrage zählt nur, was die Änderung wegnimmt", () => {
  it("ein Konto anhaken fragt nicht nach dem Verwerfen, sonst verlangt das Hinzufügen eines Kontos eine Bestätigung zum Löschen", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const c = await account("C", "c");
    await account("D", "d");
    const hook = await target("AB", [a.id, b.id]);
    answer = () => 500;
    await fetchInvoices(a.id);
    service.deleteAccount(a.id);
    await expect(
      service.setWebhookAccount(hook.id, c.id, { selected: true }),
    ).resolves.toMatchObject({ accounts: [b.id, c.id].sort() });
  });

  it("ein Konto ohne eigene offene Zustellungen abwählen fragt nicht nach, damit die Anzahl nie zu einem anderen Konto gehört", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const c = await account("C", "c");
    const hook = await target("ABC", [a.id, b.id, c.id]);
    answer = () => 500;
    await fetchInvoices(a.id);
    service.deleteAccount(a.id);
    await expect(
      service.setWebhookAccount(hook.id, c.id, { selected: false }),
    ).resolves.toMatchObject({ accounts: [b.id] });
  });

  it("eine offene Zustellung ohne Konto an ein Ziel mit Auswahl zählt beim Anhaken und Abwählen anderer Konten nicht mit, damit nur die betroffenen Konten zählen", async () => {
    const b = await account("B", "b");
    const c = await account("C", "c");
    await account("D", "d");
    const hook = await target("BC", [b.id, c.id]);
    // Eine Rechnung ohne Konto mit wartender Zustellung an dieses Ziel (direkt angelegt)
    db.$client.run(
      "INSERT INTO invoices (id, recipe_id, account_id, invoice_id, date, kind, path, sha256, size) VALUES ('ohne', 'beispiel', NULL, 'x-1', '2026-11-01', 'pdf', 'x.pdf', 'h', 1)",
    );
    db.$client.run(
      `INSERT INTO deliveries (id, webhook_id, invoice_id, status, next_attempt_at) VALUES ('d-ohne', '${hook.id}', 'ohne', 'pending', '2099-01-01T00:00:00.000Z')`,
    );
    await expect(
      service.setWebhookAccount(hook.id, c.id, { selected: false }),
    ).resolves.toMatchObject({ accounts: [b.id] });
    expect(deliveredTo(hook.id)).toEqual(["x-1"]);
  });
});

describe("Datenmodell", () => {
  it("je Paar Ziel und Konto höchstens eine Zeile, damit die Auswahl kein Konto doppelt führt", async () => {
    const a = await account("A", "a");
    const hook = await target("Ziel", [a.id]);
    expect(() =>
      db.$client.run(
        `INSERT INTO webhook_accounts (webhook_id, account_id) VALUES ('${hook.id}', '${a.id}')`,
      ),
    ).toThrow(/UNIQUE|PRIMARY/i);
  });
});
