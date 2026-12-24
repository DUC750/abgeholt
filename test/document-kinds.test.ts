/**
 * Dokumente anderer Art (#123): Vertrag, CSV, Arten je Ziel und Bestand, erste Frage, Verwerfen und API.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { createApp } from "../src/server/app.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { deliveries, invoices } from "../src/server/db/schema.ts";
import { MCP_TOOLS } from "../src/server/mcp/tools.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);
const csv = (text: string) => new TextEncoder().encode(`Spalte;Wert\n${text};1\n`);

type Offer = {
  id: string;
  date: string;
  documentKind?: string;
  file: "pdf" | "xml" | "csv";
  filename?: string;
};

let offered: Offer[] = [];
let failFetch = false;

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  documentKinds: [{ id: "payout", label: { de: "Auszahlung", en: "Payout" } }],
  async listInvoices() {
    return offered.map(({ file: _, filename: __, ...ref }) => ({
      ...ref,
      total: 100,
      title: ref.id,
    }));
  },
  async download(_ctx, invoice) {
    const offer = offered.find((o) => o.id === invoice.id);
    if (!offer) throw new Error("nicht angeboten");
    if (offer.file === "pdf") return { bytes: pdf(offer.id), filename: `${offer.id}.pdf` };
    if (offer.file === "xml")
      return { bytes: new TextEncoder().encode("<Invoice/>"), filename: `${offer.id}.xml` };
    return { bytes: csv(offer.id), filename: offer.filename ?? `${offer.id}.csv` };
  },
});

let service: Service;
let db: Db;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  const t = await testDir("document-kinds");
  cleanup = t.cleanup;
  offered = [];
  failFetch = false;
  db = openDb(`${t.dir}/abgeholt.db`);
  service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
    now: () => new Date("2026-12-01T10:00:00Z"),
    fetch: (async () => {
      if (failFetch) throw new Error("offline");
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch,
  });
});

afterEach(async () => {
  await service.idle();
  db.$client.close();
  await cleanup();
});

const offer = (...docs: Offer[]) => {
  offered = docs;
};

async function fetchNow(accountId: string) {
  await service.startRun(accountId);
  await service.idle();
  return service.listRuns({ accountId, limit: 1 })[0]!;
}

function queued() {
  return db
    .select({
      webhookId: deliveries.webhookId,
      invoiceId: invoices.invoiceId,
      kind: invoices.documentKind,
    })
    .from(deliveries)
    .innerJoin(invoices, eq(invoices.id, deliveries.invoiceId))
    .all()
    .map((d) => `${d.webhookId}:${d.invoiceId}:${d.kind}`)
    .sort();
}

describe("Dokumentenarten im Abruf", () => {
  it("speichert Rechnung ohne Angabe und deklarierte Art mit PDF, XML oder CSV und lässt sie filtern", async () => {
    const account = await service.createAccount({ recipeId: "beispiel", name: "Konto" });
    service.releaseAccount(account.id, { send: false });
    offer(
      { id: "R1", date: "2026-11-01", file: "pdf" },
      { id: "P1", date: "2026-11-02", documentKind: "payout", file: "pdf" },
      { id: "P2", date: "2026-11-03", documentKind: "payout", file: "csv", filename: "payout.csv" },
    );
    expect(await fetchNow(account.id)).toMatchObject({ status: "ok", downloaded: 3 });
    expect(
      service
        .listInvoices({})
        .data.map((i) => [i.invoiceId, i.documentKind, i.kind])
        .sort(),
    ).toEqual([
      ["P1", "payout", "pdf"],
      ["P2", "payout", "csv"],
      ["R1", "invoice", "pdf"],
    ]);
    expect(service.listInvoices({ documentKind: "payout" }).total).toBe(2);
    const payout = service.listInvoices({}).data.find((i) => i.invoiceId === "P2")!;
    const file = await service.getInvoiceFile(payout.id);
    expect(file).toMatchObject({ kind: "csv", filename: "beispiel_2026-11-03_P2.csv" });
    expect(new TextDecoder().decode(file.bytes)).toContain("P2");
    // Ein zweiter Abruf holt weder Rechnung noch Auszahlung noch einmal
    expect(await fetchNow(account.id)).toMatchObject({ status: "ok", downloaded: 0, skipped: 3 });
  });

  it("weist CSV bei Rechnungen, unbekannte Arten und ungültige CSV ab, ohne andere Dokumente zu verlieren", async () => {
    const account = await service.createAccount({ recipeId: "beispiel", name: "Konto" });
    service.releaseAccount(account.id, { send: false });
    offer(
      { id: "GUT", date: "2026-11-01", file: "pdf" },
      { id: "FALSCH", date: "2026-11-02", documentKind: "gift", file: "pdf" },
      { id: "CSV-R", date: "2026-11-03", file: "csv", filename: "rechnung.csv" },
      {
        id: "CSV-P",
        date: "2026-11-04",
        documentKind: "payout",
        file: "csv",
        filename: "beleg.txt",
      },
      { id: "XML-P", date: "2026-11-05", documentKind: "payout", file: "xml" },
    );
    const run = await fetchNow(account.id);
    expect(run.status).toBe("failed");
    expect(run.downloaded).toBe(1);
    expect(run.errors.map((e) => [e.invoiceId, e.step, e.message])).toEqual([
      ["FALSCH", "List invoices", "Unknown document kind “gift”"],
      ["CSV-R", "Check file", "Download is neither PDF nor XML"],
      ["CSV-P", "Check file", "Download is neither PDF nor CSV"],
      ["XML-P", "Check file", "Download is neither PDF nor CSV"],
    ]);
    expect(service.listInvoices({}).data.map((i) => i.invoiceId)).toEqual(["GUT"]);
  });
});

describe("Arten an Ziele", () => {
  it("ein Standardziel bekommt nur Rechnungen, ein Ziel mit Art auch sie, beim Abruf und bei „Vorhandene senden“", async () => {
    const account = await service.createAccount({ recipeId: "beispiel", name: "Konto" });
    service.releaseAccount(account.id, { send: false });
    const standard = await service.createWebhook({
      name: "Standard",
      url: "https://standard.example/upload",
    });
    const mitPayout = await service.createWebhook({
      name: "Payout",
      url: "https://payout.example/upload",
      documentKinds: ["invoice", "payout"],
    });
    expect(standard).toMatchObject({ documentKinds: ["invoice"] });
    expect(mitPayout).toMatchObject({ documentKinds: ["invoice", "payout"] });
    offer(
      { id: "R1", date: "2026-11-01", file: "pdf" },
      { id: "P1", date: "2026-11-02", documentKind: "payout", file: "csv" },
    );
    await fetchNow(account.id);
    expect(queued()).toEqual(
      [
        `${standard.id}:R1:invoice`,
        `${mitPayout.id}:P1:payout`,
        `${mitPayout.id}:R1:invoice`,
      ].sort(),
    );

    const spaeter = await service.createWebhook({
      name: "Später",
      url: "https://spaeter.example/upload",
    });
    expect(service.countExisting(spaeter.id)).toEqual({ count: 1 });
    expect(service.sendExisting(spaeter.id)).toEqual({ queued: 1 });
    await service.idle();
    expect(queued()).toContain(`${spaeter.id}:R1:invoice`);

    const nurPayout = await service.createWebhook({
      name: "Nur Payout",
      url: "https://payout-only.example/upload",
      documentKinds: ["payout"],
    });
    expect(service.countExisting(nurPayout.id)).toEqual({ count: 1 });
    expect(service.sendExisting(nurPayout.id)).toEqual({ queued: 1 });
    await service.idle();
    expect(queued()).toContain(`${nurPayout.id}:P1:payout`);
  });

  it("entfernt Arten nur nach Rückfrage: offene Zustellungen verwerfen, zugestellte bleiben", async () => {
    const account = await service.createAccount({ recipeId: "beispiel", name: "Konto" });
    service.releaseAccount(account.id, { send: false });
    const hook = await service.createWebhook({
      name: "Archiv",
      url: "https://archiv.example/upload",
      documentKinds: ["invoice", "payout"],
    });
    offer({ id: "R1", date: "2026-11-01", file: "pdf" });
    await fetchNow(account.id);
    offer({ id: "P1", date: "2026-11-02", documentKind: "payout", file: "pdf" });
    failFetch = true;
    await fetchNow(account.id);
    const states = db
      .select({ invoiceId: invoices.invoiceId, status: deliveries.status })
      .from(deliveries)
      .innerJoin(invoices, eq(invoices.id, deliveries.invoiceId))
      .all()
      .map((d) => [d.invoiceId, d.status])
      .sort();
    expect(states).toEqual([
      ["P1", "pending"],
      ["R1", "sent"],
    ]);
    await expect(
      Promise.resolve(service.updateWebhook(hook.id, { documentKinds: ["invoice"] })),
    ).rejects.toMatchObject({
      status: 409,
      messageCode: "target_discards_open_deliveries",
      params: { count: 1, withoutAccount: 0 },
    });
    const updated = await service.updateWebhook(hook.id, {
      documentKinds: ["invoice"],
      discardOpen: true,
    });
    expect(updated.documentKinds).toEqual(["invoice"]);
    expect(queued()).toEqual([`${hook.id}:R1:invoice`]);
  });

  it("die erste Frage zählt nur Dokumente, die an ein eingeschaltetes Ziel gehen, und sendet nur passende Arten", async () => {
    const account = await service.createAccount({ recipeId: "beispiel", name: "Neu" });
    const nurRechnung = await service.createWebhook({
      name: "Buchhaltung",
      url: "https://buchhaltung.example/upload",
    });
    offer(
      { id: "R1", date: "2026-11-01", file: "pdf" },
      { id: "P1", date: "2026-11-02", documentKind: "payout", file: "pdf" },
    );
    await fetchNow(account.id);
    expect((await service.getAccount(account.id)).heldInvoices).toEqual({
      count: 1,
      targets: [{ id: nurRechnung.id, name: "Buchhaltung" }],
    });
    const nurPayout = await service.createWebhook({
      name: "Belegt",
      url: "https://belegt.example/upload",
      documentKinds: ["payout"],
    });
    expect((await service.getAccount(account.id)).heldInvoices).toEqual({
      count: 2,
      targets: [
        { id: nurPayout.id, name: "Belegt" },
        { id: nurRechnung.id, name: "Buchhaltung" },
      ],
    });
    expect(service.releaseAccount(account.id, { send: true })).toEqual({
      queued: 2,
      targets: [
        { id: nurPayout.id, name: "Belegt" },
        { id: nurRechnung.id, name: "Buchhaltung" },
      ],
    });
    expect(queued()).toEqual([`${nurPayout.id}:P1:payout`, `${nurRechnung.id}:R1:invoice`].sort());
  });
});

describe("REST für Dokumentenarten", () => {
  it("liefert Art und deklarierte Arten, filtert Rechnungen und Dateien und prüft Zielarten", async () => {
    const t = await testDir("document-kinds-api");
    offered = [
      { id: "R1", date: "2026-11-01", file: "pdf" },
      { id: "P1", date: "2026-11-02", documentKind: "payout", file: "csv" },
    ];
    const app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      recipes: { recipes: new Map([["beispiel", { recipe, readme: null }]]), errors: [] },
      fetch: (async () => new Response("{}", { status: 201 })) as unknown as typeof fetch,
      deliveryIntervalMs: 0,
    });
    try {
      const call = async (method: string, path: string, body?: unknown) => {
        const response = await app.app.request(`http://localhost/api/v1${path}`, {
          method,
          headers: { host: "localhost", ...(body ? { "content-type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
        const text = await response.text();
        return { status: response.status, text, json: text ? JSON.parse(text) : null };
      };
      expect((await call("GET", "/recipes")).json.data[0].documentKinds).toEqual([
        { id: "payout", label: { de: "Auszahlung", en: "Payout" } },
      ]);
      const created = await call("POST", "/webhooks", {
        name: "Standard",
        url: "https://ziel.example/upload",
      });
      expect(created.json.documentKinds).toEqual(["invoice"]);
      for (const documentKinds of [["GIFT"], [""], ["a".repeat(33)]]) {
        expect(
          await call("POST", "/webhooks", {
            name: "Falsch",
            url: "https://ziel.example/upload",
            documentKinds,
          }),
        ).toMatchObject({
          status: 400,
          json: { error: { messageCode: "target_kind_invalid" } },
        });
      }
      expect(
        (
          await call("PATCH", `/webhooks/${created.json.id}`, {
            documentKinds: ["payout", "payout"],
          })
        ).json.error.messageCode,
      ).toBe("target_kind_duplicate");
      const account = await call("POST", "/accounts", {
        recipeId: "beispiel",
        name: "Konto",
      });
      await app.service.releaseAccount(account.json.id, { send: false });
      await app.service.startRun(account.json.id);
      await app.service.idle();
      const list = await call("GET", "/invoices?documentKind=payout");
      expect(list.json.total).toBe(1);
      expect(list.json.data[0]).toMatchObject({
        invoiceId: "P1",
        documentKind: "payout",
        kind: "csv",
      });
      const file = await app.app.request(
        `http://localhost/api/v1/invoices/${list.json.data[0].id}/file?download=1`,
        { headers: { host: "localhost" } },
      );
      expect(file.status).toBe(200);
      expect(file.headers.get("content-type")).toContain("text/csv");
      expect(file.headers.get("content-disposition")).toContain("attachment");
    } finally {
      await app.close();
      await t.cleanup();
    }
  });
});

describe("MCP-Werkzeug invoices", () => {
  it("filtert nach Dokumentenart und nennt documentKind an jedem Dokument", async () => {
    const account = await service.createAccount({ recipeId: "beispiel", name: "Konto" });
    service.releaseAccount(account.id, { send: false });
    offer(
      { id: "R1", date: "2026-11-01", file: "pdf" },
      { id: "P1", date: "2026-11-02", documentKind: "payout", file: "csv" },
    );
    await fetchNow(account.id);
    const tool = MCP_TOOLS.find((t) => t.name === "invoices")!;
    const filtered = (await tool.run(
      { documentKind: "payout", limit: 50 },
      { service, base: "http://localhost" },
    )) as { count: number; invoices: { number: string; documentKind: string }[] };
    expect(filtered.count).toBe(1);
    expect(filtered.invoices.map((i) => [i.number, i.documentKind])).toEqual([["P1", "payout"]]);
    const all = (await tool.run({ limit: 50 }, { service, base: "http://localhost" })) as {
      invoices: { number: string; documentKind: string }[];
    };
    expect(all.invoices.map((i) => [i.number, i.documentKind]).sort()).toEqual([
      ["P1", "payout"],
      ["R1", "invoice"],
    ]);
  });
});
