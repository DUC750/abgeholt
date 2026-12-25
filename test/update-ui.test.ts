/**
 * #204 Punkt 1: Der Hinweis auf eine neue Version in der Oberfläche und der Schalter dafür. Echte Oberfläche, die der
 * Test selbst baut, echter Server, Chromium von Playwright; GitHub ist nachgestellt.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Hinweis auf eine neue Version (Oberfläche)", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("update-ui");
    cleanup = t.cleanup;
    await buildUi(`${t.dir}/dist`);
    app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      uiDir: `${t.dir}/dist`,
      version: "0.3.5",
      deliveryIntervalMs: 0,
      fetch: (async () => Response.json({ tag_name: "v0.4.0" })) as unknown as typeof fetch,
    });
    await app.service.checkForUpdateIfDue();
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  it("verlinkt das Release und verschwindet, wenn man die Prüfung abschaltet", async () => {
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#settings/about`);
    const links = page.getByRole("link", { name: "Neue Version 0.4.0" });
    // In der Seitenleiste und unter „Über Abgeholt“
    await uiPoll(() => links.count()).toBe(2);
    expect(await links.first().getAttribute("href")).toBe(
      "https://github.com/Speicherstadt/abgeholt/releases/tag/v0.4.0",
    );

    await page.getByLabel("Auf neue Versionen hinweisen").uncheck();
    await uiPoll(() => links.count()).toBe(0);
    await page.reload();
    await uiPoll(() => page.getByLabel("Auf neue Versionen hinweisen").isChecked()).toBe(false);
  });
});
