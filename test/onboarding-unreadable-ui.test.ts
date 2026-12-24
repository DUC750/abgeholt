/**
 * Angebot zum täglichen Abruf (#204) und nicht lesbare Geheimnisse (secret.key passt nicht): Echte Oberfläche, echter
 * Server, Chromium von Playwright.
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Angebot zum täglichen Abruf bei nicht lesbaren Geheimnissen (Oberfläche)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("angebot-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("angebot");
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

  /** Ein Konto mit erfolgreichem Abruf; danach der Eingriff in die Datenbank */
  async function seed(damage: (db: Database, id: string) => void, recipeId = "cloudflare") {
    const account = await app.service.createAccount({ recipeId, name: "A" });
    const db = new Database(join(dataDir, "abgeholt.db"));
    db.run(
      "INSERT INTO runs (id, account_id, recipe_id, recipe_version, status, since, started_at, finished_at) VALUES ('lauf', ?, ?, '1.0.0', 'ok', '2025-12-01', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:01.000Z')",
      [account.id, recipeId],
    );
    damage(db, account.id);
    db.close();
  }

  async function offers() {
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await page.getByRole("button", { name: "Alle abrufen" }).waitFor();
    await page.waitForLoadState("networkidle");
    return page.getByRole("button", { name: "Täglich um 07:00 abrufen" }).count();
  }

  // Ein Chiffrat, das zu keinem Schlüssel passt
  const GARBAGE = Buffer.alloc(64, 7).toString("base64");

  it("kein Angebot, solange die Zugangsdaten des Kontos nicht lesbar sind", async () => {
    await seed((db, id) =>
      db.run("UPDATE accounts SET secrets_ciphertext = ? WHERE id = ?", [GARBAGE, id]),
    );
    expect((await app.service.listAccounts())[0]?.secretsUnreadable).toBe(true);
    expect(await offers()).toBe(0);
  });

  it("kein Angebot, solange die Sitzung nicht lesbar ist und eine neue Anmeldung fehlt", async () => {
    await seed(
      (db, id) => db.run("UPDATE accounts SET session_ciphertext = ? WHERE id = ?", [GARBAGE, id]),
      "github",
    );
    expect((await app.service.listAccounts())[0]?.sessionUnreadable).toBe(true);
    expect(await offers()).toBe(0);
  });

  it("kein Angebot, das einen nicht lesbaren Zeitplan ungefragt überschreibt", async () => {
    await app.service.saveSchedule({ enabled: true, time: "05:30" });
    await seed((db) =>
      db.run("UPDATE settings SET value_ciphertext = ? WHERE key = 'schedule'", [GARBAGE]),
    );
    expect((await app.service.getSchedule()).unreadable).toBe(true);
    expect(await offers()).toBe(0);
  });
});
