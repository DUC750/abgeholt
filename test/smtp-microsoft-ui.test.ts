/**
 * Eigenes Versandkonto mit Microsoft in der Oberfläche (#170): Wahl der Anmeldung, Gerätecode ohne Postfach, fester
 * Server, „erneut verbinden“. Echte Oberfläche (selbst gebaut), echter Server, nachgebauter Endpunkt von Microsoft,
 * Chromium von Playwright, englische Oberfläche. Kein Netz zu Microsoft, erfundene Werte.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import en from "../messages/en.json" with { type: "json" };
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const STATUS_PATH = "/api/v1/settings/smtp/microsoft";
type Reply = Record<string, unknown>;

function fakeMicrosoft(tokenReplies: Reply[]) {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const reply = (value: Reply) =>
      new Response(JSON.stringify(value), {
        status: value.error ? 400 : 200,
        headers: { "content-type": "application/json" },
      });
    if (url.endsWith("/devicecode")) {
      return reply({
        device_code: "dc-Geheim",
        user_code: "ABCD-1234",
        verification_uri: "https://microsoft.com/devicelogin",
        expires_in: 900,
        interval: 0,
      });
    }
    return reply(tokenReplies.shift() ?? { error: "authorization_pending" });
  }) as typeof fetch;
}

const granted = (expiresIn: number): Reply => ({
  token_type: "Bearer",
  expires_in: expiresIn,
  access_token: "at-1",
  refresh_token: "rt-1",
});

describe("Versandkonto mit Microsoft in der Oberfläche", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let browser: Browser;
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const t = await testDir("smtp-ms-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
    await removeUi();
  });

  afterEach(async () => {
    await stop();
    stop = async () => {};
  });

  /** Unter „Weitergabe“, ohne Postfach, „Mit Microsoft verbinden“ gewählt und ausgefüllt */
  async function open(tokenReplies: Reply[]) {
    const t = await testDir("smtp-ms-ui");
    const app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      uiDir,
      deliveryIntervalMs: 0,
      fetch: fakeMicrosoft(tokenReplies),
    });
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    const context = await uiContext(browser, { locale: "en-US" });
    stop = async () => {
      await context.close();
      server.stop(true);
      await app.close();
      await t.cleanup();
    };
    await context.addInitScript(() => localStorage.setItem("PARAGLIDE_LOCALE", "en"));
    const page = await context.newPage();
    const base = `http://127.0.0.1:${server.port}`;
    await page.goto(`${base}/#settings/forwarding`);
    await page.getByRole("radio", { name: en.smtp_auth_microsoft }).check();
    await page.getByLabel("Email address").fill("versand@outlook.com");
    await page.getByLabel("Client ID (application ID)").fill(CLIENT_ID);
    return { page, base };
  }

  const connect = (page: Page) =>
    page.getByRole("button", { name: en.microsoft_connect, exact: true }).click();
  const status = async (page: Page, base: string) =>
    (await (await page.request.get(`${base}${STATUS_PATH}`)).json()).status;

  it("verbindet ohne Postfach: kein Passwortfeld, fester Server, Test und Entfernen ohne Speichern", async () => {
    const replies: Reply[] = [];
    const { page } = await open(replies);
    expect(await page.getByLabel(en.mailbox_password, { exact: true }).count()).toBe(0);
    await connect(page);
    await page.getByText("ABCD-1234").waitFor();
    replies.push(granted(3600));
    await page.getByText(en.microsoft_connected_badge, { exact: true }).waitFor();
    await page.getByText("smtp-mail.outlook.com").first().waitFor();
    await page.getByRole("button", { name: en.smtp_test }).waitFor();
    await page.getByRole("button", { name: en.smtp_remove }).waitFor();
    expect(await page.getByRole("button", { name: en.save, exact: true }).count()).toBe(0);
  });

  // #131: ohne „Speichern“ für das Konto selbst, aber der Standard-Absender lässt sich eintragen und ändern
  it("Standard-Absender geht beim Verbinden mit und lässt sich danach ändern", async () => {
    const replies: Reply[] = [];
    const { page, base } = await open(replies);
    const field = page.getByLabel(en.smtp_from);
    const save = page.getByRole("button", { name: en.save, exact: true });
    const stored = async () =>
      (await (await page.request.get(`${base}/api/v1/settings/smtp`)).json()).data?.from;
    await field.fill("belege@example.org");
    await connect(page);
    await page.getByText("ABCD-1234").waitFor();
    replies.push(granted(3600));
    await page.getByText(en.microsoft_connected_badge, { exact: true }).waitFor();
    await uiPoll(stored).toBe("belege@example.org");
    await uiPoll(() => field.inputValue()).toBe("belege@example.org");
    expect(await save.count()).toBe(0);
    await field.fill("neu@example.org");
    await save.click();
    await page.getByText(en.mailbox_saved).waitFor();
    await uiPoll(stored).toBe("neu@example.org");
    await uiPoll(() => save.count()).toBe(0);
  });

  it("zurück nach einem Tabwechsel: Code steht wieder da; andere Anmeldung bricht ab", async () => {
    const { page, base } = await open([]);
    await connect(page);
    await page.getByText("ABCD-1234").waitFor();
    await page.goto(`${base}/#settings/fetching`);
    await page.getByLabel("Provider").waitFor();
    await page.goto(`${base}/#settings/forwarding`);
    await page.getByText("ABCD-1234").waitFor();
    await page.getByRole("radio", { name: en.smtp_auth_password }).check();
    await uiPoll(() => status(page, base)).toBe("idle");
  });

  it("Verbindung gilt nicht mehr: Alarm mit „Erneut verbinden“ und Hinweis bei den Knöpfen", async () => {
    const replies: Reply[] = [];
    const { page } = await open(replies);
    await connect(page);
    replies.push(granted(0));
    await page.getByRole("button", { name: en.smtp_test }).waitFor();
    replies.push({ error: "invalid_grant", error_codes: [70000] });
    await page.getByRole("button", { name: en.smtp_test }).click();
    await page.getByText(en.microsoft_needs_reconnect).waitFor();
    const alert = page.getByRole("alert");
    await alert.getByRole("button", { name: en.microsoft_reconnect }).waitFor();
    expect(await alert.count()).toBe(1);
    await page
      .getByText(en.mailbox_reconnect_hint.replace("{button}", en.microsoft_reconnect))
      .waitFor();
  });

  it("fehlt beim Test eine Zustimmung, steht der Grund da, nicht nur „gilt nicht mehr“", async () => {
    const replies: Reply[] = [];
    const { page } = await open(replies);
    await connect(page);
    replies.push(granted(0));
    await page.getByRole("button", { name: en.smtp_test }).waitFor();
    replies.push({ error: "invalid_grant", error_codes: [65001] });
    await page.getByRole("button", { name: en.smtp_test }).click();
    await page.getByText(en.microsoft_needs_reconnect).waitFor();
    await page.getByText(en.error_microsoft_consent_missing).waitFor({ timeout: 5000 });
  });
});
