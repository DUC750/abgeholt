/**
 * Nachprüfung #84: Im MCP-Werkzeug `overview` nennt `nextStep` die offene Frage eines neuen Kontos nur, wenn sonst
 * kein Schritt ansteht. Code und Anmeldung gehen vor, wie ein gescheiterter Abruf.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { runs } from "../src/server/db/schema.ts";
import { MCP_TOOLS } from "../src/server/mcp/tools.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** Diese Rechnung lässt sich nicht laden: Der erste Abruf scheitert teilweise, R1 bleibt zurückgehalten */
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

let service: Service;
let db: Db;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  const t = await testDir("held-invoices-next-step");
  cleanup = t.cleanup;
  db = openDb(`${t.dir}/abgeholt.db`);
  service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
    now: () => new Date("2026-12-01T10:00:00Z"),
    fetch: (async () => new Response("{}", { status: 201 })) as unknown as typeof fetch,
  });
});

afterEach(async () => {
  await service.idle();
  db.$client.close();
  await cleanup();
});

const nextStepOf = async (name: string) => {
  const tool = MCP_TOOLS.find((t) => t.name === "overview")!;
  const result = (await tool.run({}, { service, base: "http://localhost" })) as {
    accounts: { name: string; nextStep: string | null }[];
  };
  return result.accounts.find((x) => x.name === name)?.nextStep;
};

/** Neues Konto mit offener Frage (eine Rechnung, ein Ziel), danach ein späterer Abruf im Zustand `status` */
async function questionThen(status: "waiting" | "login_required") {
  await service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
  const a = await service.createAccount({ recipeId: "beispiel", name: "Telekom" });
  await service.startRun(a.id);
  await service.idle();
  expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(1);
  db.insert(runs)
    .values({
      id: `run-${status}`,
      accountId: a.id,
      recipeId: "beispiel",
      recipeVersion: "1.0.0",
      status,
      since: "2026-01-01",
      startedAt: "2026-12-02T10:00:00.000Z",
    })
    .run();
  expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(1);
}

describe("Nachprüfung #84: Vorrang in nextStep", () => {
  it("nennt bei wartendem Code zuerst den Code und nicht die Frage, damit der Abruf nicht stehen bleibt", async () => {
    await questionThen("waiting");
    expect(await nextStepOf("Telekom")).toMatch(/^Enter code/);
  });

  it("nennt bei nötiger Anmeldung zuerst die Anmeldung und nicht die Frage, damit das Konto wieder abholt", async () => {
    await questionThen("login_required");
    expect(await nextStepOf("Telekom")).toMatch(/Sign in/);
  });
});
