/**
 * #131: „Anderer Server“ in den Serverfeldern (Postfach und Versand) bleibt stehen. Ohne die Regel sprang die Auswahl
 * auf die erkannte Vorlage zurück, weil der Anbieter aus dem Host abgeleitet wurde. Echte Oberfläche, die der Test
 * selbst baut, echter Server, Chromium von Playwright. Eigene Server erfunden (.test).
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { settle, testDir, trackRequests, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("„Anderer Server“ in den Einstellungen (Oberfläche)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("server-fields-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("server-fields-ui");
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
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#settings/${hash}`);
    return page;
  }

  const provider = (page: Page) => page.getByLabel("Anbieter");

  it("Postfach: „Anderer Server“ bleibt stehen, auch wenn der eingetragene Server zu einer Vorlage passt", async () => {
    const page = await open("fetching");
    await provider(page).selectOption("gmail");
    await uiPoll(() => page.getByLabel("IMAP-Server").inputValue()).toBe("imap.gmail.com");

    await provider(page).selectOption("");
    await uiPoll(() => provider(page).inputValue()).toBe("");
    // Server und Port selbst eintragen: ein Host, der zu einer Vorlage passt, ändert die Auswahl nicht
    await page.getByLabel("IMAP-Server").fill("imap.gmx.net");
    await uiPoll(() => provider(page).inputValue()).toBe("");
    await page.getByLabel("IMAP-Server").fill("imap.eigen.test");
    await page.getByLabel("Port").fill("143");
    await uiPoll(() => provider(page).inputValue()).toBe("");
    await uiPoll(() => page.getByLabel("IMAP-Server").inputValue()).toBe("imap.eigen.test");
    await uiPoll(() => page.getByLabel("Port").inputValue()).toBe("143");
  });

  it("Postfach: Vorlage, Anderer Server, Vorlage wechselt sauber", async () => {
    const page = await open("fetching");
    await provider(page).selectOption("gmail");
    await provider(page).selectOption("");
    await provider(page).selectOption("gmx");
    await uiPoll(() => provider(page).inputValue()).toBe("gmx");
    await uiPoll(() => page.getByLabel("IMAP-Server").inputValue()).toBe("imap.gmx.net");
    await uiPoll(() => page.getByLabel("Port").inputValue()).toBe("993");
    // Die Wahl einer Vorlage hebt „Anderer Server“ auf: der Hinweis der Vorlage erscheint wieder
    await page.getByText("Bei GMX erlaubst du zuerst").waitFor();
  });

  it("Postfach: Gibt man bei „Anderer Server“ den Server von Microsoft ein, springt die Auswahl auf Microsoft (sonst käme man nicht zurück)", async () => {
    const page = await open("fetching");
    await provider(page).selectOption("gmail");
    await provider(page).selectOption("");
    await page.getByLabel("IMAP-Server").fill("outlook.office365.com");
    await uiPoll(() => page.getByLabel("IMAP-Server").count()).toBe(0);
    await uiPoll(() => provider(page).inputValue()).toBe("microsoft");
  });

  it("Postfach: ein gespeicherter eigener Server steht beim erneuten Öffnen unter „Anderer Server“", async () => {
    await app.service.saveMailSettings({
      host: "imap.eigen.test",
      port: 143,
      user: "ich@beispiel.test",
      password: "Pw-postfach-7q2m",
    });
    const page = await open("fetching");
    await uiPoll(() => page.getByLabel("IMAP-Server").inputValue()).toBe("imap.eigen.test");
    await uiPoll(() => provider(page).inputValue()).toBe("");
  });

  it("Versand mit eigenem Zugang: „Anderer Server“ bleibt stehen, auch wenn der Server zu einer Vorlage passt", async () => {
    const page = await open("forwarding");
    await page.getByLabel("Eigener Zugang").check();
    await provider(page).selectOption("");
    await uiPoll(() => provider(page).inputValue()).toBe("");
    // Ein Host, der zu einer Vorlage passt, ändert die Auswahl nicht
    await page.getByLabel("SMTP-Server").fill("mail.gmx.net");
    await uiPoll(() => provider(page).inputValue()).toBe("");
    await page.getByLabel("SMTP-Server").fill("smtp.eigen.test");
    await page.getByLabel("Port").fill("2525");
    await uiPoll(() => provider(page).inputValue()).toBe("");
    await uiPoll(() => page.getByLabel("SMTP-Server").inputValue()).toBe("smtp.eigen.test");
    await uiPoll(() => page.getByLabel("Port").inputValue()).toBe("2525");
  });

  it("Versand mit eigenem Zugang: eine Vorlage übernimmt Server und Port (#131)", async () => {
    const page = await open("forwarding");
    await page.getByLabel("Eigener Zugang").check();
    await provider(page).selectOption("gmx");
    await uiPoll(() => page.getByLabel("SMTP-Server").inputValue()).toBe("mail.gmx.net");
    await uiPoll(() => page.getByLabel("Port").inputValue()).toBe("587");
    await uiPoll(() => provider(page).inputValue()).toBe("gmx");
  });

  for (const [way, change] of [
    ["Anbieter", (page: Page) => provider(page).selectOption("microsoft")],
    ["Server", (page: Page) => page.getByLabel("IMAP-Server").fill("outlook.office365.com")],
  ] as const) {
    it(`Postfach: Wechsel zu Microsoft über ${way} nimmt den Fehler des letzten IMAP-Tests weg (#131)`, async () => {
      await app.service.saveMailSettings({
        host: "imap.eigen.test",
        port: 993,
        user: "ich@beispiel.test",
        password: "Pw-postfach-7q2m",
      });
      const page = await open("fetching");
      const form = page.locator("form").filter({ has: provider(page) });
      await form.getByRole("button", { name: "Verbindung testen" }).click();
      await form.getByRole("alert").waitFor();
      await change(page);
      // Microsoft ist gewählt: Server und Port sind weg
      await uiPoll(() => page.getByLabel("IMAP-Server").count()).toBe(0);
      await uiPoll(() => form.getByRole("alert").count()).toBe(0);
    });
  }

  it("Postfach: der Fehler beim Speichern mit IMAP verschwindet beim Wechsel zu Microsoft (#131)", async () => {
    const page = await open("fetching");
    const form = page.locator("form").filter({ has: provider(page) });
    await provider(page).selectOption("gmail");
    await page.getByLabel("Port").fill("99999");
    await page.getByLabel("Benutzername").fill("ich@beispiel.test");
    await page.getByLabel("Passwort").fill("Pw-postfach-7q2m");
    await form.getByRole("button", { name: "Speichern" }).click();
    await form.getByRole("alert").waitFor();
    await provider(page).selectOption("microsoft");
    await uiPoll(() => page.getByLabel("IMAP-Server").count()).toBe(0);
    await uiPoll(() => form.getByRole("alert").count()).toBe(0);
  });

  const saveMailbox = () =>
    app.service.saveMailSettings({
      host: "imap.eigen.test",
      port: 993,
      user: "ich@beispiel.test",
      password: "Pw-postfach-7q2m",
    });
  const mailboxForm = (page: Page) => page.locator("form").filter({ has: provider(page) });
  const testButton = (page: Page) =>
    mailboxForm(page).getByRole("button", { name: "Verbindung testen" });
  const OK = "Verbunden: 3 Mails im Ordner.";

  it("Postfach: die Meldung eines gelungenen Tests verschwindet beim Wechsel zu Microsoft (#131)", async () => {
    await saveMailbox();
    const page = await open("fetching");
    await page.route("**/api/v1/settings/mail/test", (route) =>
      route.fulfill({ json: { messages: 3 } }),
    );
    await testButton(page).click();
    await mailboxForm(page).getByText(OK).waitFor();
    await provider(page).selectOption("microsoft");
    await uiPoll(() => page.getByLabel("IMAP-Server").count()).toBe(0);
    await uiPoll(() => mailboxForm(page).getByText(OK).count()).toBe(0);
  });

  // Ein Server, der erst nach dem Zeitlimit antwortet: die Anfrage wird bis nach dem Wechsel festgehalten
  for (const [outcome, answer] of [
    ["Fehler", { status: 400, json: { error: { message: "Server antwortet nicht" } } }],
    ["Erfolg", { status: 200, json: { messages: 3 } }],
  ] as const) {
    it(`Postfach: ${outcome} des IMAP-Tests, der erst nach dem Wechsel zu Microsoft kommt, erscheint nicht (#131)`, async () => {
      await saveMailbox();
      const page = await open("fetching");
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      let arrived = () => {};
      const reached = new Promise<void>((r) => (arrived = r));
      await page.route("**/api/v1/settings/mail/test", async (route) => {
        arrived();
        await held;
        await route.fulfill(answer);
      });
      const requests = trackRequests(page, "/settings/mail/test", "POST");
      await testButton(page).click();
      await reached;
      await provider(page).selectOption("microsoft");
      await uiPoll(() => page.getByLabel("IMAP-Server").count()).toBe(0);
      const answered = page.waitForResponse((r) => r.url().endsWith("/settings/mail/test"));
      release();
      await answered;
      await uiPoll(() => requests.idle()).toBe(true);
      await settle(page);
      expect(await mailboxForm(page).getByRole("alert").count()).toBe(0);
      expect(await mailboxForm(page).getByText(OK).count()).toBe(0);
    });
  }
  it("Postfach: ein Server in anderer Schreibweise (Großbuchstaben, Leerzeichen) zählt zur Vorlage (#131)", async () => {
    const page = await open("fetching");
    await provider(page).selectOption("gmail");
    await provider(page).selectOption("");
    await page.getByLabel("IMAP-Server").fill(" Outlook.Office365.com ");
    await uiPoll(() => page.getByLabel("IMAP-Server").count()).toBe(0);
    await uiPoll(() => provider(page).inputValue()).toBe("microsoft");
    // „Anderer Server“ lässt sich danach wieder wählen
    await provider(page).selectOption("");
    await uiPoll(() => page.getByLabel("IMAP-Server").inputValue()).toBe("");
  });
});
