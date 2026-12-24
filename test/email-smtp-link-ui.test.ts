/**
 * #131: Ohne Zugang zum Senden führt „Versand einrichten“ aus dem Dialog eines E-Mail-Ziels in die Einstellungen. Die
 * Eingaben im offenen Dialog bleiben dabei stehen, und kommt man zurück, ist der Hinweis weg. Echte Oberfläche, echter
 * Server, Chromium von Playwright. Dazu der Standard-Absender im Formular der Einstellungen. Alle Werte erfunden.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("„Versand einrichten“ im Dialog eines E-Mail-Ziels (Oberfläche)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("email-smtp-link-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("email-smtp-link");
    cleanup = t.cleanup;
    app = await createApp({ dataDir: t.dir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  it("öffnet die Einstellungen daneben; die Eingaben bleiben, der Hinweis verschwindet danach", async () => {
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#forwarding`);
    await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^E-Mail/ })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Kanzlei");
    await dialog.getByLabel("Empfänger").fill("belege@kanzlei.example");

    const opened = context.waitForEvent("page");
    await dialog.getByRole("link", { name: "Versand einrichten" }).click();
    const settings = await opened;
    await settings.getByLabel("SMTP-Server").waitFor();

    await app.service.saveSmtpSettings({
      source: "own",
      host: "smtp.beispiel.test",
      port: 587,
      user: "ich@beispiel.test",
      password: "Pw-versand-4k8x",
    });
    await settings.close();
    await page.bringToFront();
    // Headless meldet der Wechsel zwischen Tabs keinen Fokus
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await uiPoll(() => dialog.getByRole("link", { name: "Versand einrichten" }).count()).toBe(0);
    expect(await dialog.getByLabel("Name").inputValue()).toBe("Kanzlei");
    expect(await dialog.getByLabel("Empfänger").inputValue()).toBe("belege@kanzlei.example");
  });

  it("der Standard-Absender aus dem Formular wird gespeichert und steht nach dem Neuladen im Feld", async () => {
    await app.service.saveSmtpSettings({
      source: "own",
      host: "smtp.beispiel.test",
      port: 587,
      user: "ich@beispiel.test",
      password: "Pw-versand-4k8x",
    });
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#settings/forwarding`);
    const field = page.getByLabel("Standard-Absender (optional)");
    await field.fill("belege@beispiel.test");
    await page.getByRole("button", { name: "Speichern" }).click();
    await uiPoll(async () => (await app.service.getSmtpSettings())?.from).toBe(
      "belege@beispiel.test",
    );
    await page.reload();
    await uiPoll(() => field.inputValue()).toBe("belege@beispiel.test");
  });
});
