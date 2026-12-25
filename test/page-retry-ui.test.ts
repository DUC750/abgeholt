/**
 * Nach „Erneut versuchen“: Die Filter der Rechnungen zeigen weiter, wonach gefiltert wird. Echte Oberfläche (im Test
 * gebaut), echter Server, Chromium.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { insertInvoices } from "./invoice-rows.ts";
import { buildUi } from "./ui-build.ts";

describe("Nach „Erneut versuchen“", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;
  let page: Page;
  let dataDir: string;

  beforeAll(async () => {
    const t = await testDir("page-retry-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("page-retry");
    cleanup = t.cleanup;
    dataDir = t.dir;
    app = await createApp({ dataDir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    context.setDefaultTimeout(20_000);
    page = await context.newPage();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  const open = (hash: string) => page.goto(`http://127.0.0.1:${server.port}/#${hash}`);
  const retry = () => page.getByRole("button", { name: "Erneut versuchen" });

  it("zeigen die Filter der Rechnungen, wonach weiter gefiltert wird", async () => {
    const account = await app.service.createAccount({ recipeId: "cloudflare", name: "Wolke" });
    insertInvoices(dataDir, [{ id: "eins", date: "2024-03-15" }]);
    await open("invoices");
    const period = page.getByLabel("Zeitraum");
    const kind = page.getByLabel("Art", { exact: true });
    const accountSelect = page.getByLabel("Konto", { exact: true });
    await period.selectOption("2024");
    await kind.selectOption("invoice");
    await page.route(/\/api\/v1\/invoices\?/, (route) => route.abort("connectionrefused"));
    await accountSelect.selectOption(account.id);
    await retry().waitFor();
    await page.unroute(/\/api\/v1\/invoices\?/);
    await retry().click();
    await uiPoll(() => retry().count()).toBe(0);
    await uiPoll(() => period.inputValue()).toBe("2024");
    expect(await kind.inputValue()).toBe("invoice");
    expect(await accountSelect.inputValue()).toBe(account.id);
  });
});
