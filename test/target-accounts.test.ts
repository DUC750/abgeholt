/**
 * Weitergabe je Ziel nur für ausgewählte Konten (#64): Ziel „alle Konten“ oder eine Auswahl in der Tabelle
 * webhook_accounts. Geprüft werden die Zustell-Regel (neue Rechnung, „Vorhandene senden“ und die Zahl davor),
 * gelöschte und neue Konten und das Verwerfen offener Zustellungen beim Abwählen.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { invoices } from "../src/server/db/schema.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createContext } from "../src/server/service/context.ts";
import { enqueueDeliveries } from "../src/server/service/webhooks.ts";
import { createService, type Service } from "../src/server/service.ts";
import { releasedAccount, testDir, until } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** Jedes Konto hat eigene Rechnungen: die Kennungen beginnen mit dem Token des Kontos */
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
let options: Parameters<typeof createService>[0];

beforeEach(async () => {
  const t = await testDir("target-accounts");
  cleanup = t.cleanup;
  answer = () => 201;
  db = openDb(`${t.dir}/abgeholt.db`);
  options = {
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
    now: () => new Date("2026-12-01T10:00:00Z"),
    fetch: (async () => new Response("{}", { status: answer() })) as unknown as typeof fetch,
  };
  service = createService(options);
});

afterEach(async () => {
  await service.idle();
  db.$client.close();
  await cleanup();
});

async function account(name: string, token: string) {
  return releasedAccount(service, { recipeId: "beispiel", name, secrets: { token } });
}

async function fetchInvoices(accountId: string) {
  await service.startRun(accountId, { since: "2026-01-01" });
  await service.idle();
}

function target(name: string, accounts?: "all" | string[]) {
  return service.createWebhook({
    name,
    url: `https://${name.toLowerCase()}.example/upload`,
    ...(accounts !== undefined ? { accounts } : {}),
  });
}

/** Rechnungs-Kennungen (aus dem Portal) der Zustellungen an ein Ziel, sortiert */
function deliveredTo(webhookId: string, status?: "pending" | "sent" | "failed") {
  return service
    .listDeliveries({ webhookId, ...(status ? { status } : {}) })
    .map((d) => d.externalInvoiceId)
    .sort();
}

describe("Zustellung neuer Rechnungen", () => {
  it("ohne Angabe bekommt ein neues Ziel alle Konten, damit Ziele wie bisher jede Rechnung bekommen", async () => {
    const a = await account("A", "a");
    const hook = await target("Alle");
    expect(hook.accounts).toBe("all");
    await fetchInvoices(a.id);
    expect(deliveredTo(hook.id)).toEqual(["a-1", "a-2"]);
  });

  it("ein Ziel nur für Konto A bekommt keine Rechnung von Konto B, damit eine Rechnung von B nicht an ein Ziel nur für A geht", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const onlyA = await target("NurA", [a.id]);
    const all = await target("Alle", "all");
    expect(onlyA.accounts).toEqual([a.id]);
    await fetchInvoices(a.id);
    await fetchInvoices(b.id);
    expect(deliveredTo(onlyA.id)).toEqual(["a-1", "a-2"]);
    expect(deliveredTo(all.id)).toEqual(["a-1", "a-2", "b-1", "b-2"]);
  });

  it("leere Auswahl bekommt nichts, damit „kein Konto“ nicht wie „alle Konten“ wirkt", async () => {
    const a = await account("A", "a");
    const none = await target("Keins", []);
    expect(none.accounts).toEqual([]);
    await fetchInvoices(a.id);
    expect(deliveredTo(none.id)).toEqual([]);
  });

  it("eine Rechnung ohne Konto geht nur an Ziele mit „alle Konten“, damit sie nicht an eine Auswahl geht", async () => {
    const a = await account("A", "a");
    const all = await target("Alle", "all");
    const onlyA = await target("NurA", [a.id]);
    const none = await target("Keins", []);
    // Rechnung, deren Konto gelöscht wurde: accountId ist leer (on delete set null)
    const c = createContext(options);
    db.transaction((tx) => {
      tx.insert(invoices)
        .values({
          id: "ohne-konto",
          recipeId: "beispiel",
          accountId: null,
          invoiceId: "x-1",
          date: "2026-11-01",
          kind: "pdf",
          path: "x.pdf",
          sha256: "h",
          size: 1,
        })
        .run();
      enqueueDeliveries(c, tx, "ohne-konto");
    });
    expect(deliveredTo(all.id)).toEqual(["x-1"]);
    expect(deliveredTo(onlyA.id)).toEqual([]);
    expect(deliveredTo(none.id)).toEqual([]);
  });

  it("ein neues Konto kommt nur bei Zielen mit „alle Konten“ dazu, damit eine Auswahl nicht von selbst wächst", async () => {
    const a = await account("A", "a");
    const all = await target("Alle", "all");
    const onlyA = await target("NurA", [a.id]);
    const c = await account("C", "c");
    await fetchInvoices(c.id);
    expect(deliveredTo(all.id)).toEqual(["c-1", "c-2"]);
    expect(deliveredTo(onlyA.id)).toEqual([]);
    expect((await service.getWebhook(onlyA.id)).accounts).toEqual([a.id]);
  });

  it("ein gelöschtes Konto fällt aus jeder Auswahl, damit das Ziel danach nichts mehr bekommt", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const onlyA = await target("NurA", [a.id]);
    const ab = await target("AB", [a.id, b.id]);
    service.deleteAccount(a.id);
    expect((await service.getWebhook(onlyA.id)).accounts).toEqual([]);
    expect((await service.getWebhook(ab.id)).accounts).toEqual([b.id]);
    await fetchInvoices(b.id);
    expect(deliveredTo(onlyA.id)).toEqual([]);
    expect(deliveredTo(ab.id)).toEqual(["b-1", "b-2"]);
  });
});

describe("„Vorhandene senden“ und die Zahl davor", () => {
  it("zählt und schickt nur Rechnungen der ausgewählten Konten, damit ein Ziel nur für A nichts von B bekommt", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    await fetchInvoices(a.id);
    await fetchInvoices(b.id);
    service.deleteAccount(b.id);
    // B ist gelöscht, seine Rechnungen bleiben ohne Konto: nur „alle Konten“ bekommt sie
    const later = await target("Später", [a.id]);
    const laterAll = await target("SpäterAlle", "all");
    const laterNone = await target("SpäterKeins", []);
    expect(service.countExisting(later.id)).toEqual({ count: 2 });
    expect(service.countExisting(laterAll.id)).toEqual({ count: 4 });
    expect(service.countExisting(laterNone.id)).toEqual({ count: 0 });
    expect(service.sendExisting(later.id)).toEqual({ queued: 2 });
    expect(service.sendExisting(laterAll.id)).toEqual({ queued: 4 });
    expect(service.sendExisting(laterNone.id)).toEqual({ queued: 0 });
    expect(deliveredTo(later.id)).toEqual(["a-1", "a-2"]);
    // Die angestoßenen Zustellungen abwarten, bevor die Datenbank schließt
    await until(
      () => service.listDeliveries({ status: "pending" }),
      (d) => d.length === 0,
    );
  });
});

describe("Auswahl ändern", () => {
  it("ein Konto aus „alle Konten“ abwählen lässt die übrigen ausgewählt, damit nicht alle wegfallen", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const c = await account("C", "c");
    const hook = await target("Ziel", "all");
    const after = await service.setWebhookAccount(hook.id, b.id, { selected: false });
    expect(after.accounts).toEqual([a.id, c.id].sort());
  });

  it("alle Konten einzeln angehakt wird „alle Konten“, damit künftige Konten wieder dazukommen", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const hook = await target("Ziel", [a.id]);
    expect((await service.setWebhookAccount(hook.id, b.id, { selected: true })).accounts).toBe(
      "all",
    );
    const d = await account("D", "d");
    await fetchInvoices(d.id);
    expect(deliveredTo(hook.id)).toEqual(["d-1", "d-2"]);
  });

  it("Abwählen mit offenen Zustellungen fragt mit Anzahl nach und ändert ohne Bestätigung nichts", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const hook = await target("Ziel", [a.id, b.id]);
    answer = () => 500; // bleibt wartend
    await fetchInvoices(a.id);
    await fetchInvoices(b.id);
    expect(deliveredTo(hook.id, "pending")).toEqual(["a-1", "a-2", "b-1", "b-2"]);
    const refused = service.setWebhookAccount(hook.id, a.id, { selected: false });
    await expect(refused).rejects.toMatchObject({
      status: 409,
      messageCode: "target_discards_open_deliveries",
      params: { count: 2 },
    });
    expect((await service.getWebhook(hook.id)).accounts).toEqual([a.id, b.id].sort());
    expect(deliveredTo(hook.id)).toEqual(["a-1", "a-2", "b-1", "b-2"]);
  });

  it("bestätigtes Abwählen verwirft wartende und gescheiterte Zustellungen dieses Kontos, damit sie nicht doch noch rausgehen; Zugestelltes bleibt", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const hook = await target("Ziel", [a.id, b.id]);
    const other = await target("Anderes", "all");
    await fetchInvoices(a.id); // zugestellt
    answer = () => 400; // gescheitert
    await fetchInvoices(b.id);
    expect(deliveredTo(hook.id, "sent")).toEqual(["a-1", "a-2"]);
    expect(deliveredTo(hook.id, "failed")).toEqual(["b-1", "b-2"]);
    // Zugestelltes zählt nicht mit
    await expect(
      service.setWebhookAccount(hook.id, a.id, { selected: false }),
    ).resolves.toMatchObject({ accounts: [b.id] });
    await expect(
      service.setWebhookAccount(hook.id, b.id, { selected: false }),
    ).rejects.toMatchObject({ status: 409, params: { count: 2, withoutAccount: 0 } });
    const after = await service.setWebhookAccount(hook.id, b.id, {
      selected: false,
      discardOpen: true,
    });
    expect(after.accounts).toEqual([]);
    expect(deliveredTo(hook.id)).toEqual(["a-1", "a-2"]);
    // Andere Ziele behalten ihre Zustellungen
    expect(deliveredTo(other.id)).toEqual(["a-1", "a-2", "b-1", "b-2"]);
  });

  it("„alle Konten“ ausschalten verwirft auch offene Zustellungen von Rechnungen ohne Konto, damit sie nicht an eine leere Auswahl gehen", async () => {
    const a = await account("A", "a");
    const hook = await target("Ziel", "all");
    answer = () => 500;
    await fetchInvoices(a.id);
    service.deleteAccount(a.id);
    await expect(
      service.updateWebhook(hook.id, { name: "Neu", accounts: [] }),
    ).rejects.toMatchObject({ status: 409, params: { count: 2 } });
    // Abgelehnt heißt ganz: auch der Name bleibt
    expect(await service.getWebhook(hook.id)).toMatchObject({ name: "Ziel", accounts: "all" });
    await service.updateWebhook(hook.id, { accounts: [], discardOpen: true });
    expect(deliveredTo(hook.id)).toEqual([]);
  });

  it("beim Wechsel aus „alle Konten“ in eine Auswahl fallen auch offene Zustellungen von Rechnungen ohne Konto weg und die Rückfrage nennt sie, damit sie nicht an eine Auswahl gehen und man versteht, warum gefragt wird", async () => {
    const a = await account("A", "a");
    const b = await account("B", "b");
    const hook = await target("Ziel", "all");
    answer = () => 500;
    await fetchInvoices(a.id);
    service.deleteAccount(a.id);
    await expect(service.updateWebhook(hook.id, { accounts: [b.id] })).rejects.toMatchObject({
      status: 409,
      params: { count: 2, withoutAccount: 2 },
    });
    await service.updateWebhook(hook.id, { accounts: [b.id], discardOpen: true });
    expect(deliveredTo(hook.id)).toEqual([]);
  });

  it("unbekannte oder doppelte Konto-Kennung wird abgelehnt und nichts gespeichert, damit keine Auswahl ins Leere zeigt", async () => {
    const a = await account("A", "a");
    await expect(target("X", ["gibt-es-nicht"])).rejects.toMatchObject({
      status: 400,
      messageCode: "target_account_unknown",
    });
    await expect(target("Y", [a.id, a.id])).rejects.toMatchObject({
      status: 400,
      messageCode: "target_account_duplicate",
    });
    expect(await service.listWebhooks()).toEqual([]);
    const hook = await target("Ziel", "all");
    await expect(
      service.updateWebhook(hook.id, { name: "Neu", accounts: [a.id, "gibt-es-nicht"] }),
    ).rejects.toMatchObject({ status: 400, messageCode: "target_account_unknown" });
    expect(await service.getWebhook(hook.id)).toMatchObject({ name: "Ziel", accounts: "all" });
    await expect(
      service.setWebhookAccount(hook.id, "gibt-es-nicht", { selected: true }),
    ).rejects.toMatchObject({ status: 400, messageCode: "target_account_unknown" });
    // Auch beim Abwählen, damit ein Tippfehler nicht still aus „alle Konten“ eine Auswahl macht
    await expect(
      service.setWebhookAccount(hook.id, "gibt-es-nicht", { selected: false }),
    ).rejects.toMatchObject({ status: 400, messageCode: "target_account_unknown" });
    expect((await service.getWebhook(hook.id)).accounts).toBe("all");
  });

  it("die Auswahl gehört zum Ziel: ein gelöschtes Ziel nimmt seine Zeilen mit, damit keine verwaisten Paare bleiben", async () => {
    const a = await account("A", "a");
    const hook = await target("Ziel", [a.id]);
    service.deleteWebhook(hook.id);
    const rows = db.$client.query("SELECT count(*) AS n FROM webhook_accounts").get() as {
      n: number;
    };
    expect(rows.n).toBe(0);
  });
});
