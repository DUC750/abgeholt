/**
 * Oberfläche der Zugangsdaten-Quellen (#65): Im Kontodialog „Aus einer Quelle“ wählen, Vorlage und Verweis sehen;
 * die Domain aus den hosts des Rezepts ist nur ein Vorschlag, gespeichert wird der bestätigte Verweis.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Zugangsdaten-Quelle im Kontodialog", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("pruef-65-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("pruef-65-ui");
    cleanup = t.cleanup;
    app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      credentialSourcesDir: "credential-sources",
      uiDir,
      deliveryIntervalMs: 0,
    });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  it("wählt die Quelle, schlägt die Domain des Rezepts vor und speichert den bestätigten Verweis", async () => {
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await page.getByRole("button", { name: "Konto anlegen" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Konto anlegen" });
    await dialog.waitFor();

    await dialog.getByLabel("Rezept", { exact: true }).selectOption("github");
    await dialog.getByLabel("Zugangsdaten", { exact: true }).selectOption("source");
    const template = dialog.getByLabel("Vorlage", { exact: true });
    await uiPoll(() => template.locator("option").count()).toBeGreaterThan(0);
    await template.selectOption("bw");

    const ref = dialog.getByLabel("Verweis", { exact: true });
    await uiPoll(() => ref.inputValue()).toBe("github.com");
    await ref.fill("example.com");
    await dialog.getByLabel("Name", { exact: true }).fill("GitHub Quelle");
    await dialog.getByRole("button", { name: "Speichern" }).click();

    await uiPoll(async () => (await app.service.listAccounts()).length).toBe(1);
    const account = (await app.service.listAccounts())[0]!;
    expect(account).toMatchObject({
      name: "GitHub Quelle",
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
      secretNames: [],
    });
  });

  it("aktualisiert den Verweis-Vorschlag beim Rezeptwechsel", async () => {
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await page.getByRole("button", { name: "Konto anlegen" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Konto anlegen" });
    await dialog.waitFor();

    await dialog.getByLabel("Rezept", { exact: true }).selectOption("github");
    await dialog.getByLabel("Zugangsdaten", { exact: true }).selectOption("source");
    const ref = dialog.getByLabel("Verweis", { exact: true });
    await uiPoll(() => ref.inputValue()).toBe("github.com");
    await dialog.getByLabel("Rezept", { exact: true }).selectOption("setapp");
    await expect.poll(() => ref.inputValue(), { timeout: 5000 }).toBe("account.setapp.com");
  });
  it("prüft den Verweis schon im Formular und nennt den Fehler am Feld", async () => {
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await page.getByRole("button", { name: "Konto anlegen" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Konto anlegen" });
    await dialog.waitFor();

    await dialog.getByLabel("Rezept", { exact: true }).selectOption("github");
    await dialog.getByLabel("Zugangsdaten", { exact: true }).selectOption("source");
    const ref = dialog.getByLabel("Verweis", { exact: true });
    await uiPoll(() => ref.inputValue()).toBe("github.com");
    await ref.fill("-github.com");
    await dialog.getByRole("button", { name: "Speichern" }).click();

    // Der Browser hält das Absenden an und zeigt die Meldung am Feld, nicht oben im Dialog außer Sicht
    await uiPoll(() => ref.evaluate((e: HTMLInputElement) => e.validationMessage)).toBe(
      "Verweis ist ungültig (nur Buchstaben, Ziffern und . _ : -, nicht mit -, höchstens 200 Zeichen)",
    );
    await expect(dialog.getByRole("alert").count()).resolves.toBe(0);

    await ref.fill("github.com");
    await expect(ref.evaluate((e: HTMLInputElement) => e.validity.valid)).resolves.toBe(true);
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await uiPoll(async () => (await app.service.listAccounts()).length).toBe(1);
  });
});
