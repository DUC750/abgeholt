/**
 * Nachprüfung #84 (TDD-Review): Desktop-Meldung zur Frage genau einmal je Konto (P1) und Vorrang in nextStep (Z1).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { MCP_TOOLS } from "../src/server/mcp/tools.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

let offered: { id: string; date: string }[];
let broken: Set<string>;
let listFails: boolean;
let askCode: boolean;

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  async listInvoices(ctx) {
    if (listFails) throw new Error("Portal down");
    if (askCode) await ctx.ask.code("SMS-Code");
    return offered.map((o) => ({ ...o, total: 100, title: o.id }));
  },
  async download(_ctx, invoice) {
    if (broken.has(invoice.id)) throw new Error("Portal antwortet nicht");
    return { bytes: pdf(invoice.id), filename: `${invoice.id}.pdf` };
  },
});

let service: Service;
let db: Db;
let cleanup: () => Promise<void>;
let notices: { title: string; text: string }[];

beforeEach(async () => {
  const t = await testDir("nachpruefung-84-tdd");
  cleanup = t.cleanup;
  offered = [];
  broken = new Set();
  listFails = false;
  askCode = false;
  notices = [];
  db = openDb(`${t.dir}/abgeholt.db`);
  service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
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
  service.createWebhook({ name, url: `https://${name.toLowerCase()}.example/upload`, ...extra });
async function fetchNow(accountId: string) {
  await service.startRun(accountId);
  await service.idle();
}
const offer = (...ids: string[]) => {
  offered = ids.map((id, n) => ({ id, date: `2026-11-${String(10 + n).padStart(2, "0")}` }));
};
const questionNotices = () => notices.filter((n) => n.text.includes("senden?"));

describe("Nachprüfung #84: Desktop-Meldung je Konto genau einmal", () => {
  it("keine Meldung beim Anlegen oder Einschalten des Ziels selbst, erst am Ende des nächsten Abrufs, mit Anzahl und Zielen nach Name", async () => {
    const a = await account();
    offer("R1", "R2");
    broken = new Set(["R2"]);
    await fetchNow(a.id);
    expect(questionNotices()).toHaveLength(0);
    const off = await target("Steuerberatung", { enabled: false });
    expect(questionNotices()).toHaveLength(0);
    await target("Buchhaltung");
    await service.updateWebhook(off.id, { enabled: true });
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(1);
    expect(questionNotices()).toHaveLength(0);
    broken = new Set();
    await fetchNow(a.id);
    expect(questionNotices()).toEqual([
      {
        title: "Abgeholt: Telekom",
        text: "2 Rechnungen abgeholt. An Buchhaltung, Steuerberatung senden? Antwort in Abgeholt unter „Konten“",
      },
    ]);
  });

  it("nach Aus- und Wiedereinschalten zwischen zwei Abrufen keine zweite Meldung", async () => {
    const hook = await target("Steuerberatung");
    const a = await account();
    offer("R1", "R2");
    broken = new Set(["R2"]);
    await fetchNow(a.id);
    expect(questionNotices()).toHaveLength(1);
    await service.updateWebhook(hook.id, { enabled: false });
    await fetchNow(a.id);
    await service.updateWebhook(hook.id, { enabled: true });
    await fetchNow(a.id);
    broken = new Set();
    await fetchNow(a.id);
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(2);
    expect(questionNotices()).toHaveLength(1);
  });

  it("ganz gescheiterter Abruf ohne Rechnungen meldet nichts; der erste erfolgreiche meldet genau einmal, weitere Abrufe nicht", async () => {
    await target("Steuerberatung");
    const a = await account();
    listFails = true;
    await fetchNow(a.id);
    expect(questionNotices()).toHaveLength(0);
    listFails = false;
    offer("R1");
    await fetchNow(a.id);
    expect(questionNotices()).toHaveLength(1);
    expect(questionNotices()[0]!.text).toMatch(/^1 Rechnung abgeholt\. An Steuerberatung senden\?/);
    offer("R1", "R2");
    await fetchNow(a.id);
    expect(questionNotices()).toHaveLength(1);
  });

  it("je Konto eine eigene Meldung; nach der Antwort keine mehr", async () => {
    await target("Steuerberatung");
    const a = await account("Telekom");
    const b = await account("Vodafone");
    offer("R1");
    await fetchNow(a.id);
    offer("R2");
    await fetchNow(b.id);
    expect(questionNotices().map((n) => n.title)).toEqual([
      "Abgeholt: Telekom",
      "Abgeholt: Vodafone",
    ]);
    service.releaseAccount(a.id, { send: false });
    offer("R2", "R3");
    await fetchNow(a.id);
    expect(questionNotices()).toHaveLength(2);
  });
});

describe("Nachprüfung #84: nextStep in overview", () => {
  const stepOf = async (name: string) => {
    const tool = MCP_TOOLS.find((t) => t.name === "overview")!;
    const result = (await tool.run({}, { service, base: "http://localhost" })) as {
      accounts: { name: string; nextStep: string | null }[];
    };
    return result.accounts.find((x) => x.name === name)?.nextStep;
  };

  it("Code geht vor der offenen Frage", async () => {
    await target("Steuerberatung");
    const a = await account();
    offer("R1", "R2");
    broken = new Set(["R2"]);
    await fetchNow(a.id);
    expect(await stepOf("Telekom")).toMatch(/^Fetch again/);
    broken = new Set();
    await fetchNow(a.id);
    expect(await stepOf("Telekom")).toBe(
      "2 invoices wait for the answer “Send” or “Don’t send” to Steuerberatung: answer in Abgeholt, under Accounts (not possible through MCP)",
    );
    askCode = true;
    await service.startRun(a.id);
    await expect.poll(async () => (await service.getAccount(a.id)).lastRun?.status).toBe("waiting");
    expect(await stepOf("Telekom")).toBe("Enter code: SMS-Code (tool enter_code)");
    const run = (await service.getAccount(a.id)).lastRun!;
    service.answerPrompt(run.id, { promptId: run.prompt!.id, code: "1" });
    askCode = false;
  });
});
