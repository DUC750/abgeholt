/**
 * Prüfung #85, siebte Runde: fehlende Tests (Gegenproben). Grün auf 532fdb5, rot mit der jeweils ausgeschalteten Regel.
 * Nachgebauter Endpunkt von Microsoft, echter Server und selbst gebaute Oberfläche (Chromium von Playwright,
 * englisch). Kein Netz zu Microsoft, erfundene Werte.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import en from "../messages/en.json" with { type: "json" };
import { createApp } from "../src/server/app.ts";
import { pauseClock, testDir, trackRequests, uiContext } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const CLIENT_ID = "11111111-2222-3333-4444-555555555555";

type Reply = Record<string, unknown>;

/** Gerätecode (je Start ein neuer: CODE-1, CODE-2, …), dann die Antworten auf token (leer: authorization_pending) */
function fakeMicrosoft(tokenReplies: Reply[]) {
  let codes = 0;
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const reply = (value: Reply) =>
      new Response(JSON.stringify(value), {
        status: value.error ? 400 : 200,
        headers: { "content-type": "application/json" },
      });
    if (url.endsWith("/oauth2/v2.0/devicecode")) {
      codes += 1;
      return reply({
        device_code: `dc-Geheim-${codes}`,
        user_code: `CODE-${codes}`,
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

const STATUS_PATH = "/api/v1/settings/mail/microsoft";

/**
 * Hält die nächste Abfrage des Stands der Oberfläche auf: Die Antwort des Servers wird sofort geholt (Stand von jetzt)
 * und erst nach `ms` ausgeliefert; ohne `ms` nie (hängende Verbindung).
 */
async function holdNextStatus(page: Page, ms?: number) {
  let armed = true;
  let holding = () => {};
  /** Erfüllt sich, sobald die Abfrage beim Test angekommen ist und festgehalten wird */
  const held = new Promise<void>((resolve) => (holding = resolve));
  await page.route(`**${STATUS_PATH}`, async (route) => {
    if (!armed || route.request().method() !== "GET") return route.fallback();
    armed = false;
    holding();
    if (ms === undefined) return; // nie beantwortet
    const response = await route.fetch();
    await new Promise((r) => setTimeout(r, ms));
    await route.fulfill({ response }).catch(() => {});
  });
  return { held };
}

function setupUi(name: string) {
  let uiDir = "";
  let removeUi: () => Promise<void> = async () => {};
  let browser: Browser;
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const t = await testDir(`${name}-dist`);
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

  return async function open(tokenReplies: Reply[], prepare?: (page: Page) => Promise<unknown>) {
    const t = await testDir(name);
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
    await fillMicrosoft(page);
    return { page, base };
  };
}

async function fillMicrosoft(page: Page) {
  await page.getByLabel("Provider").selectOption("microsoft");
  await page.getByLabel("Email address").fill("ich@firma.test");
  await page.getByLabel("Client ID (application ID)").fill(CLIENT_ID);
}

const connect = (page: Page) => page.getByRole("button", { name: en.microsoft_connect }).click();
const serverStatus = async (page: Page, base: string) =>
  (await (await page.request.get(`${base}${STATUS_PATH}`)).json()) as {
    status: string;
    userCode: string | null;
  };

describe("Mit Microsoft verbinden in der Oberfläche, Gegenproben Runde 7", () => {
  const open = setupUi("ms-g6-ui");

  it("eigenes Verbinden gestartet, während die Abfrage beim Anzeigen noch läuft: sonst ersetzt die späte Antwort den neuen Code durch den alten", async () => {
    const { page, base } = await open([]);
    await connect(page);
    await page.getByText("CODE-1").waitFor();
    await page.goto(`${base}/#settings/forwarding`);
    await page.waitForTimeout(300);
    // Die Abfrage beim Anzeigen sieht noch CODE-1 wartend, kommt aber erst nach 2,5 s an
    await holdNextStatus(page, 2500);
    await page.goto(`${base}/#settings/fetching`);
    // Die Person wählt selbst Microsoft und verbindet neu, bevor die Antwort da ist
    await fillMicrosoft(page);
    await connect(page);
    await page.getByText("CODE-2").waitFor();
    await page.waitForTimeout(3500);
    expect((await serverStatus(page, base)).userCode).toBe("CODE-2");
    expect({
      code2: await page.getByText("CODE-2").isVisible(),
      code1: await page.getByText("CODE-1").isVisible(),
    }).toEqual({ code2: true, code1: false });
  });

  it("Abfrage des Stands hängt, dann Tabwechsel: sonst wartet das neue Formular auf die hängende Abfrage des alten, und Code und Link erscheinen nicht wieder", async () => {
    const { page, base } = await open([], (p) => p.clock.install());
    const asks = trackRequests(page, STATUS_PATH);
    // Die erste Abfrage nach dem Verbinden bekommt nie eine Antwort
    const hung = await holdNextStatus(page);
    await connect(page);
    await page.getByText("CODE-1").waitFor();
    await hung.held;
    // Die Seitenuhr steht still: Das Zeitlimit (10 s) der hängenden Abfrage kann nicht ablaufen
    await pauseClock(page);
    await page.goto(`${base}/#settings/forwarding`);
    await page.waitForTimeout(300);
    await page.goto(`${base}/#settings/fetching`);
    // Der Server wartet noch: Microsoft und der Code stehen wieder da, lange vor dem Zeitlimit (10 s)
    await page.getByText("CODE-1").waitFor();
    expect(asks.failed()).toBe(0);
    expect(await page.getByLabel("Provider").inputValue()).toBe("microsoft");
  });
});
