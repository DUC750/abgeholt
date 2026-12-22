/**
 * Anmeldeweg im Kontodialog und im Katalog (#143, #144): Die Auswahl zeigt alle Wege des Rezepts, darunter stehen nur
 * die Felder des gewählten. Als Beispiel dient das Rezept Setapp.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Anmeldeweg in der Oberfläche", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let page: Page;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("login-methods-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });
  afterAll(() => removeUi());

  beforeEach(async () => {
    const t = await testDir("login-methods-ui");
    cleanup = t.cleanup;
    app = await createApp({ dataDir: t.dir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 390, height: 844 },
    });
    page = await context.newPage();
  });
  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  const open = (path: string) => page.goto(`http://127.0.0.1:${server.port}/${path}`);
  const field = (label: string) => page.getByRole("dialog").getByLabel(label, { exact: true });
  const save = () => page.getByRole("dialog").getByRole("button", { name: "Speichern" }).click();
  const accounts = () => app.service.listAccounts();

  async function newAccount(recipe: string) {
    await open("#accounts");
    await page.getByRole("button", { name: "Konto anlegen" }).first().click();
    await field("Rezept").selectOption(recipe);
  }

  it("zeigt je Weg nur die passenden Felder und speichert Code per E-Mail ohne Passwort", async () => {
    await newAccount("setapp");
    await uiPoll(() => field("Anmeldung").inputValue()).toBe("password");
    expect(await field("Anmeldung").locator("option").allInnerTexts()).toEqual([
      "Passwort",
      "Code per E-Mail",
      "Google (nur im Login-Fenster)",
      "Apple (nur im Login-Fenster)",
      "Passkey (nur im Login-Fenster)",
    ]);
    expect(await field("Passwort").count()).toBe(1);
    await field("Benutzername oder E-Mail").fill("ich@example.com");

    await field("Anmeldung").selectOption("email-code");
    await uiPoll(() => field("Passwort").count()).toBe(0);
    expect(await field("TOTP-Geheimnis").count()).toBe(0);
    expect(await field("Benutzername oder E-Mail").inputValue()).toBe("ich@example.com");
    await save();
    await uiPoll(async () => (await accounts()).length).toBe(1);
    expect((await accounts())[0]).toMatchObject({
      loginMethod: "email-code",
      secretNames: ["login.username"],
    });
  });

  it("fragt bei Google nach keinen Zugangsdaten und verweist auf das Login-Fenster", async () => {
    await newAccount("setapp");
    await field("Anmeldung").selectOption("google");
    await page.getByText("Geht nur im Login-Fenster.").waitFor();
    expect(await field("Benutzername oder E-Mail").count()).toBe(0);
    expect(await field("Zugangsdaten").count()).toBe(0);
    await save();
    await uiPoll(async () => (await accounts())[0]?.loginMethod).toBe("google");
  });

  it("zeigt beim Bearbeiten den gespeicherten Weg und behält beim Wechsel das Passwort", async () => {
    await app.service.createAccount({
      recipeId: "setapp",
      name: "Setapp",
      loginMethod: "email-code",
      secrets: { "login.username": "u", "login.password": "p" },
    });
    await open("#accounts");
    await page.getByRole("button", { name: "Mehr zu Setapp" }).click();
    await page.getByRole("button", { name: "Setapp bearbeiten", exact: true }).click();
    await uiPoll(() => field("Anmeldung").inputValue()).toBe("email-code");
    await field("Anmeldung").selectOption("google");
    await save();
    await uiPoll(async () => (await accounts())[0]?.loginMethod).toBe("google");
    expect((await accounts())[0]?.secretNames).toContain("login.password");
  });

  it("lässt die Auswahl bei nur einem Weg weg, die Felder bleiben wie bisher", async () => {
    await newAccount("github");
    await uiPoll(() => field("Passwort").count()).toBe(1);
    expect(await field("Anmeldung").count()).toBe(0);
    await save();
    await uiPoll(async () => (await accounts()).length).toBe(1);
    expect((await accounts())[0]?.loginMethod).toBeNull();
  });

  it("nennt im Katalog, was automatisch geht und was nur im Login-Fenster", async () => {
    await open("#recipes");
    await page
      .getByRole("button", { name: /Setapp/ })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Anmeldung automatisch: Passwort, Code per E-Mail").waitFor();
    await dialog.getByText("Nur im Login-Fenster: Google, Apple, Passkey").waitFor();
  });
});
