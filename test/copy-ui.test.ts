/**
 * „Kopieren“ ohne sicheren Kontext (Zugriff per http über das Netz): Dort gibt es keine Zwischenablage, und das muss
 * dastehen. Echte Oberfläche (im Test gebaut), echter Server, Chromium.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const FAILED = "Kopieren geht hier nicht. Markiere den Text und kopiere ihn von Hand.";

describe("Kopieren ohne Zwischenablage", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("copy-ui");
    cleanup = t.cleanup;
    const uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
    app = await createApp({ dataDir: t.dir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  async function open(hash: string): Promise<Page> {
    const context = await uiContext(browser, { locale: "de-DE" });
    context.setDefaultTimeout(20_000);
    const page = await context.newPage();
    // Wie ohne sicheren Kontext: navigator.clipboard fehlt ganz
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: undefined });
    });
    await page.goto(`http://127.0.0.1:${server.port}/#${hash}`);
    return page;
  }

  const alert = (page: Page) => page.getByRole("dialog").getByRole("alert").allInnerTexts();

  it("sagt es beim neuen Token", async () => {
    const page = await open("settings/ai");
    await page.getByRole("button", { name: "Token anlegen" }).click();
    await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Claude");
    await page.getByRole("button", { name: "Erstellen" }).click();
    await page.getByRole("button", { name: "Kopieren" }).first().click();
    await uiPoll(() => alert(page)).toEqual([FAILED]);
    expect(await page.getByRole("button", { name: "Kopiert" }).count()).toBe(0);
  });

  it("sagt es beim Auftrag für den Agenten", async () => {
    const page = await open("recipes");
    await page.getByRole("button", { name: /Dein Portal fehlt|fehlt/ }).click();
    await page.getByRole("button", { name: "Kopieren" }).click();
    await uiPoll(() => alert(page)).toEqual([FAILED]);
  });
});
