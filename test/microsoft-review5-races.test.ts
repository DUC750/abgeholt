/**
 * Prüfung #85, fünfte Runde (Testblock der Prüfung, konstruiertes Timing): späte Antworten gegen Anbieterwahl und
 * Ordner hin und zurück. Rot auf 344c4a7. Nachgebauter Endpunkt von Microsoft, echter Server und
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

async function serviceWith(name: string, replies: Reply[]) {
  const t = await testDir(name);
  const db = openDb(`${t.dir}/abgeholt.db`);
  const service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map(),
    cipher: await loadCipher(t.dir),
    now: () => new Date("2026-12-07T10:00:00Z"),
    fetch: fakeMicrosoft(replies),
  });
  const close = async () => {
    service.cancelMicrosoft();
    await service.idle();
    db.$client.close();
    await t.cleanup();
  };
  const connected = () =>
    until(
      () => service.getMicrosoftStatus().status,
      (s) => s === "connected",
    );
  return { service, close, connected };
}

const STATUS_PATH = "/api/v1/settings/mail/microsoft";

/**
 * Hält die nächste Abfrage des Stands der Oberfläche auf: Die Antwort des Servers wird sofort geholt (Stand von jetzt)
 * und erst nach `ms` ausgeliefert; ohne `ms` nie (hängende Verbindung).
 */
async function holdNextStatus(page: Page, ms?: number) {
  let armed = true;
  await page.route(`**${STATUS_PATH}`, async (route) => {
    if (!armed || route.request().method() !== "GET") return route.fallback();
    armed = false;
    if (ms === undefined) return; // nie beantwortet
    const response = await route.fetch();
    await new Promise((r) => setTimeout(r, ms));
    await route.fulfill({ response }).catch(() => {});
  });
}

describe("Erneut verbinden: Ordner hin und zurück gespeichert", () => {
  it("Ordner während des Wartens geändert und wieder auf den alten gespeichert: sonst gilt der Ordner vom Start statt des zuletzt gespeicherten", async () => {
    const replies: Reply[] = [granted("at-1", "rt-1")];
    const { service, close, connected } = await serviceWith("ms-r5-folder", replies);
    try {
      await service.startMicrosoft({
        user: "ich@outlook.com",
        folder: "INBOX",
        clientId: CLIENT_ID,
      });
      await connected();
      await service.idle();
      // Erneut verbinden mit „Codes“ im Formular (nicht gespeichert)
      await service.startMicrosoft({
        user: "ich@outlook.com",
        folder: "Codes",
        clientId: CLIENT_ID,
      });
      // Währenddessen „Archiv“ gespeichert, dann doch wieder „INBOX“
      const save = (folder: string) =>
        service.saveMailSettings({
          host: "outlook.office365.com",
          port: 993,
          user: "ich@outlook.com",
          folder,
        });
      await save("Archiv");
      await save("INBOX");
      replies.push(granted("at-2", "rt-2"));
      await connected();
      await service.idle();
      expect((await service.getMailSettings())?.folder).toBe("INBOX");
    } finally {
      await close();
    }
  });
});

describe("Mit Microsoft verbinden in der Oberfläche, Runde 6", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let browser: Browser;
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const t = await testDir("ms-r5-ui-dist");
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

  async function open(tokenReplies: Reply[], prepare?: (page: Page) => Promise<unknown>) {
    const t = await testDir("ms-r5-ui");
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
    await prepare?.(page);
    const base = `http://127.0.0.1:${server.port}`;
    await page.goto(`${base}/#settings/fetching`);
    await page.getByLabel("Provider").selectOption("microsoft");
    await page.getByLabel("Email address").fill("ich@firma.test");
    await page.getByLabel("Client ID (application ID)").fill(CLIENT_ID);
    return { page, base };
  }

  const connect = (page: Page) => page.getByRole("button", { name: en.microsoft_connect }).click();

  it("Anbieter gewählt, während die Abfrage beim Anzeigen noch läuft: sonst setzt die späte Antwort „wartet“ den Server zurück auf Microsoft", async () => {
    const { page, base } = await open([]);
    await connect(page);
    await page.getByText("ABCD-1234").waitFor();
    await page.goto(`${base}/#settings/forwarding`);
    await page.waitForTimeout(300);
    await holdNextStatus(page, 1500);
    await page.goto(`${base}/#settings/fetching`);
    // Die Person wählt bewusst Gmail, bevor die Antwort da ist
    await page.getByLabel("Provider").selectOption("gmail");
    await page.waitForTimeout(2500);
    expect(await page.getByLabel("Provider").inputValue()).toBe("gmail");
  });

  it("von Microsoft weg gewechselt, während die Abfrage beim Anzeigen noch läuft: sonst steht danach wieder Microsoft da, obwohl abgebrochen ist", async () => {
    const replies: Reply[] = [granted("at-1", "rt-1")];
    const { page, base } = await open(replies);
    await connect(page);
    await page.getByText(en.microsoft_connected_badge, { exact: true }).waitFor();
    // Erneut verbinden: Microsoft wartet
    await page.getByRole("button", { name: en.microsoft_reconnect }).click();
    await page.getByText("ABCD-1234").waitFor();
    await page.goto(`${base}/#settings/forwarding`);
    await page.waitForTimeout(300);
    await holdNextStatus(page, 1500);
    await page.goto(`${base}/#settings/fetching`);
    await page.getByLabel("Provider").selectOption("gmail");
    await page.waitForTimeout(2500);
    const status = await (await page.request.get(`${base}${STATUS_PATH}`)).json();
    expect({
      provider: await page.getByLabel("Provider").inputValue(),
      status: status.status,
    }).toEqual({
      provider: "gmail",
      status: "idle",
    });
  });
});
