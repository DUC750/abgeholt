/**
 * secret.key fehlt: Die Kontenliste erscheint und führt zum Neu-Hinterlegen; die Einstellungen sagen, was nicht lesbar
 * ist. Echte Oberfläche (im Test gebaut), echter Server, Chromium von Playwright.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Unlesbare Geheimnisse (Oberfläche)", () => {
  it("Konten und Ziele sagen es, „Neu hinterlegen“ öffnet das Formular", async () => {
    const t = await testDir("unreadable-secrets-ui");
    const uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
    const start = () =>
      createApp({ dataDir: t.dir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    const first = await start();
    await first.service.createAccount({
      recipeId: "cloudflare",
      name: "CF",
      secrets: { token: "geheim" },
    });
    await first.service.createWebhook({
      name: "Haben",
      url: "https://example.com/upload",
      headers: { Authorization: "geheim" },
    });
    await first.service.saveMailSettings({
      host: "imap.example.com",
      port: 993,
      user: "ich@example.com",
      password: "geheim",
    });
    await first.service.saveSchedule({ enabled: true, time: "06:00" });
    await first.close();
    await rm(join(t.dir, "secret.key"));
    const app = await start();
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    const browser = await chromium.launch();
    try {
      const page = await (await uiContext(browser, { locale: "de-DE" })).newPage();
      await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
      await uiPoll(() => page.locator("body").textContent()).toContain(
        "Gespeicherte Zugangsdaten sind nicht lesbar",
      );
      await page.getByRole("button", { name: /Neu hinterlegen.*CF/ }).click();
      await page.getByRole("dialog").getByText("nicht lesbar").waitFor();
      // Die Liste der Ziele nennt das betroffene Ziel, nicht erst der Dialog
      await page.goto(`http://127.0.0.1:${server.port}/#forwarding`);
      await page.reload();
      await page
        .getByRole("listitem")
        .filter({ hasText: "Haben" })
        .getByText("Die gespeicherten Header sind nicht lesbar")
        .waitFor();
      await page.goto(`http://127.0.0.1:${server.port}/#settings/fetching`);
      await page.reload();
      await uiPoll(() => page.getByRole("alert").allTextContents()).toContainEqual(
        expect.stringContaining("Die gespeicherten Angaben sind nicht lesbar"),
      );
      // Nicht zugleich behaupten, es sei nie etwas hinterlegt worden
      await page.getByRole("button", { name: "Speichern" }).last().waitFor();
      await uiPoll(() => page.getByRole("alert").count()).toBe(2);
      expect(await page.getByText("Noch kein Postfach hinterlegt").count()).toBe(0);
    } finally {
      await browser.close();
      server.stop(true);
      await app.close();
      await t.cleanup();
    }
  });
});
