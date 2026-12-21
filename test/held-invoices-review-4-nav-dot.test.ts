/**
 * Nachprüfung 4 zu #84 (TDD-Review, Gegenprobe): Auftrag „Solange die Frage sichtbar ist, zeigt die Navigation den
 * Punkt bei ‚Konten‘“. Seit ab83821 lädt ein Haken in der Kontenliste auch die Übersicht neu (`refreshOverview()` in
 * createTargetSelection, Accounts.tsx). Kein Test wurde rot, wenn diese Zeile fehlte: Der Punkt kam dann erst mit der
 * nächsten Abfrage alle 10 Sekunden. Die Uhr der Seite steht still, damit diese Abfrage den Test nicht rettet.
 * Echte Oberfläche (im Test gebaut), echter Server, Chromium von Playwright. Ziele erfunden (.example).
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Nachprüfung 4 #84 (TDD): Punkt in der Navigation nach einem Haken", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-4-84-nav-dot-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-4-84-nav-dot");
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

  /** Neues Konto mit einem erfolgreichen ersten Abruf (kein Fehler, der den Punkt schon setzt), der `count` Rechnungen gespeichert hat */
  async function heldAccount(name: string, count: number) {
    const id = (await app.service.createAccount({ recipeId: "cloudflare", name })).id;
    await Bun.write(join(dataDir, "x.pdf"), "%PDF-1.4\n%%EOF\n");
    const db = new Database(join(dataDir, "abgeholt.db"));
    try {
      db.run(
        "INSERT INTO runs (id, account_id, recipe_id, recipe_version, status, since) VALUES (?, ?, 'cloudflare', '1.0.0', 'ok', '2026-01-01')",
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

  /** Seite mit angehaltener Uhr: setInterval (Übersicht alle 10 s, Konten jede Sekunde) läuft nicht von selbst */
  async function openFrozen(): Promise<Page> {
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    await page.clock.install();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await page.clock.pauseAt(Date.now() + 5_000);
    return page;
  }

  const navAccounts = (page: Page) =>
    page
      .getByRole("navigation")
      .getByRole("button", { name: /^Konten/ })
      .first();

  it("hakt man das Konto in der Kontenliste an einem Ziel an, zeigt die Navigation den Punkt bei „Konten“ sofort", async () => {
    await heldAccount("Telekom", 1);
    await app.service.createAccount({ recipeId: "cloudflare", name: "GitHub" });
    await app.service.createWebhook({
      name: "Steuerberatung",
      url: "https://stb.example/upload",
      accounts: [],
    });
    const page = await openFrozen();
    await page.getByRole("button", { name: /Ziele von Telekom ändern/ }).click();
    const tick = page.getByRole("checkbox", { name: "Steuerberatung" });
    await uiPoll(() => tick.count()).toBe(1);
    expect(await navAccounts(page).textContent()).not.toContain("(braucht dich)");

    await tick.click();
    await uiPoll(() => page.getByRole("button", { name: "Senden", exact: true }).count()).toBe(1);
    await uiPoll(() => navAccounts(page).textContent()).toContain("(braucht dich)");
  });

  it("hakt man das Konto am einzigen Ziel ab, verschwindet der Punkt bei „Konten“ sofort", async () => {
    const id = await heldAccount("Telekom", 1);
    await app.service.createAccount({ recipeId: "cloudflare", name: "GitHub" });
    await app.service.createWebhook({
      name: "Steuerberatung",
      url: "https://stb.example/upload",
      accounts: [id],
    });
    const page = await openFrozen();
    await uiPoll(() => navAccounts(page).textContent()).toContain("(braucht dich)");
    await page.getByRole("button", { name: /Ziele von Telekom ändern/ }).click();
    const tick = page.getByRole("checkbox", { name: "Steuerberatung" });

    await tick.click();
    await uiPoll(() => page.getByRole("button", { name: "Senden", exact: true }).count()).toBe(0);
    await uiPoll(() => navAccounts(page).textContent()).not.toContain("(braucht dich)");
  });
});
