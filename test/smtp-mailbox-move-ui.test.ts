/**
 * Prüfung #93 in der Oberfläche: Zieht das Postfach im Tab „Abrufen“ auf einen anderen IMAP-Server um, darf der Tab
 * „Weitergabe“ den alten Sendeserver danach nicht mehr als eingetragen zeigen (Auftrag Punkt 3). Echte Oberfläche, die
 * der Test selbst baut (damit er auch ohne `bun run build` läuft, etwa in der CI), echter Server, Chromium von
 * Playwright. Alle Server erfunden (.test).
 */
import { type Browser, chromium, type Request } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Einstellungen nach dem Umzug des Postfachs (Oberfläche)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("smtp-umzug-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("smtp-umzug-ui");
    cleanup = t.cleanup;
    app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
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

  /** Postfach auf A mit Sendeserver von A, Einstellungen offen, dann im Tab „Abrufen“ auf B umgezogen */
  async function moveInSettings() {
    await app.service.saveMailSettings({
      host: "imap.beispiel-a.test",
      port: 993,
      user: "ich@beispiel.test",
      password: "Pw-postfach-7q2m",
    });
    await app.service.saveSmtpSettings({
      source: "mailbox",
      host: "smtp.beispiel-a.test",
      port: 587,
      password: "Pw-postfach-7q2m",
    });

    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    const base = `http://127.0.0.1:${server.port}`;
    // Vorher steht der Server von A im Tab „Weitergabe“ (geladen beim Öffnen der Einstellungen)
    await page.goto(`${base}/#settings/forwarding`);
    await uiPoll(() => page.getByLabel("SMTP-Server").inputValue()).toBe("smtp.beispiel-a.test");

    // Umzug im Tab „Abrufen“
    await page.evaluate(() => {
      location.hash = "#settings/fetching";
    });
    const imap = page.getByLabel("IMAP-Server");
    await uiPoll(() => imap.inputValue()).toBe("imap.beispiel-a.test");
    await imap.fill("imap.beispiel-b.test");
    const mailboxForm = page.locator("form").filter({ has: imap });
    // Ein anderer Server verlangt das Passwort neu
    await mailboxForm.getByLabel("Passwort").fill("neues-passwort");
    await mailboxForm.getByRole("button", { name: "Speichern" }).click();
    await mailboxForm.getByRole("status").getByText("Gespeichert.").waitFor();
    expect((await app.service.getMailSettings())?.host).toBe("imap.beispiel-b.test");
    // Der Server meldet den alten Sendeserver nicht mehr als gültig
    expect(await app.service.getSmtpSettings()).toMatchObject({ host: "", port: 0 });

    await page.evaluate(() => {
      location.hash = "#settings/forwarding";
    });
    const smtpField = page.getByLabel("SMTP-Server");
    await smtpField.waitFor();
    return { page, smtpField };
  }

  it("zeigt den Sendeserver des alten IMAP-Servers nach dem Umzug im selben Besuch nicht mehr an", async () => {
    const { smtpField } = await moveInSettings();
    await uiPoll(() => smtpField.inputValue()).toBe("");
  });

  it("macht den alten Sendeserver nicht wieder gültig, wenn man unter „Weitergabe“ nur auf Speichern drückt", async () => {
    const { page, smtpField } = await moveInSettings();
    const smtpForm = page.locator("form").filter({ has: smtpField });
    // Mit leerem Pflichtfeld schickt der Browser gar nichts ab. Gezählt werden die Anfragen, die er abschickt; nach dem
    // Klick wartet der Test nur auf eine Antwort, wenn eine unterwegs ist, keine feste Zeit (#132)
    const puts: Request[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/settings/smtp") && r.method() === "PUT") puts.push(r);
    });
    await smtpForm.getByRole("button", { name: "Speichern" }).click();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    await Promise.all(puts.map((r) => r.response()));
    expect((await app.service.getSmtpSettings())?.host).not.toBe("smtp.beispiel-a.test");
  });
  it("Gegenprobe: nach dem Neuladen der Seite ist das Feld leer (der Server liefert den richtigen Stand)", async () => {
    const { page } = await moveInSettings();
    await page.reload();
    const smtpField = page.getByLabel("SMTP-Server");
    await smtpField.waitFor();
    await uiPoll(() => smtpField.inputValue()).toBe("");
  });
  it("fragt für einen neuen Sendeserver nach dem Passwort des Postfachs und speichert damit", async () => {
    const { page, smtpField } = await moveInSettings();
    const smtpForm = page.locator("form").filter({ has: smtpField });
    const confirm = smtpForm.getByLabel("Passwort des Postfachs");
    expect(await confirm.count()).toBe(0);
    await smtpField.fill("smtp.beispiel-b.test");
    await smtpForm.getByLabel("Port").fill("587");
    await confirm.fill("neues-passwort");
    await smtpForm.getByRole("button", { name: "Speichern" }).click();
    await smtpForm.getByRole("status").getByText("Gespeichert.").waitFor();
    expect((await app.service.getSmtpSettings())?.host).toBe("smtp.beispiel-b.test");
    // Gespeichert: nichts mehr zu bestätigen
    await uiPoll(() => confirm.count()).toBe(0);
  });
});
