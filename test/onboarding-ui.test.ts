/**
 * Einstieg (#204): die leere Seite „Konten“ führt in drei Schritten, „Konto anlegen“ hat eine Portal-Suche ohne
 * Vorauswahl, und nach dem ersten erfolgreichen Abruf des ersten Kontos wird der tägliche Abruf angeboten. Echte
 * Oberfläche (im Test gebaut), echter Server, Chromium von Playwright.
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Einstieg auf der Seite „Konten“ (Oberfläche)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("einstieg-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("einstieg");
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

  async function open(): Promise<Page> {
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    return page;
  }

  /** Ein Konto, wahlweise mit einem Abruf in diesem Stand */
  async function seed(name: string, status?: "ok" | "failed") {
    const account = await app.service.createAccount({ recipeId: "cloudflare", name });
    if (!status) return;
    const db = new Database(join(dataDir, "abgeholt.db"));
    db.run(
      "INSERT INTO runs (id, account_id, recipe_id, recipe_version, status, since, started_at, finished_at) VALUES (?, ?, 'cloudflare', '1.0.0', ?, '2025-12-01', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:01.000Z')",
      [`lauf-${account.id}`, account.id, status],
    );
    db.close();
  }

  const offer = (page: Page) => page.getByRole("button", { name: "Täglich um 07:00 abrufen" });
  const fetchAll = (page: Page) => page.getByRole("button", { name: "Alle abrufen" });

  it("ohne Konto führen drei Schritte von Konto über Anmelden zum Ziel, und „Alle abrufen“ fehlt", async () => {
    const page = await open();
    const steps = page.getByRole("list", { name: "In drei Schritten" }).getByRole("listitem");
    await uiPoll(() => steps.count()).toBe(3);
    expect(await steps.locator("h3").allTextContents()).toEqual([
      "Konto anlegen",
      "Anmelden",
      "Ziel einrichten",
    ]);
    expect(await fetchAll(page).count()).toBe(0);
    await page.getByRole("button", { name: "Zur Weitergabe" }).click();
    await page.getByRole("heading", { level: 1, name: "Weitergabe" }).waitFor();
  });

  it("mit Konto steht „Alle abrufen“ da und die Schritte sind weg", async () => {
    await seed("A");
    const page = await open();
    await fetchAll(page).waitFor();
    expect(await page.getByRole("list", { name: "In drei Schritten" }).count()).toBe(0);
  });

  it("„Konto anlegen“ wählt nichts vor; die Suche filtert die Portale, erst die Wahl füllt den Namen", async () => {
    const page = await open();
    await page.getByRole("button", { name: "Konto anlegen" }).click();
    const dialog = page.getByRole("dialog", { name: "Konto anlegen" });
    const list = dialog.getByLabel("Rezept", { exact: true });
    const name = dialog.getByLabel("Name", { exact: true });
    const search = dialog.getByRole("searchbox", { name: "Portal suchen" });
    await list.waitFor();
    expect(await list.inputValue()).toBe("");
    expect(await name.inputValue()).toBe("");

    // Ohne Wahl legt „Speichern“ nichts an
    await name.fill("Mein Konto");
    await dialog.getByRole("button", { name: "Speichern" }).click();
    expect(await dialog.count()).toBe(1);
    expect(await app.service.listAccounts()).toEqual([]);
    await name.fill("");

    await search.fill("cloudfl");
    await uiPoll(() => list.locator("option").allTextContents()).toEqual(["Cloudflare (API)"]);
    // Enter in der Suche schickt das Formular nicht ab
    await search.press("Enter");
    expect(await dialog.count()).toBe(1);
    await list.selectOption("cloudflare");
    await uiPoll(() => name.inputValue()).toBe("Cloudflare");

    // Was die Suche ausblendet, bleibt nicht unsichtbar gewählt
    await search.fill("github");
    await uiPoll(() => list.inputValue()).toBe("");
    await uiPoll(() => name.inputValue()).toBe("");

    await search.fill("gibtesnicht");
    await dialog.getByText("Kein Portal passt zu „gibtesnicht“").waitFor();
  });

  it("ein selbst getippter Name bleibt, auch wenn die Suche die Wahl ausblendet", async () => {
    const page = await open();
    await page.getByRole("button", { name: "Konto anlegen" }).click();
    const dialog = page.getByRole("dialog", { name: "Konto anlegen" });
    const list = dialog.getByLabel("Rezept", { exact: true });
    const name = dialog.getByLabel("Name", { exact: true });
    await list.selectOption("cloudflare");
    await name.fill("Firma");
    await dialog.getByRole("searchbox", { name: "Portal suchen" }).fill("github");
    await uiPoll(() => list.inputValue()).toBe("");
    expect(await name.inputValue()).toBe("Firma");
    await list.selectOption("github");
    expect(await name.inputValue()).toBe("Firma");
  });

  it("wer den täglichen Abruf schon hatte und ausgeschaltet hat, bekommt ihn nicht angeboten", async () => {
    await seed("A", "ok");
    await app.service.saveSchedule({ enabled: true, time: "07:00" });
    await app.service.runScheduleIfDue();
    await app.service.saveSchedule({ enabled: false, time: "07:00" });
    // Der Abruf von eben darf den Stand „erfolgreich“ nicht ersetzen
    const db = new Database(join(dataDir, "abgeholt.db"));
    db.run("DELETE FROM runs WHERE id NOT LIKE 'lauf-%'");
    db.close();
    const page = await open();
    await fetchAll(page).waitFor();
    await page.waitForLoadState("networkidle");
    expect(await offer(page).count()).toBe(0);
  });

  it("am Handy ist jedes Portal der Liste 44 px hoch", async () => {
    const page = await open();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole("button", { name: "Konto anlegen" }).click();
    const option = page.getByRole("dialog").getByRole("option", { name: "Cloudflare (API)" });
    await option.waitFor();
    const height = await option.evaluate((o) => o.getBoundingClientRect().height);
    expect(height).toBeGreaterThanOrEqual(44);
  });

  it("das gewählte Portal bleibt sichtbar hervorgehoben, wenn die Liste den Fokus verliert", async () => {
    const page = await open();
    await page.getByRole("button", { name: "Konto anlegen" }).click();
    const dialog = page.getByRole("dialog", { name: "Konto anlegen" });
    await dialog.getByLabel("Rezept", { exact: true }).selectOption("cloudflare");
    await dialog.getByLabel("Name", { exact: true }).click();
    const background = (name: string) =>
      dialog.getByRole("option", { name }).evaluate((o) => getComputedStyle(o).backgroundColor);
    expect(await background("Cloudflare (API)")).not.toBe(await background("GitHub (Browser)"));
  });

  it("nach dem ersten erfolgreichen Abruf wird der tägliche Abruf angeboten, aber erst der Klick schaltet ihn ein", async () => {
    await seed("A", "ok");
    const page = await open();
    await offer(page).waitFor();
    expect((await app.service.getSchedule()).enabled).toBe(false);
    await offer(page).click();
    await page.getByRole("status").getByText("täglich um 07:00").waitFor();
    expect((await app.service.getSchedule()).enabled).toBe(true);
    expect(await offer(page).count()).toBe(0);
    await uiPoll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("LI");
  });

  it("„Nicht jetzt“ schaltet nichts ein und gilt auch nach dem Neuladen", async () => {
    await seed("A", "ok");
    const page = await open();
    await page.getByRole("button", { name: "Nicht jetzt" }).click();
    await uiPoll(() => offer(page).count()).toBe(0);
    await page.reload();
    await fetchAll(page).waitFor();
    await page.waitForLoadState("networkidle");
    expect(await offer(page).count()).toBe(0);
    expect((await app.service.getSchedule()).enabled).toBe(false);
  });

  it.each([
    ["ohne erfolgreichen Abruf", [["A", "failed"]] as const],
    ["vor dem ersten Abruf", [["A", undefined]] as const],
    [
      "ab dem zweiten Konto",
      [
        ["A", "ok"],
        ["B", "ok"],
      ] as const,
    ],
  ])("kein Angebot %s", async (_, list) => {
    for (const [name, status] of list) await seed(name, status);
    const page = await open();
    await fetchAll(page).waitFor();
    await page.waitForLoadState("networkidle");
    expect(await offer(page).count()).toBe(0);
  });
});
