/**
 * Nachprüfung 4 zu #84 (TDD-Review): „Senden“, wenn beim Klick kein eingeschaltetes Ziel das Konto mehr bekommt
 * (anderswo abgewählt, die Seite zeigt die Frage noch). Der Server gibt das Konto trotzdem endgültig frei
 * (held-invoices.ts, releaseAccount: `released: true` vor der Suche nach Zielen) und antwortet `{ queued: 0,
 * targets: [] }`; die Oberfläche meldet „an 0 Ziele gesendet“. Auftrag: „Ohne eingeschaltetes Ziel für das Konto ist
 * die Frage nicht zu sehen. Die Rechnungen bleiben dann liegen, und die Frage erscheint, sobald ein solches Ziel
 * dazukommt.“ Hier kommt sie nie wieder, und die Rechnungen erreichen das neue Ziel nicht.
 * Echte Oberfläche (im Test gebaut), echter Server, Chromium von Playwright. Ziele erfunden (.example).
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const POLL = { timeout: 10_000 };

describe("Nachprüfung 4 #84 (TDD): „Senden“, wenn beim Klick kein Ziel mehr gilt", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-4-84-senden-ohne-ziel-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-4-84-senden-ohne-ziel");
    cleanup = t.cleanup;
    dataDir = t.dir;
    app = await createApp({ dataDir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  /** Neues Konto mit einem gescheiterten ersten Abruf, der `count` Rechnungen gespeichert hat */
  async function heldAccount(name: string, count: number) {
    const id = (await app.service.createAccount({ recipeId: "cloudflare", name })).id;
    await Bun.write(join(dataDir, "x.pdf"), "%PDF-1.4\n%%EOF\n");
    const db = new Database(join(dataDir, "abgeholt.db"));
    try {
      db.run(
        "INSERT INTO runs (id, account_id, recipe_id, recipe_version, status, since) VALUES (?, ?, 'cloudflare', '1.0.0', 'failed', '2026-01-01')",
        [`run-${id}`, id],
      );
      for (let n = 0; n < count; n++)
        db.run(
          "INSERT INTO invoices (id, recipe_id, account_id, run_id, invoice_id, date, kind, path, sha256, size) VALUES (?, 'cloudflare', ?, ?, ?, '2026-11-01', 'pdf', 'x.pdf', 'h', 1)",
          [`i-${id}-${n}`, id, `run-${id}`, `${name}-${n}`],
        );
    } finally {
      db.close();
    }
    return id;
  }

  async function open(locale = "de-DE"): Promise<Page> {
    const context = await browser.newContext({ locale, viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    return page;
  }

  it("„Senden“ ohne Ziel beim Klick gibt das Konto nicht frei: Kommt danach ein Ziel dazu, erscheint die Frage wieder, statt dass die Rechnungen nie rausgehen", async () => {
    const id = await heldAccount("Telekom", 2);
    const hook = await app.service.createWebhook({
      name: "Steuerberatung",
      url: "https://stb.example/upload",
    });
    const page = await open();
    const send = page.getByRole("button", { name: "Senden", exact: true });
    await expect.poll(() => send.count(), POLL).toBe(1);
    // Anderswo (zweiter Tab, API) wird das Ziel ausgeschaltet; die Seite zeigt die Frage noch
    await app.service.updateWebhook(hook.id, { enabled: false });
    await send.click();
    await expect.poll(() => send.count(), POLL).toBe(0);
    expect(await app.service.listDeliveries({})).toHaveLength(0);

    // Ein Ziel kommt dazu, das das Konto bekommt
    await app.service.createWebhook({ name: "Buchhaltung", url: "https://bh.example/upload" });
    const question = (await app.service.getAccount(id)).heldInvoices;
    const deliveries = (await app.service.listDeliveries({})).length;
    // Entweder steht die Frage wieder da, oder die beiden Rechnungen sind an das neue Ziel unterwegs
    expect({ count: question?.count ?? 0, deliveries }).not.toEqual({ count: 0, deliveries: 0 });
  });

  it("„Senden“ ohne Ziel beim Klick meldet nicht „an 0 Ziele gesendet“, denn gesendet wurde nichts", async () => {
    await heldAccount("Telekom", 1);
    const hook = await app.service.createWebhook({
      name: "Steuerberatung",
      url: "https://stb.example/upload",
    });
    const page = await open();
    const send = page.getByRole("button", { name: "Senden", exact: true });
    await expect.poll(() => send.count(), POLL).toBe(1);
    await app.service.updateWebhook(hook.id, { enabled: false });
    await send.click();
    // Nach der Antwort ist die Live-Region gefüllt oder die Fehlermeldung steht
    await expect
      .poll(
        async () =>
          `${await page.locator("p[role=status].text-success").textContent()}|${(await page.getByRole("alert").count()) > 0}`,
        POLL,
      )
      .not.toBe("|false");
    expect(await page.locator("p[role=status].text-success").textContent()).not.toContain(
      "gesendet",
    );
  });
});
