/**
 * Review #85, Runde 5: Befunde, die auf 2c673e8 rot sind. Nachgebauter Endpunkt von Microsoft, echter Server und
 * selbst gebaute Oberfläche (Chromium von Playwright, englisch). Kein Netz zu Microsoft, erfundene Werte.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import en from "../messages/en.json" with { type: "json" };
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService } from "../src/server/service.ts";
import { pauseClock, settle, testDir, trackRequests, uiContext, uiPoll, until } from "./helpers.ts";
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

describe("Erneut verbinden: Ordner und Adresse", () => {
  it("Ordner im Formular geändert, dann „Erneut verbinden“: sonst gilt still der alte Ordner, obwohl das Feld den neuen zeigt", async () => {
    const replies: Reply[] = [granted("at-1", "rt-1")];
    const { service, close, connected } = await serviceWith("ms-r4-folder", replies);
    try {
      await service.startMicrosoft({
        user: "alt@outlook.com",
        folder: "INBOX",
        clientId: CLIENT_ID,
      });
      await connected();
      // Anderes Konto, eigener Ordner dafür, nichts dazwischen gespeichert
      await service.startMicrosoft({
        user: "neu@outlook.com",
        folder: "Codes",
        clientId: CLIENT_ID,
      });
      replies.push(granted("at-2", "rt-2"));
      await connected();
      await service.idle();
      const mail = await service.getMailSettings();
      expect(mail?.user).toBe("neu@outlook.com");
      expect(mail?.folder).toBe("Codes");
    } finally {
      await close();
    }
  });
});

describe("Mit Microsoft verbinden in der Oberfläche, Runde 5", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let browser: Browser;
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const t = await testDir("ms-r4-ui-dist");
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
    const t = await testDir("ms-r4-ui");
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

  it("von Microsoft auf „Anderer Server“ gewechselt: sonst fehlt das Feld für den Server und Microsoft wartet weiter", async () => {
    const { page, base } = await open([]);
    await connect(page);
    await page.getByText("ABCD-1234").waitFor();
    await page.getByLabel("Provider").selectOption("");
    await page.waitForTimeout(300);
    const status = await (await page.request.get(`${base}/api/v1/settings/mail/microsoft`)).json();
    const serverFields = await page.getByLabel(en.mailbox_server).count();
    expect({ status: status.status, serverFields }).toEqual({ status: "idle", serverFields: 1 });
  });

  it("Tabwechsel während des Wartens und zurück: sonst ist der Code weg und die Bestätigung erscheint nie", async () => {
    const replies: Reply[] = [];
    const { page, base } = await open(replies, (p) => p.clock.install());
    const asks = trackRequests(page, "/api/v1/settings/mail/microsoft");
    await connect(page);
    await page.getByText("ABCD-1234").waitFor();
    // Die Seitenuhr steht ab hier still: Auf ihr vergeht nur, was der Test vorstellt, hier genau ein Takt (2 s)
    await pauseClock(page);
    await page.goto(`${base}/#settings/forwarding`);
    // Erst weiter, wenn der Tab gewechselt hat: Kommen beide Ankerwechsel vor dem ersten `hashchange` an, liest die
    // Seite zweimal „fetching“, das Formular bleibt stehen und der Test prüft keinen Tabwechsel
    await page.getByText("ABCD-1234").waitFor({ state: "hidden" });
    await page.goto(`${base}/#settings/fetching`);
    await page.getByText("ABCD-1234").waitFor();
    // Die Person bestätigt bei Microsoft; der Server speichert die Verbindung
    replies.push(granted("at-1", "rt-1"));
    await until(
      async () => (await (await page.request.get(`${base}/api/v1/settings/mail`)).json()).data,
      (d) => Boolean(d?.microsoft),
    );
    await uiPoll(() => asks.idle()).toBe(true);
    await settle(page);
    // Die Oberfläche sagt es spätestens nach der nächsten Abfrage des Stands (alle zwei Sekunden): ein Takt
    await page.clock.runFor(2000);
    await page.getByText(en.microsoft_connected_badge, { exact: true }).waitFor();
  });
});
