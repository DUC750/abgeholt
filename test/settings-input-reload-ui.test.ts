/**
 * #204: Was die Person nach „Speichern“ tippt, während der Zeitplan neu lädt, bleibt stehen. Echte Oberfläche (im
 * Test gebaut), echter Server, Chromium.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Einstellungen: Eingaben beim Nachladen (Oberfläche)", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("settings-input-reload");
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

  it("Zeitplan: eine neue Uhrzeit übersteht das Nachladen nach dem Speichern", async () => {
    await app.service.saveSchedule({ enabled: true, time: "06:15" });
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#settings/fetching`);
    const time = page.getByLabel("Uhrzeit");
    await time.fill("07:00");

    // Das Nachladen hängt, bis die Person weitergetippt hat
    const gate = Promise.withResolvers<void>();
    await page.route("**/api/v1/settings/schedule", async (route) => {
      if (route.request().method() === "GET") await gate.promise;
      await route.continue();
    });
    const reload = page.waitForRequest(
      (r) => r.url().endsWith("/settings/schedule") && r.method() === "GET",
    );
    await page.getByRole("button", { name: "Speichern" }).first().click();
    await reload;
    await time.fill("09:30");
    const answered = page.waitForResponse((r) => r.url().endsWith("/settings/schedule"));
    gate.resolve();
    await (await answered).finished();
    // Zwei Bilder: bis dahin steht der neue Stand in der Oberfläche
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    expect(await time.inputValue()).toBe("09:30");
  });
});
