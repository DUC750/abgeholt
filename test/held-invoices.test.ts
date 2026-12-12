/**
 * Erster Abruf eines neuen Kontos (#84): Seine Rechnungen gehen nicht von selbst an die Ziele, bis jemand die Frage
 * „N Rechnungen von <Konto> abgeholt. An <Ziele> senden?“ beantwortet. Zurückgehalten wird bis einschließlich des
 * ersten erfolgreichen Abrufs, auch aus vorher gescheiterten Abrufen.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { deliveries, invoices } from "../src/server/db/schema.ts";
import { MCP_TOOLS } from "../src/server/mcp/tools.ts";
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
  const t = await testDir("held-invoices");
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

/** Zustellungen je Ziel, als „Ziel:Rechnungsnummer“ sortiert */
function queued() {
  return db
    .select({ webhookId: deliveries.webhookId, invoiceId: invoices.invoiceId })
    .from(deliveries)
    .innerJoin(invoices, eq(invoices.id, deliveries.invoiceId))
    .all()
    .map((d) => `${d.webhookId}:${d.invoiceId}`)
    .sort();
}

const offer = (...ids: string[]) => {
  offered = ids.map((id, n) => ({ id, date: `2026-11-${String(10 + n).padStart(2, "0")}` }));
};

describe("Erster Abruf eines neuen Kontos", () => {
  it("stellt nichts zu und fragt am Konto mit Anzahl und Ziel, damit ein neues Konto nicht ungefragt 300 Rechnungen an die Steuerberatung schickt", async () => {
    const hook = await target("Steuerberatung");
    const a = await account();
    offer("R1", "R2", "R3");
    expect((await fetchNow(a.id)).status).toBe("ok");
    expect(queued()).toEqual([]);
    expect((await service.getAccount(a.id)).heldInvoices).toEqual({
      count: 3,
      targets: [{ id: hook.id, name: "Steuerberatung" }],
    });
    expect(service.overview().accountsNeedingAttention).toBe(1);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.title).toContain("Telekom");
    expect(notices[0]!.text).toContain("3");
  });

  it("hält auch Rechnungen aus einem teilweise gescheiterten ersten Abruf zurück, und der folgende erste erfolgreiche Abruf reiht ebenfalls nichts ein, damit ein Fehler im Portal die Frage nicht umgeht", async () => {
    await target("Steuerberatung");
    const a = await account();
    offer("R1", "R2");
    broken = new Set(["R2"]);
    expect((await fetchNow(a.id)).status).toBe("failed");
    expect(queued()).toEqual([]);
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(1);
    broken = new Set();
    offer("R1", "R2", "R3");
    expect((await fetchNow(a.id)).status).toBe("ok");
    expect(queued()).toEqual([]);
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(3);
    // Die Frage entstand beim ersten Abruf; der zweite meldet sie nicht noch einmal
    expect(notices.filter((n) => n.text.includes("senden"))).toHaveLength(1);
  });

  it("nach dem ersten erfolgreichen Abruf gehen neue Rechnungen wie bisher raus, auch wenn die Frage noch offen ist, damit ein vergessenes Konto nicht ewig zurückhält", async () => {
    const hook = await target("Steuerberatung");
    const a = await account();
    offer("R1");
    await fetchNow(a.id);
    offer("R1", "R2");
    await fetchNow(a.id);
    expect(queued()).toEqual([`${hook.id}:R2`]);
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(1);
  });

  it("ohne eingeschaltetes Ziel für das Konto keine Frage; sobald ein Ziel das Konto bekommt, erscheint sie, damit niemand eine Frage ohne Empfänger beantworten muss", async () => {
    const a = await account();
    const other = await account("Andere");
    await target("Nur andere", { accounts: [other.id] });
    const off = await target("Aus", { enabled: false });
    offer("R1", "R2");
    await fetchNow(a.id);
    expect((await service.getAccount(a.id)).heldInvoices).toBeNull();
    expect(service.overview().accountsNeedingAttention).toBe(0);
    const hook = await target("Steuerberatung", { accounts: [a.id] });
    expect((await service.getAccount(a.id)).heldInvoices).toEqual({
      count: 2,
      targets: [{ id: hook.id, name: "Steuerberatung" }],
    });
    expect(service.overview().accountsNeedingAttention).toBe(1);
    // Ein eingeschaltetes Ziel kommt in die Frage dazu, ein ausgeschaltetes fällt heraus
    await service.updateWebhook(off.id, { enabled: true });
    await service.updateWebhook(hook.id, { enabled: false });
    expect((await service.getAccount(a.id)).heldInvoices?.targets.map((t) => t.name)).toEqual([
      "Aus",
    ]);
    await service.updateWebhook(off.id, { enabled: false });
    expect((await service.getAccount(a.id)).heldInvoices).toBeNull();
    expect(queued()).toEqual([]);
  });

  it("ein Konto ohne Rechnungen fragt nicht, damit die Liste nach einem leeren ersten Abruf ruhig bleibt", async () => {
    await target("Steuerberatung");
    const a = await account();
    await fetchNow(a.id);
    expect((await service.getAccount(a.id)).heldInvoices).toBeNull();
    expect(notices).toEqual([]);
  });
});

describe("Antwort auf die Frage", () => {
  it("„Senden“ stellt jede zurückgehaltene Rechnung genau einmal an jedes eingeschaltete Ziel des Kontos zu, damit nichts fehlt und nichts doppelt ankommt", async () => {
    const a = await account();
    const other = await account("Andere");
    const all = await target("Steuerberatung");
    const chosen = await target("Buchhaltung", { accounts: [a.id] });
    await target("Nur andere", { accounts: [other.id] });
    await target("Aus", { enabled: false });
    offer("R1", "R2");
    await fetchNow(a.id);
    expect((await service.getAccount(a.id)).heldInvoices?.targets.map((t) => t.name)).toEqual([
      "Buchhaltung",
      "Steuerberatung",
    ]);
    // Die Antwort nennt die Ziele, an die gesendet wurde, nur mit Kennung und Name (keine Adresse, keine Header)
    expect(service.releaseAccount(a.id, { send: true })).toEqual({
      queued: 4,
      targets: [
        { id: chosen.id, name: "Buchhaltung" },
        { id: all.id, name: "Steuerberatung" },
      ],
    });
    expect(queued()).toEqual(
      [`${all.id}:R1`, `${all.id}:R2`, `${chosen.id}:R1`, `${chosen.id}:R2`].sort(),
    );
    expect((await service.getAccount(a.id)).heldInvoices).toBeNull();
    expect(service.overview().accountsNeedingAttention).toBe(0);
    offer("R1", "R2", "R3");
    await fetchNow(a.id);
    expect(queued()).toHaveLength(6);
    expect(queued()).toEqual(expect.arrayContaining([`${all.id}:R3`, `${chosen.id}:R3`]));
  });

  it("„Nicht senden“ stellt nichts zu, beendet die Frage und lässt künftige Rechnungen wie bisher raus, damit nur Altes zurückbleibt", async () => {
    const hook = await target("Steuerberatung");
    const a = await account();
    offer("R1", "R2");
    await fetchNow(a.id);
    expect(service.releaseAccount(a.id, { send: false })).toEqual({ queued: 0, targets: [] });
    expect(queued()).toEqual([]);
    expect((await service.getAccount(a.id)).heldInvoices).toBeNull();
    // Die Rechnungen bleiben in Abgeholt, „Vorhandene senden“ schickt sie weiter
    expect(service.listInvoices({}).total).toBe(2);
    expect(service.countExisting(hook.id)).toEqual({ count: 2 });
    offer("R1", "R2", "R3");
    await fetchNow(a.id);
    expect(queued()).toEqual([`${hook.id}:R3`]);
  });

  it("„Senden“ ergänzt nach „Vorhandene senden“ an einem Ziel nur, was noch fehlt, damit dort nichts doppelt ankommt", async () => {
    const first = await target("Steuerberatung");
    const second = await target("Buchhaltung");
    const a = await account();
    offer("R1", "R2");
    await fetchNow(a.id);
    expect(service.sendExisting(first.id)).toEqual({ queued: 2 });
    // Erst diesen Zustelldurchlauf abwarten: idle() wartet nur auf den laufenden, nicht auf einen nachgeschobenen
    await service.idle();
    // „Vorhandene senden“ beantwortet die Frage nicht
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(2);
    expect(service.releaseAccount(a.id, { send: true })).toEqual({
      queued: 2,
      targets: [
        { id: second.id, name: "Buchhaltung" },
        { id: first.id, name: "Steuerberatung" },
      ],
    });
    expect(queued()).toEqual(
      [`${first.id}:R1`, `${first.id}:R2`, `${second.id}:R1`, `${second.id}:R2`].sort(),
    );
  });

  it("„Senden“ ohne eingeschaltetes Ziel lehnt der Server mit 409 ab und gibt nicht frei, „Nicht senden“ gibt auch ohne Ziel frei, damit kein Konto still freigegeben wird, ohne dass etwas rausging", async () => {
    const hook = await target("Steuerberatung");
    const a = await account();
    offer("R1");
    await fetchNow(a.id);
    await service.updateWebhook(hook.id, { enabled: false });
    expect(() => service.releaseAccount(a.id, { send: true })).toThrow(
      expect.objectContaining({ status: 409, messageCode: "release_no_target" }),
    );
    expect(queued()).toEqual([]);
    // Nicht freigegeben: Mit eingeschaltetem Ziel steht die Frage wieder da
    await service.updateWebhook(hook.id, { enabled: true });
    expect((await service.getAccount(a.id)).heldInvoices?.count).toBe(1);
    await service.updateWebhook(hook.id, { enabled: false });
    expect(service.releaseAccount(a.id, { send: false })).toEqual({ queued: 0, targets: [] });
    await service.updateWebhook(hook.id, { enabled: true });
    expect((await service.getAccount(a.id)).heldInvoices).toBeNull();
  });

  it("eine zweite Antwort und eine Antwort für ein unbekanntes Konto werden abgelehnt, ohne etwas einzureihen, damit ein doppelter Klick nichts noch einmal schickt", async () => {
    await target("Steuerberatung");
    const a = await account();
    offer("R1");
    await fetchNow(a.id);
    service.releaseAccount(a.id, { send: false });
    expect(() => service.releaseAccount(a.id, { send: true })).toThrow(
      expect.objectContaining({ status: 409, messageCode: "account_already_released" }),
    );
    expect(() => service.releaseAccount("gibt-es-nicht", { send: true })).toThrow(
      expect.objectContaining({ status: 404, messageCode: "account_not_found" }),
    );
    expect(queued()).toEqual([]);
  });

  for (const send of [true, false]) {
    it(`eine Antwort („${send ? "Senden" : "Nicht senden"}“) während des laufenden ersten Abrufs behandelt jede Rechnung genau einmal, damit keine doppelt rausgeht oder verloren geht`, async () => {
      const hook = await target("Steuerberatung");
      const a = await account();
      offer("R1", "R2");
      let reached = () => {};
      let open = () => {};
      const atGate = new Promise<void>((r) => {
        reached = r;
      });
      gate = {
        id: "R2",
        reached: () => reached(),
        wait: new Promise<void>((r) => {
          open = r;
        }),
      };
      await service.startRun(a.id);
      await atGate;
      // R1 ist gespeichert und zurückgehalten, R2 wird gerade geladen
      expect(service.releaseAccount(a.id, { send })).toEqual({
        queued: send ? 1 : 0,
        targets: send ? [{ id: hook.id, name: "Steuerberatung" }] : [],
      });
      open();
      await service.idle();
      // Nach der Antwort ist das Konto freigegeben: R2 geht wie bisher raus
      expect(queued()).toEqual(send ? [`${hook.id}:R1`, `${hook.id}:R2`] : [`${hook.id}:R2`]);
      expect((await service.getAccount(a.id)).heldInvoices).toBeNull();
    });
  }
});

describe("REST und Assistent", () => {
  it("die Antwort geht über POST /accounts/{id}/release; der Assistent sieht die Frage in accounts, hat aber kein Werkzeug zum Beantworten, damit nur ein Mensch über das Senden entscheidet", async () => {
    await target("Steuerberatung");
    const a = await account();
    offer("R1");
    await fetchNow(a.id);
    const tool = MCP_TOOLS.find((t) => t.name === "accounts")!;
    const result = (await tool.run({}, { service, base: "http://localhost" })) as {
      name: string;
      heldInvoices: unknown;
    }[];
    expect(result.find((x) => x.name === "Telekom")?.heldInvoices).toEqual({
      count: 1,
      targets: ["Steuerberatung"],
    });
    const sources = await Promise.all(
      ["tools.ts", "develop-tools.ts", "tool.ts", "server.ts"].map((f) =>
        readFile(join(import.meta.dirname, "../src/server/mcp", f), "utf8"),
      ),
    );
    expect(sources.join("\n")).not.toContain("releaseAccount");
  });
});

describe("Assistent: nächster Schritt in overview", () => {
  const overviewOf = async (name: string) => {
    const tool = MCP_TOOLS.find((t) => t.name === "overview")!;
    const result = (await tool.run({}, { service, base: "http://localhost" })) as {
      accounts: { name: string; nextStep: string | null }[];
    };
    return result.accounts.find((x) => x.name === name)?.nextStep;
  };

  it("nennt die offene Frage als nächsten Schritt, wenn sonst nichts ansteht, damit der Assistent nicht meldet, alles laufe, während Rechnungen auf eine Antwort warten", async () => {
    await target("Steuerberatung");
    const a = await account();
    offer("R1", "R2");
    broken = new Set(["R2"]);
    await fetchNow(a.id);
    // Ein gescheiterter Abruf geht vor: erst erneut abrufen
    expect(await overviewOf("Telekom")).toMatch(/^Fetch again/);
    broken = new Set();
    await fetchNow(a.id);
    const step = await overviewOf("Telekom");
    expect(step).toMatch(/Send/);
    expect(step).toMatch(/under Accounts/);
    service.releaseAccount(a.id, { send: false });
    expect(await overviewOf("Telekom")).toBeNull();
  });
});
