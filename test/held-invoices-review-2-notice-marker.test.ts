/**
 * Nachprüfung 2 zu #84 (TDD-Review): Ob die Desktop-Meldung zur Frage schon kam, steht am Konto (P1, Migration 0009),
 * nicht nur im Speicher des laufenden Prozesses. Nach einem Neustart der App kommt dieselbe Frage nicht noch einmal.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** R2 lässt sich nicht laden: Die Abrufe scheitern teilweise, R1 bleibt zurückgehalten */
const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  async listInvoices() {
    return [
      { id: "R1", date: "2026-11-10", total: 100, title: "R1" },
      { id: "R2", date: "2026-11-11", total: 100, title: "R2" },
    ];
  },
  async download(_ctx, invoice) {
    if (invoice.id === "R2") throw new Error("Portal antwortet nicht");
    return { bytes: pdf(invoice.id), filename: `${invoice.id}.pdf` };
  },
});

let dir: string;
let file: string;
let db: Db;
let cleanup: () => Promise<void>;
let notices: { title: string; text: string }[];

async function start(): Promise<Service> {
  db = openDb(file);
  return createService({
    db,
    dataDir: dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(dir),
    fetch: (async () => new Response("{}", { status: 201 })) as unknown as typeof fetch,
    notify: (title, text) => notices.push({ title, text }),
  });
}

beforeEach(async () => {
  const t = await testDir("nachpruefung-2-84-marker");
  cleanup = t.cleanup;
  dir = t.dir;
  file = `${t.dir}/abgeholt.db`;
  notices = [];
});

afterEach(async () => {
  await cleanup();
});

const questionNotices = () => notices.filter((n) => n.text.includes("senden?"));

describe("Nachprüfung 2 #84: Merkmal „gemeldet“ am Konto", () => {
  it("die Meldung setzt question_notified_at am Konto, und nach einem Neustart kommt dieselbe Frage nicht noch einmal", async () => {
    const first = await start();
    await first.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    const a = await first.createAccount({ recipeId: "beispiel", name: "Telekom" });
    await first.startRun(a.id);
    await first.idle();
    expect(questionNotices()).toHaveLength(1);
    const row = db.$client
      .query("SELECT question_notified_at AS notifiedAt FROM accounts WHERE id = ?")
      .get(a.id) as { notifiedAt: string | null };
    expect(row.notifiedAt, "Merkmal „gemeldet“ am Konto").not.toBeNull();
    db.$client.close();

    // Neustart: neuer Dienst auf derselben Datenbank, die Frage steht noch
    const second = await start();
    try {
      expect((await second.getAccount(a.id)).heldInvoices?.count).toBe(1);
      await second.startRun(a.id);
      await second.idle();
      expect(questionNotices()).toHaveLength(1);
    } finally {
      await second.idle();
      db.$client.close();
    }
  });
});
