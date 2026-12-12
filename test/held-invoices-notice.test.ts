/**
 * Prüfung #84: Die Desktop-Meldung zur Frage „N Rechnungen von <Konto> abgeholt. An <Ziele> senden?“ kommt nach dem
 * Auftrag einmal, wenn die Frage entsteht, auch bei einem Abruf nach Zeitplan. Beide Tests sind auf ae5350e rot.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** Was das Portal gerade anbietet; jeder Test setzt es selbst */
let offered: { id: string; date: string }[];
/** Diese Rechnungen lassen sich nicht laden (der Abruf scheitert teilweise) */
let broken: Set<string>;
/** Ist gesetzt, wartet das Laden dieser Rechnung, bis `open()` gerufen wird */
let gate: { id: string; reached: () => void; wait: Promise<void> } | null;

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  async listInvoices() {
    return offered.map((o) => ({ ...o, total: 100, title: o.id }));
  },
  async download(_ctx, invoice) {
    if (broken.has(invoice.id)) throw new Error("Portal antwortet nicht");
    if (gate?.id === invoice.id) {
      gate.reached();
      await gate.wait;
    }
    return { bytes: pdf(invoice.id), filename: `${invoice.id}.pdf` };
  },
});

let service: Service;
let db: Db;
let cleanup: () => Promise<void>;
let notices: { title: string; text: string }[];

beforeEach(async () => {
  const t = await testDir("held-invoices-notice");
  cleanup = t.cleanup;
  offered = [];
  broken = new Set();
  gate = null;
  notices = [];
  db = openDb(`${t.dir}/abgeholt.db`);
  service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
    // Feste Uhr: alle Abrufe beginnen im selben Augenblick, die Reihenfolge darf daran nicht hängen
    now: () => new Date("2026-12-01T10:00:00Z"),
    fetch: (async () => new Response("{}", { status: 201 })) as unknown as typeof fetch,
    notify: (title, text) => notices.push({ title, text }),
  });
});

afterEach(async () => {
  await service.idle();
  db.$client.close();
  await cleanup();
});

const account = (name = "Telekom") => service.createAccount({ recipeId: "beispiel", name });

const target = (name: string, extra: object = {}) =>
  service.createWebhook({
    name,
    url: `https://${name.toLowerCase().replaceAll(" ", "-")}.example/upload`,
    ...extra,
  });

async function fetchNow(accountId: string) {
  await service.startRun(accountId);
  await service.idle();
  return service.listRuns({ accountId, limit: 1 })[0]!;
}

const offer = (...ids: string[]) => {
  offered = ids.map((id, n) => ({ id, date: `2026-11-${String(10 + n).padStart(2, "0")}` }));
};

const questionNotices = () => notices.filter((n) => n.text.includes("senden"));

function gateAt(id: string) {
  let reached = () => {};
  let open = () => {};
  const atGate = new Promise<void>((r) => {
    reached = r;
  });
  gate = {
    id,
    reached: () => reached(),
    wait: new Promise<void>((r) => {
      open = r;
    }),
  };
  return { atGate, open: () => open() };
}

describe("Prüfung #84: Desktop-Meldung genau einmal", () => {
  it("meldet die Frage auch, wenn sie erst durch ein später angelegtes Ziel entsteht (spätestens beim nächsten Abruf nach Zeitplan)", async () => {
    const a = await account();
    offer("R1");
    broken = new Set(["R1"]);
    // Erster Abruf scheitert ganz, nichts gespeichert, keine Frage
    await fetchNow(a.id);
    broken = new Set();
    // Kein Ziel: Rechnung wird zurückgehalten, Frage unsichtbar
    offer("R1", "R2");
    await fetchNow(a.id);
    expect((await service.getAccount(a.id)).heldInvoices).toBeNull();
    expect(questionNotices()).toHaveLength(0);
    await target("Steuerberatung");
    // Jetzt entsteht die Frage
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(2);
    // Nächster Abruf nach Zeitplan (holt nichts Neues)
    await fetchNow(a.id);
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(2);
    expect(questionNotices()).toHaveLength(1);
  });

  it("meldet dieselbe Frage nicht ein zweites Mal, wenn das Ziel während eines späteren Abrufs aus- und wieder eingeschaltet wird", async () => {
    const hook = await target("Steuerberatung");
    const a = await account();
    offer("R1");
    broken = new Set(["R1"]);
    await fetchNow(a.id);
    broken = new Set();
    offer("R1", "R2");
    // Zweiter Abruf: R1 gespeichert, R2 scheitert -> Frage entsteht, Meldung 1
    broken = new Set(["R2"]);
    await fetchNow(a.id);
    broken = new Set();
    expect(questionNotices()).toHaveLength(1);
    await service.updateWebhook(hook.id, { enabled: false });
    const g = gateAt("R2");
    await service.startRun(a.id);
    await g.atGate;
    await service.updateWebhook(hook.id, { enabled: true });
    g.open();
    await service.idle();
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(2);
    expect(questionNotices()).toHaveLength(1);
  });
});
