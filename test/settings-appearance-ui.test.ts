/**
 * #204: Farben und Sprache stehen in den Einstellungen, am Computer wie am Handy, nicht in der Seitenleiste. Echte
 * Oberfläche (im Test gebaut), echter Server, Chromium.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Farben und Sprache (Oberfläche)", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("settings-appearance");
    cleanup = t.cleanup;
    await buildUi(`${t.dir}/dist`);
    app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      uiDir: `${t.dir}/dist`,
      deliveryIntervalMs: 0,
    });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  async function open(hash: string, width: number) {
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#${hash}`);
    return page;
  }

  it("die Seitenleiste hat nur die Bereiche und die Version", async () => {
    const page = await open("accounts", 1400);
    const sidebar = page.getByRole("navigation", { name: "Bereiche" });
    await sidebar.getByRole("button", { name: "Einstellungen" }).waitFor();
    expect(await sidebar.getByRole("combobox").count()).toBe(0);
    expect(await sidebar.getByRole("button", { name: "Dunkel" }).count()).toBe(0);
  });

  it.each([
    ["Computer", 1400],
    ["Handy", 390],
  ])("%s: in den Einstellungen wählbar, unter jedem Tab einmal", async (_, width) => {
    const page = await open("settings", width);
    const dark = page.getByRole("button", { name: "Dunkel" });
    await dark.click();
    await uiPoll(() => page.locator("html").getAttribute("data-theme")).toBe("dark");
    await page.getByRole("tab", { name: "Über" }).click();
    await page.getByText("Darstellung und Sprache").waitFor();
    expect(await dark.count()).toBe(1);
    await page.getByRole("combobox", { name: "Sprache" }).selectOption("en");
    await page.getByRole("heading", { name: "Appearance and language" }).waitFor();
  });
});
