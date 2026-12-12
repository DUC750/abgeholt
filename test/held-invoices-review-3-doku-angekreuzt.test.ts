/**
 * Doku-Prüfung Runde 3 zu #84: docs/weitergabe.md sagt, die Frage erscheine, „as soon as such a destination is added,
 * enabled or ticked for the account“, und „Under **Accounts**, the account then shows“ die Frage. Wird das Konto in
 * der Kontenliste an einem Ziel angehakt, lädt die Seite aber nur die Ziele neu (Accounts.tsx, createTargetSelection
 * mit `refresh(targets)`), nicht die Konten: Die Frage bleibt bis zum Neuladen der Seite unsichtbar.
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

describe("Doku-Prüfung 3 #84: Frage nach dem Anhaken des Kontos an einem Ziel", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("doku-3-84-angekreuzt-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("doku-3-84-angekreuzt");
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

  /** Neues Konto mit einem gescheiterten ersten Abruf, der eine Rechnung gespeichert hat */
  async function heldAccount(name: string) {
    const id = (await app.service.createAccount({ recipeId: "cloudflare", name })).id;
    await Bun.write(join(dataDir, "x.pdf"), "%PDF-1.4\n%%EOF\n");
    const db = new Database(join(dataDir, "abgeholt.db"));
    try {
      db.run(
        "INSERT INTO runs (id, account_id, recipe_id, recipe_version, status, since) VALUES (?, ?, 'cloudflare', '1.0.0', 'failed', '2026-01-01')",
        [`run-${id}`, id],
      );
      db.run(
        "INSERT INTO invoices (id, recipe_id, account_id, run_id, invoice_id, date, kind, path, sha256, size) VALUES (?, 'cloudflare', ?, ?, ?, '2026-11-01', 'pdf', 'x.pdf', 'h', 1)",
        [`i-${id}`, id, `run-${id}`, `${name}-0`],
      );
    } finally {
      db.close();
    }
    return id;
  }

  async function open(): Promise<Page> {
    const context = await browser.newContext({
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    return page;
  }

  it("hakt man das Konto in der Kontenliste an einem eingeschalteten Ziel an, erscheint die Frage, ohne die Seite neu zu laden", async () => {
    const id = await heldAccount("Telekom");
    // Ein zweites Konto, damit das Anhaken die Auswahl nicht zu „alle“ macht; beides zeigt den Fehler
    await app.service.createAccount({ recipeId: "cloudflare", name: "GitHub" });
    await app.service.createWebhook({
      name: "Steuerberatung",
      url: "https://stb.example/upload",
      accounts: [],
    });
    const page = await open();
    const tick = page.getByRole("checkbox", { name: "„Telekom“ an „Steuerberatung“" });
    await expect.poll(() => tick.count(), POLL).toBe(1);
    const send = page.getByRole("button", { name: "Senden", exact: true });
    expect(await send.count()).toBe(0);

    await tick.click();
    // Der Server zeigt die Frage sofort
    await expect
      .poll(async () => (await app.service.getAccount(id)).heldInvoices?.count ?? 0, POLL)
      .toBe(1);
    await expect.poll(() => tick.isChecked(), POLL).toBe(true);
    // Die Seite auch
    await expect.poll(() => send.count(), POLL).toBe(1);
  });

  it("hakt man das Konto in der Kontenliste am einzigen Ziel ab, verschwindet die Frage, statt veraltet stehen zu bleiben", async () => {
    // Nachprüfung 3: Bleibt sie stehen, gibt „Senden“ das Konto frei, stellt an kein Ziel zu und meldet trotzdem
    // „an 1 Ziel gesendet“
    const id = await heldAccount("Telekom");
    await app.service.createAccount({ recipeId: "cloudflare", name: "GitHub" });
    await app.service.createWebhook({
      name: "Steuerberatung",
      url: "https://stb.example/upload",
      accounts: [id],
    });
    const page = await open();
    const send = page.getByRole("button", { name: "Senden", exact: true });
    await expect.poll(() => send.count(), POLL).toBe(1);
    const tick = page.getByRole("checkbox", { name: "„Telekom“ an „Steuerberatung“" });

    await tick.click();
    // Der Server hat keine Frage mehr
    await expect
      .poll(async () => (await app.service.getAccount(id)).heldInvoices ?? null, POLL)
      .toBe(null);
    await expect.poll(() => tick.isChecked(), POLL).toBe(false);
    // Die Seite auch nicht
    await expect.poll(() => send.count(), POLL).toBe(0);
  });
});
