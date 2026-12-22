/**
 * Anmeldeweg im Kontodialog und im Katalog (#143, #144): Die Auswahl zeigt alle Wege des Rezepts, darunter stehen nur
 * die Felder des gewählten. Als Beispiel dient das Rezept Setapp.
 */
import { Database } from "bun:sqlite";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

/** Eigenes Rezept mit denselben Wegen wie Setapp, um im Formular zwischen beiden zu wechseln */
const OWN_RECIPE = `export default {
  id: "zweites", name: "Zweites", version: "1.0.0", kind: "browser", loginUrl: "https://example.com",
  loginMethods: { password: "auto", "email-code": "auto" },
  async isLoggedIn() { return false; },
  async login() {},
  async listInvoices() { return []; },
  async download() { return { bytes: new Uint8Array() }; },
};
`;

describe("Anmeldeweg in der Oberfläche", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let page: Page;
  let dataDir: string;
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
    dataDir = t.dir;
    await mkdir(join(dataDir, "recipes", "zweites"), { recursive: true });
    await writeFile(join(dataDir, "recipes", "zweites", "recipe.ts"), OWN_RECIPE);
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

  it("übernimmt die Wahl nicht in ein anderes Rezept, das denselben Weg anbietet", async () => {
    await newAccount("setapp");
    await field("Anmeldung").selectOption("email-code");
    await field("Rezept").selectOption("zweites");
    await uiPoll(() => field("Anmeldung").inputValue()).toBe("password");
    expect(await field("Passwort").count()).toBe(1);
  });

  it("vergisst einen weggefallenen Weg beim Speichern, wenn das Rezept keine Wege nennt", async () => {
    const account = await app.service.createAccount({ recipeId: "claude", name: "Claude" });
    const db = new Database(join(dataDir, "abgeholt.db"));
    db.run("UPDATE accounts SET login_method = 'google'");
    db.close();
    await open("#accounts");
    await page.getByRole("button", { name: "Mehr zu Claude" }).click();
    await page.getByRole("button", { name: "Claude bearbeiten", exact: true }).click();
    await page.getByText("bietet den gespeicherten Weg „Google“ nicht mehr an").waitFor();
    await save();
    await uiPoll(async () => (await app.service.getAccount(account.id)).loginMethod).toBeNull();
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
