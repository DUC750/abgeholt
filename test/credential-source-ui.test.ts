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
  let dataDir: string;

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
    dataDir = t.dir;
    app = await createApp({
      dataDir,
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
    await dialog.getByRole("radio", { name: "Aus einer Quelle" }).check();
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
    await dialog.getByRole("radio", { name: "Aus einer Quelle" }).check();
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
    await dialog.getByRole("radio", { name: "Aus einer Quelle" }).check();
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

  const offnen = async () => {
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await page.getByRole("button", { name: "Konto anlegen" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Konto anlegen" });
    await dialog.getByLabel("Rezept", { exact: true }).selectOption("github");
    return dialog;
  };

  it("hat für die automatische Anmeldung genau eine Überschrift, mit der Wahl als erstem Feld", async () => {
    const dialog = await offnen();
    const group = dialog.getByRole("group", { name: "Automatisch anmelden (optional)" });
    const here = group.getByRole("radio", { name: "Hier eingeben" });
    await uiPoll(() => here.isChecked()).toBe(true);
    await expect(dialog.locator("legend").count()).resolves.toBe(1);
    await expect(group.locator("input, select").first().getAttribute("value")).resolves.toBe(
      "stored",
    );

    await group.getByRole("radio", { name: "Aus einer Quelle" }).check();
    const template = group.getByLabel("Vorlage", { exact: true });
    await template.selectOption("bw");
    await expect(dialog.locator("legend").count()).resolves.toBe(1);
    // Die Beschreibung der Vorlage gehört für Screenreader zur Auswahl
    const description = () =>
      template.evaluate((select: HTMLSelectElement) =>
        (select.getAttribute("aria-describedby") ?? "")
          .split(" ")
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" "),
      );
    await uiPoll(description).toContain("mit der Bitwarden-CLI");
    await expect(group.textContent()).resolves.not.toContain("Repo");
  });

  it("verbindet den Hinweis unter „Rechnungen abholen“ mit der Auswahl", async () => {
    const dialog = await offnen();
    const description = await dialog
      .getByLabel("Rechnungen abholen", { exact: true })
      .evaluate((select: HTMLSelectElement) =>
        (select.getAttribute("aria-describedby") ?? "")
          .split(" ")
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" "),
      );
    expect(description).toContain("Der erste Abruf beginnt hier");
  });

  /** Derselbe Datenordner, aber ohne eine einzige Vorlage */
  const ohneVorlagen = async () => {
    server.stop(true);
    await app.close();
    app = await createApp({
      dataDir,
      recipesDir: "recipes",
      uiDir,
      deliveryIntervalMs: 0,
    });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
  };

  it("sperrt ohne Vorlagen „Aus einer Quelle“ und zeigt einen leeren Zustand", async () => {
    await ohneVorlagen();
    const dialog = await offnen();
    await dialog.getByText("Keine Vorlagen gefunden").waitFor();
    const source = dialog.getByRole("radio", { name: "Aus einer Quelle" });
    await expect(source.isDisabled()).resolves.toBe(true);
    await expect(dialog.getByLabel("Vorlage", { exact: true }).count()).resolves.toBe(0);
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await uiPoll(async () => (await app.service.listAccounts()).length).toBe(1);
    expect((await app.service.listAccounts())[0]).toMatchObject({ credentialMode: "stored" });
  });

  it("behält bei einem Konto mit Quelle ohne Vorlagen die Wahl und nennt die fehlende Vorlage beim Namen", async () => {
    await app.service.createAccount({
      recipeId: "github",
      name: "GitHub Quelle",
      secrets: {},
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
    });
    await ohneVorlagen();
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await page.getByRole("button", { name: "Mehr" }).click();
    await page.getByRole("button", { name: "Bearbeiten" }).click();
    const dialog = page.getByRole("dialog", { name: "Konto bearbeiten" });
    await dialog.getByText("Keine Vorlagen gefunden").waitFor();
    await expect(dialog.getByRole("radio", { name: "Aus einer Quelle" }).isChecked()).resolves.toBe(
      true,
    );
    // Die Wahl ist hier gesetzt: der leere Zustand darf sie nicht als fehlend melden und nennt den Ausweg
    const text = await dialog.textContent();
    expect(text).not.toContain("gibt es „Aus einer Quelle“ hier nicht");
    expect(text).toContain("Wähle „Hier eingeben“");
    await dialog.getByRole("button", { name: "Speichern" }).click();
    // Der Server lehnt ab; die Meldung nennt die Vorlage, und am Konto bleibt alles, wie es war
    await uiPoll(() => dialog.getByRole("alert").textContent()).toBe(
      "Unbekannte Zugangsdaten-Vorlage: bw",
    );
    expect((await app.service.listAccounts())[0]).toMatchObject({
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
    });
  });
});
