/**
 * #131: „Anderer Server“ in den Serverfeldern (Postfach und Versand) bleibt stehen. Ohne die Regel sprang die Auswahl
 * auf die erkannte Vorlage zurück, weil der Anbieter aus dem Host abgeleitet wurde. Echte Oberfläche, die der Test
 * selbst baut, echter Server, Chromium von Playwright. Eigene Server erfunden (.test).
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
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
    const context = await browser.newContext({ locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#settings/${hash}`);
    return page;
  }

  const provider = (page: Page) => page.getByLabel("Anbieter");

  it("Postfach: „Anderer Server“ bleibt stehen, auch wenn der eingetragene Server zu einer Vorlage passt", async () => {
    const page = await open("fetching");
    await provider(page).selectOption("gmail");
    await expect.poll(() => page.getByLabel("IMAP-Server").inputValue()).toBe("imap.gmail.com");

    await provider(page).selectOption("");
    await expect.poll(() => provider(page).inputValue()).toBe("");
    // Server und Port selbst eintragen: ein Host, der zu einer Vorlage passt, ändert die Auswahl nicht
    await page.getByLabel("IMAP-Server").fill("imap.gmx.net");
    await expect.poll(() => provider(page).inputValue()).toBe("");
    await page.getByLabel("IMAP-Server").fill("imap.eigen.test");
    await page.getByLabel("Port").fill("143");
    await expect.poll(() => provider(page).inputValue()).toBe("");
    await expect.poll(() => page.getByLabel("IMAP-Server").inputValue()).toBe("imap.eigen.test");
    await expect.poll(() => page.getByLabel("Port").inputValue()).toBe("143");
  });

  it("Postfach: Vorlage, Anderer Server, Vorlage wechselt sauber", async () => {
    const page = await open("fetching");
    await provider(page).selectOption("gmail");
    await provider(page).selectOption("");
    await provider(page).selectOption("gmx");
    await expect.poll(() => provider(page).inputValue()).toBe("gmx");
    await expect.poll(() => page.getByLabel("IMAP-Server").inputValue()).toBe("imap.gmx.net");
    await expect.poll(() => page.getByLabel("Port").inputValue()).toBe("993");
    // Die Wahl einer Vorlage hebt „Anderer Server“ auf: der Hinweis der Vorlage erscheint wieder
    await page.getByText("Bei GMX erlaubst du zuerst").waitFor();
  });

  it("Postfach: Gibt man bei „Anderer Server“ den Server von Microsoft ein, springt die Auswahl auf Microsoft (sonst käme man nicht zurück)", async () => {
    const page = await open("fetching");
    await provider(page).selectOption("gmail");
    await provider(page).selectOption("");
    await page.getByLabel("IMAP-Server").fill("outlook.office365.com");
    await expect.poll(() => page.getByLabel("IMAP-Server").count()).toBe(0);
    await expect.poll(() => provider(page).inputValue()).toBe("microsoft");
  });

  it("Postfach: ein gespeicherter eigener Server steht beim erneuten Öffnen unter „Anderer Server“", async () => {
    await app.service.saveMailSettings({
      host: "imap.eigen.test",
      port: 143,
      user: "ich@beispiel.test",
      password: "Pw-postfach-7q2m",
    });
    const page = await open("fetching");
    await expect.poll(() => page.getByLabel("IMAP-Server").inputValue()).toBe("imap.eigen.test");
    await expect.poll(() => provider(page).inputValue()).toBe("");
  });

  it("Versand mit eigenem Zugang: „Anderer Server“ bleibt stehen, auch wenn der Server zu einer Vorlage passt", async () => {
    const page = await open("forwarding");
    await page.getByLabel("Eigener Zugang").check();
    await provider(page).selectOption("");
    await expect.poll(() => provider(page).inputValue()).toBe("");
    // Ein Host, der zu einer Vorlage passt, ändert die Auswahl nicht
    await page.getByLabel("SMTP-Server").fill("mail.gmx.net");
    await expect.poll(() => provider(page).inputValue()).toBe("");
    await page.getByLabel("SMTP-Server").fill("smtp.eigen.test");
    await page.getByLabel("Port").fill("2525");
    await expect.poll(() => provider(page).inputValue()).toBe("");
    await expect.poll(() => page.getByLabel("SMTP-Server").inputValue()).toBe("smtp.eigen.test");
    await expect.poll(() => page.getByLabel("Port").inputValue()).toBe("2525");
  });
});
