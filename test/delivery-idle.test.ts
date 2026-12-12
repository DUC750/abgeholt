/**
 * Warten auf Zustellungen (#120): Ein Auslöser während eines Durchlaufs hängt einen weiteren an. `idle()` kehrt erst
 * zurück, wenn kein Durchlauf mehr läuft oder nachfolgt; die App schließt die Datenbank beim Beenden erst danach, damit
 * nichts gesendet wird, dessen Ergebnis nicht mehr gespeichert werden kann.
 */
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { createApp } from "../src/server/app.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { deliveries } from "../src/server/db/schema.ts";
import type { Service } from "../src/server/service.ts";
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

let dir: string;
let cleanup: () => Promise<void>;
/** Wie das Ziel antwortet, je Rechnung über `?r=` */
let answers: Record<string, number>;
/** Adressen der Versuche, die beim Ziel ankamen */
let calls: string[];
/** Hält jeden Versuch an, bis der Test ihn freigibt */
let gate: Promise<void>;
let open: () => void;
/** Meldet, sobald ein Versuch beim Ziel ankommt */
let arrived: (url: string) => void;

beforeEach(async () => {
  const t = await testDir("delivery-idle");
  dir = t.dir;
  cleanup = t.cleanup;
  answers = {};
  calls = [];
  gate = Promise.resolve();
  open = () => {};
  arrived = () => {};
});

afterEach(async () => {
  await cleanup();
});

async function makeApp() {
  return createApp({
    dataDir: join(dir, "daten"),
    recipesDir: "",
    recipes: { recipes: new Map([["beispiel", { recipe, readme: null }]]), errors: [] },
    deliveryIntervalMs: 0,
    fetch: (async (url: string) => {
      calls.push(String(url));
      arrived(String(url));
      await gate;
      const ref = new URL(String(url)).searchParams.get("r") ?? "";
      return new Response("{}", { status: answers[ref] ?? 201 });
    }) as unknown as typeof fetch,
  });
}

/**
 * Rechnung r-1 ist endgültig gescheitert (400), r-2 wartet auf die Wiederholung (500). Dann läuft ein Durchlauf für r-2
 * und hängt beim Ziel, bis der Test `open()` ruft; `retryFailed` („Erneut senden“ für r-1) hängt einen zweiten an.
 */
async function firstRunHanging(service: Service) {
  await service.createWebhook({
    name: "Ziel",
    url: "https://ziel.example/upload?r={{invoice_id}}",
  });
  const account = await releasedAccount(service, {
    recipeId: "beispiel",
    name: "A",
    secrets: { token: "t" },
  });
  answers = { "r-1": 400, "r-2": 500 };
  await service.startRun(account.id, { since: "2026-01-01" });
  await service.idle();
  const failed = service.listDeliveries({ status: "failed" });
  expect(failed.map((d) => d.externalInvoiceId)).toEqual(["r-1"]);
  answers = {};
  calls = [];

  gate = new Promise((resolve) => {
    open = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    arrived = () => resolve();
  });
  // „Erneut senden“ für r-2 startet den ersten Durchlauf (sein nächster Versuch läge sonst in der Zukunft)
  const first = service.retryDelivery(service.listDeliveries({ status: "pending" })[0]!.id);
  await reached;
  const failedId = failed[0]!.id;
  // Läuft der erste Durchlauf, hängt „Erneut senden“ für r-1 einen zweiten an
  return { first, retryFailed: () => service.retryDelivery(failedId), failedId };
}

describe("idle() und Beenden der App", () => {
  it("idle() kehrt erst zurück, wenn auch ein angehängter Durchlauf fertig ist, statt schon nach dem ersten", async () => {
    const app = await makeApp();
    const { first, retryFailed, failedId } = await firstRunHanging(app.service);
    const second = retryFailed();
    let done = false;
    const idle = app.service.idle().then(() => {
      done = true;
    });
    open();
    await idle;
    expect(done).toBe(true);
    expect(calls.map((u) => new URL(u).searchParams.get("r"))).toEqual(["r-2", "r-1"]);
    // Was gesendet wurde, ist schon gespeichert, wenn idle() zurückkehrt
    expect(app.service.listDeliveries({ id: failedId })[0]).toMatchObject({ status: "sent" });
    await Promise.all([first, second]);
    await app.close();
  });

  it("idle() wartet auch auf einen Durchlauf, der erst angehängt wird, während es schon wartet", async () => {
    const app = await makeApp();
    const { first, retryFailed, failedId } = await firstRunHanging(app.service);
    let done = false;
    const idle = app.service.idle().then(() => {
      done = true;
    });
    // Der erste Durchlauf hängt, bis open() kommt: Nach einer Pause wartet idle() sicher schon auf ihn
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(done).toBe(false);
    // Jetzt hängt „Erneut senden“ für r-1 einen zweiten Durchlauf an
    const queued = retryFailed();
    open();
    await idle;
    expect(done).toBe(true);
    expect(app.service.listDeliveries({ id: failedId })[0]).toMatchObject({ status: "sent" });
    await Promise.all([first, queued]);
    await app.close();
  });

  it("nach dem Beenden der App ist jeder Versuch, der beim Ziel ankam, gespeichert, damit eine Rechnung nach dem Neustart nicht doppelt rausgeht", async () => {
    const app = await makeApp();
    const { first, retryFailed } = await firstRunHanging(app.service);
    const second = retryFailed();
    first.catch(() => {});
    second.catch(() => {});
    const closed = app.close();
    open();
    await closed;
    await Promise.allSettled([first, second]);
    // Kein Durchlauf darf nach dem Beenden noch laufen
    await new Promise((resolve) => setTimeout(resolve, 50));

    const db: Db = openDb(join(dir, "daten", "abgeholt.db"));
    try {
      const rows = db.select().from(deliveries).all();
      const sent = rows.filter((d) => d.status === "sent").length;
      expect(calls).toHaveLength(2);
      expect(sent).toBe(calls.length);
    } finally {
      db.$client.close();
    }
  });
});
