/**
 * Review #85, Runde 4: Befunde, die auf d88dcdf rot sind. Nachgebauter Endpunkt von Microsoft, echter Server und
 * selbst gebaute Oberfläche (Chromium von Playwright, englisch). Kein Netz zu Microsoft, erfundene Werte.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import en from "../messages/en.json" with { type: "json" };
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService } from "../src/server/service.ts";
import { testDir, uiContext, until } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const USER = "ich@outlook.com";

type Reply = Record<string, unknown>;

const granted = (access: string, refresh: string, expiresIn = 3600): Reply => ({
  token_type: "Bearer",
  expires_in: expiresIn,
  access_token: access,
  refresh_token: refresh,
});

/** Gerätecode, dann die Antworten auf token der Reihe nach (leer: authorization_pending) */
function fakeMicrosoft(tokenReplies: Reply[]) {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const reply = (value: Reply) =>
      new Response(JSON.stringify(value), {
        status: value.error ? 400 : 200,
        headers: { "content-type": "application/json" },
      });
    if (url.endsWith("/oauth2/v2.0/devicecode")) {
      return reply({
        device_code: "dc-Geheim",
        user_code: "ABCD-1234",
        verification_uri: "https://microsoft.com/devicelogin",
        expires_in: 900,
        interval: 0,
      });
    }
    if (url.endsWith("/oauth2/v2.0/token")) {
      return reply(tokenReplies.shift() ?? { error: "authorization_pending" });
    }
    throw new Error(`Unerwarteter Aufruf: ${url}`);
  }) as typeof fetch;
}

describe("Erneut verbinden und Speichern des Microsoft-Postfachs gleichzeitig", () => {
  it("Ordner gespeichert, während das erneute Verbinden wartet: sonst überschreibt die Bestätigung ihn mit dem Ordner vom Start", async () => {
    const t = await testDir("ms-review3-folder");
    const db = openDb(`${t.dir}/abgeholt.db`);
    const replies: Reply[] = [granted("at-1", "rt-1")];
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map(),
      cipher: await loadCipher(t.dir),
      now: () => new Date("2026-12-07T10:00:00Z"),
      fetch: fakeMicrosoft(replies),
    });
    try {
      // Verbunden, Ordner INBOX
      await service.startMicrosoft({ user: USER, folder: "INBOX", clientId: CLIENT_ID });
      await until(
        () => service.getMicrosoftStatus().status,
        (s) => s === "connected",
      );
      // Erneut verbinden: die Oberfläche schickt den Ordner aus dem Formular mit (INBOX)
      await service.startMicrosoft({ user: USER, folder: "INBOX", clientId: CLIENT_ID });
      expect(service.getMicrosoftStatus().status).toBe("pending");
      // Währenddessen den Ordner ändern und speichern (PUT /settings/mail, Microsoft-Zweig)
      await service.saveMailSettings({
        host: "outlook.office365.com",
        port: 993,
        user: USER,
        folder: "Codes",
      });
      expect((await service.getMailSettings())?.folder).toBe("Codes");
      // Jetzt bestätigt die Person bei Microsoft
      replies.push(granted("at-2", "rt-2"));
      await until(
        () => service.getMicrosoftStatus().status,
        (s) => s === "connected",
      );
      await service.idle();
      expect((await service.getMailSettings())?.folder).toBe("Codes");
    } finally {
      service.cancelMicrosoft();
      await service.idle();
      db.$client.close();
      await t.cleanup();
    }
  });
});

describe("Mit Microsoft verbinden in der Oberfläche, Runde 4", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let browser: Browser;
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const t = await testDir("ms-review3-ui-dist");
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

  async function open(tokenReplies: Reply[], down?: { now: boolean }) {
    const t = await testDir("ms-review3-ui");
    const app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      uiDir,
      deliveryIntervalMs: 0,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (down?.now) throw new TypeError("fetch failed");
        return fakeMicrosoft(tokenReplies)(input, init);
      }) as typeof fetch,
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
    await page.goto(`${base}/#settings/fetching`);
    await page.getByLabel("Provider").selectOption("microsoft");
    await page.getByLabel("Email address").fill("ich@firma.test");
    await page.getByLabel("Client ID (application ID)").fill(CLIENT_ID);
    return { page, base };
  }

  const connect = (page: Page) => page.getByRole("button", { name: en.microsoft_connect }).click();

  it("erneut verbunden nach „Verbindung gilt nicht mehr“: sonst taucht der alte rote Fehler des Tests wieder auf", async () => {
    const replies: Reply[] = [granted("at-1", "rt-1", 0)];
    const { page } = await open(replies);
    await connect(page);
    await page
      .getByText(en.microsoft_connected.replace("{user}", "ich@firma.test"))
      .first()
      .waitFor();
    // Microsoft lehnt den Refresh-Token ab: Test scheitert, die Oberfläche zeigt „erneut verbinden“
    replies.push({ error: "invalid_grant", error_codes: [70000] });
    await page.getByRole("button", { name: en.mailbox_test }).click();
    const alert = page.getByRole("alert");
    await alert.getByRole("button", { name: en.microsoft_reconnect }).waitFor();
    // Erneut verbinden, Microsoft bestätigt sofort
    replies.push(granted("at-2", "rt-2"));
    await alert.getByRole("button", { name: en.microsoft_reconnect }).click();
    await page.getByText(en.microsoft_connected_badge, { exact: true }).waitFor();
    await page.waitForTimeout(500);
    // Verbunden: kein roter Kasten mit „Verbindung gilt nicht mehr“
    expect(await page.textContent("body")).not.toContain(en.error_microsoft_reconnect);
    expect(await page.getByRole("alert").count()).toBe(0);
  });

  it("Verbindung gilt nicht mehr und Microsoft ist beim nächsten Test nicht erreichbar: sonst verschwindet „nicht erreichbar“ hinter dem Alarm", async () => {
    const replies: Reply[] = [granted("at-1", "rt-1", 0)];
    const down = { now: false };
    const { page } = await open(replies, down);
    await connect(page);
    await page
      .getByText(en.microsoft_connected.replace("{user}", "ich@firma.test"))
      .first()
      .waitFor();
    replies.push({ error: "invalid_grant", error_codes: [70000] });
    await page.getByRole("button", { name: en.mailbox_test }).click();
    await page.getByText(en.microsoft_needs_reconnect).waitFor();
    // Jetzt ist Microsoft nicht erreichbar; der zweite Test scheitert daran, nicht am Refresh-Token
    down.now = true;
    await page.getByRole("button", { name: en.mailbox_test }).click();
    await page.waitForTimeout(1500);
    expect(await page.textContent("body")).toContain(en.error_microsoft_unreachable);
  });
});
