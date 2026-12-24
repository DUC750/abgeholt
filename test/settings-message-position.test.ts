/**
 * Issue #113: Die Rückmeldung (Fehler oder „Gespeichert.“) der Einstellungsformulare mit Knopfleiste unten steht
 * direkt über den Knöpfen, nicht am Anfang des Formulars (dort sieht man sie nach „Speichern“ nicht, ohne zu
 * scrollen). Gilt für Postfach, Versand und Zeitplan. Echte Oberfläche, echter Server, Chromium von Playwright.
 * Alle Server erfunden (.test).
 */
import { type Browser, chromium, type Locator, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Rückmeldung der Einstellungsformulare (Oberfläche)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("einstellungen-meldung-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("einstellungen-meldung");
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

  async function open(hash: string): Promise<Page> {
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1000, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#settings/${hash}`);
    return page;
  }

  /** Die Meldung steht nach allen Feldern und unmittelbar über der Knopfleiste (Abstand: eine Zeile) */
  async function expectAboveButtons(form: Locator, message: Locator, firstButton: Locator) {
    await message.waitFor();
    const box = await message.boundingBox();
    const buttons = await firstButton.boundingBox();
    const lastField = await form.locator("input:visible").last().boundingBox();
    if (!(box && buttons && lastField)) throw new Error("Maße fehlen");
    expect(box.y + box.height).toBeLessThanOrEqual(buttons.y);
    expect(buttons.y - (box.y + box.height)).toBeLessThan(40);
    expect(box.y).toBeGreaterThanOrEqual(lastField.y + lastField.height - 1);
  }

  it("Postfach: ein Fehler beim Testen steht bei den Knöpfen; ohne die Regel stünde er über den Feldern", async () => {
    await app.service.saveMailSettings({
      host: "imap.beispiel-a.test",
      port: 993,
      user: "ich@beispiel.test",
      password: "Pw-postfach-7q2m",
    });
    const page = await open("fetching");
    const form = page.locator("form").filter({ has: page.getByLabel("IMAP-Server") });
    await form.getByRole("button", { name: "Verbindung testen" }).click();
    await expectAboveButtons(
      form,
      form.getByRole("alert"),
      form.getByRole("button", { name: "Speichern" }),
    );
  });

  it("Postfach: „Gespeichert.“ steht bei den Knöpfen; ohne die Regel stünde es über den Feldern", async () => {
    await app.service.saveMailSettings({
      host: "imap.beispiel-a.test",
      port: 993,
      user: "ich@beispiel.test",
      password: "Pw-postfach-7q2m",
    });
    const page = await open("fetching");
    const form = page.locator("form").filter({ has: page.getByLabel("IMAP-Server") });
    await form.getByRole("button", { name: "Speichern" }).click();
    await expectAboveButtons(
      form,
      form.getByRole("status").getByText("Gespeichert."),
      form.getByRole("button", { name: "Speichern" }),
    );
  });

  it("Versand: ein Fehler bei der Testmail steht bei den Knöpfen; ohne die Regel stünde er über den Feldern", async () => {
    await app.service.saveSmtpSettings({
      source: "own",
      host: "smtp.beispiel-a.test",
      port: 587,
      user: "ich@beispiel.test",
      password: "Pw-versand-4k8x",
    });
    const page = await open("forwarding");
    const form = page.locator("form").filter({ has: page.getByLabel("SMTP-Server") });
    await form.getByRole("button", { name: "Testmail senden" }).click();
    await expectAboveButtons(
      form,
      form.getByRole("alert"),
      form.getByRole("button", { name: "Speichern" }),
    );
  });

  it("Versand: „Gespeichert.“ steht bei den Knöpfen; ohne die Regel stünde es über den Feldern", async () => {
    await app.service.saveSmtpSettings({
      source: "own",
      host: "smtp.beispiel-a.test",
      port: 587,
      user: "ich@beispiel.test",
      password: "Pw-versand-4k8x",
    });
    const page = await open("forwarding");
    const form = page.locator("form").filter({ has: page.getByLabel("SMTP-Server") });
    await form.getByRole("button", { name: "Speichern" }).click();
    await expectAboveButtons(
      form,
      form.getByRole("status").getByText("Gespeichert."),
      form.getByRole("button", { name: "Speichern" }),
    );
  });

  it("Zeitplan: „Gespeichert.“ steht bei dem Knopf; ohne die Regel stünde es über den Feldern", async () => {
    const page = await open("fetching");
    const form = page
      .locator("form")
      .filter({ has: page.getByLabel("Täglich alle Konten abrufen") });
    await form.getByRole("button", { name: "Speichern" }).click();
    await expectAboveButtons(
      form,
      form.getByRole("status").filter({ hasText: /\S/ }),
      form.getByRole("button", { name: "Speichern" }),
    );
  });
  it("Zeitplan: ein Fehler beim Speichern steht bei dem Knopf (#138)", async () => {
    const page = await open("fetching");
    const form = page
      .locator("form")
      .filter({ has: page.getByLabel("Täglich alle Konten abrufen") });
    await page.route("**/api/v1/settings/schedule", (route) =>
      route.request().method() === "PUT"
        ? route.fulfill({ status: 500, json: { error: { message: "Zeitplan kaputt" } } })
        : route.fallback(),
    );
    await form.getByRole("button", { name: "Speichern" }).click();
    await expectAboveButtons(
      form,
      form.getByRole("alert").filter({ hasText: "Zeitplan kaputt" }),
      form.getByRole("button", { name: "Speichern" }),
    );
  });
});
