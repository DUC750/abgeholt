/**
 * „Mit Microsoft verbinden“ in der Oberfläche (#85, zweite Prüfung): Fokus, Ansage, Kopieren, Abfrage des Stands,
 * Anbieterwechsel und „Erneut verbinden“. Echte Oberfläche (selbst gebaut), echter Server, nachgebauter Endpunkt von
 * Microsoft, Chromium von Playwright, englische Oberfläche. Kein Netz zu Microsoft, erfundene Werte.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import en from "../messages/en.json" with { type: "json" };
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const STATUS_PATH = "/api/v1/settings/mail/microsoft";

type Reply = Record<string, unknown>;

const HINT = en.mailbox_reconnect_hint.replace("{button}", en.microsoft_reconnect);

/** Nachgebauter Endpunkt von Microsoft: Gerätecode, dann die Antworten auf token der Reihe nach */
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

type ServerFetch = (request: globalThis.Request) => Response | Promise<Response>;

describe("Mit Microsoft verbinden in der Oberfläche", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let browser: Browser;
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const t = await testDir("ms-ui-dist");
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

  /** Server und englische Oberfläche, Microsoft gewählt, Adresse und Client-ID eingetragen */
  async function open(
    tokenReplies: Reply[],
    prepare?: (page: Page) => Promise<unknown>,
    wrapServer?: (inner: ServerFetch) => ServerFetch,
  ) {
    const t = await testDir("ms-ui");
    const app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      uiDir,
      deliveryIntervalMs: 0,
      fetch: fakeMicrosoft(tokenReplies),
    });
    const serve: ServerFetch = (request) => app.app.fetch(request);
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: wrapServer ? wrapServer(serve) : serve,
    });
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

  it('Adresse und Client-ID tragen spellcheck="false": mit {false} entfernt Solid 2 das Attribut, und die Felder zeigen rote Wellen', async () => {
    const { page } = await open([]);
    expect(await page.getByLabel("Email address").getAttribute("spellcheck")).toBe("false");
    expect(await page.getByLabel("Client ID (application ID)").getAttribute("spellcheck")).toBe(
      "false",
    );
  });

  it("nach „Verbinden“: ohne Fokus auf dem Code landet die Tastatur im Nichts", async () => {
    const { page } = await open([]);
    await connect(page);
    await page.getByText("ABCD-1234").waitFor();
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe(
      "ABCD-1234",
    );
    // Was Microsoft abfragt und wohin es geht, steht als Text da, nicht nur hinter dem Knopf
    expect(await page.textContent("body")).toContain("microsoft.com/devicelogin");
  });

  it("Ansage „Warte …“: ohne Live-Region von Anfang an liest ein Screenreader sie nicht vor", async () => {
    const { page } = await open([]);
    // Die Live-Region steht schon vor dem Verbinden im DOM, noch leer
    const region = page.locator("[data-microsoft-status]");
    expect(await region.getAttribute("role")).toBe("status");
    expect((await region.textContent())?.trim()).toBe("");
    await connect(page);
    await page.getByText(en.microsoft_waiting).waitFor();
    expect(await region.textContent()).toContain(en.microsoft_waiting);
  });

  it("Kopieren ohne Zwischenablage: sonst stünde „Kopiert“ da, obwohl nichts kopiert ist", async () => {
    const { page } = await open([], (p) =>
      p.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: () => Promise.reject(new Error("verweigert")) },
        });
      }),
    );
    await connect(page);
    const copy = await page.getByRole("button", { name: en.copy, exact: true }).elementHandle();
    await copy?.click();
    await page.waitForTimeout(200);
    expect(await copy?.getAttribute("aria-label")).toBe(en.copy);
  });

  it("langsame Antwort auf die Abfrage des Stands: ohne Schutz liefen mehrere Abfragen gleichzeitig", async () => {
    // Der Server hält jede Abfrage des Stands an, bis der Test sie freigibt, und merkt sich, wann sie eintrifft. Das
    // sind Ereignisse am Server, nicht die Zeit eines Handlers im Test. Die App bricht eine Abfrage nach 10 s ab und
    // darf danach neu fragen; eine zweite, die vor dem Ablauf (hier: weniger als 9 s nach der ersten) eintrifft, ist
    // ein Fehler (#132)
    const arrivals: number[] = [];
    let openGate = () => {};
    const gate = new Promise<void>((r) => (openGate = r));
    const { page } = await open([], undefined, (inner) => async (request) => {
      if (request.method === "GET" && new URL(request.url).pathname.endsWith(STATUS_PATH)) {
        arrivals.push(Date.now());
        await gate;
      }
      return inner(request);
    });
    await connect(page);
    // Beobachtungszeitraum für „es kommt keine zweite“; gezählt wird nach den Ankunftszeiten am Server
    await page.waitForTimeout(6500);
    openGate();
    expect(arrivals.length).toBeGreaterThan(0);
    const first = arrivals[0] ?? 0;
    expect(arrivals.filter((t) => t - first < 9000)).toHaveLength(1);
  });

  it("anderen Anbieter gewählt, während Microsoft wartet: sonst ginge das Verbinden im Hintergrund weiter", async () => {
    const { page, base } = await open([]);
    await connect(page);
    await page.getByText("ABCD-1234").waitFor();
    await page.getByLabel("Provider").selectOption("gmail");
    await page.waitForTimeout(300);
    const status = await (await page.request.get(`${base}${STATUS_PATH}`)).json();
    expect(status.status).toBe("idle");
  });

  it("Tabwechsel während des Verbindens: sonst speichert die Bestätigung nichts", async () => {
    const replies: Reply[] = [];
    const { page, base } = await open(replies);
    await connect(page);
    await page.getByText("ABCD-1234").waitFor();
    // Kurz zur Weitergabe, dann bestätigt die Person bei Microsoft
    await page.goto(`${base}/#settings/forwarding`);
    await page.waitForTimeout(300);
    replies.push({
      token_type: "Bearer",
      expires_in: 3600,
      access_token: "at-1",
      refresh_token: "rt-1",
    });
    await page.waitForTimeout(500);
    const mail = await (await page.request.get(`${base}/api/v1/settings/mail`)).json();
    expect(mail.data?.microsoft).toBeTruthy();
  });

  it("Verbindung gilt nicht mehr: ohne „Erneut verbinden“ im Alarm sieht man nicht, wie es weitergeht", async () => {
    // Verbunden mit einem Token, das sofort abläuft; die Erneuerung lehnt Microsoft ab
    const replies: Reply[] = [
      { token_type: "Bearer", expires_in: 0, access_token: "at-1", refresh_token: "rt-1" },
    ];
    const { page } = await open(replies);
    await connect(page);
    await page
      .getByText(en.microsoft_connected.replace("{user}", "ich@firma.test"))
      .first()
      .waitFor();
    // Ab jetzt lehnt Microsoft den Refresh-Token ab
    replies.push({ error: "invalid_grant", error_codes: [70000] });
    await page.getByRole("button", { name: en.mailbox_test }).click();
    // Die Oberfläche lädt nach dem gescheiterten Test neu und zeigt, dass die Verbindung nicht mehr gilt
    await page.getByText(en.microsoft_needs_reconnect).waitFor();
    const alert = page.getByRole("alert");
    await alert.getByRole("button", { name: en.microsoft_reconnect }).waitFor();
    // Ein roter Kasten, nicht zwei
    expect(await alert.count()).toBe(1);
    expect(await alert.textContent()).toContain(en.microsoft_needs_reconnect);
  });

  it("Verbindung gilt nicht mehr: am Handy steht es bei den Knöpfen; sonst steht es nur im Alarm außer Sicht", async () => {
    const replies: Reply[] = [
      { token_type: "Bearer", expires_in: 0, access_token: "at-1", refresh_token: "rt-1" },
    ];
    const { page } = await open(replies, (p) => p.setViewportSize({ width: 375, height: 667 }));
    await connect(page);
    await page
      .getByText(en.microsoft_connected.replace("{user}", "ich@firma.test"))
      .first()
      .waitFor();
    replies.push({ error: "invalid_grant", error_codes: [70000] });
    await page.getByRole("button", { name: en.mailbox_test }).click();
    await page.getByText(en.microsoft_needs_reconnect).waitFor();
    const form = page.locator("form").filter({ has: page.getByLabel("Provider") });
    const save = form.getByRole("button", { name: en.save });
    await save.scrollIntoViewIfNeeded();
    const hint = form.getByText(HINT);
    const box = await hint.boundingBox();
    const buttons = await save.boundingBox();
    if (!(box && buttons)) throw new Error("Maße fehlen");
    // Direkt über den Knöpfen und ohne Hochscrollen im Bild
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(buttons.y);
    expect(buttons.y - (box.y + box.height)).toBeLessThan(40);
  });

  /** Verbunden mit einem Token, das sofort abläuft; die Erneuerung beim Test beantwortet Microsoft mit `refusal` */
  async function failTest(refusal: Reply) {
    const replies: Reply[] = [
      { token_type: "Bearer", expires_in: 0, access_token: "at-1", refresh_token: "rt-1" },
    ];
    const { page } = await open(replies);
    await connect(page);
    await page
      .getByText(en.microsoft_connected.replace("{user}", "ich@firma.test"))
      .first()
      .waitFor();
    replies.push(refusal);
    const form = page.locator("form").filter({ has: page.getByLabel("Provider") });
    await form.getByRole("button", { name: en.mailbox_test }).click();
    return { page, form };
  }

  it("Testfehler mit Microsoft, dann IMAP-Anbieter gewählt: der Fehler ist weg (#131)", async () => {
    // „microsoft_refused“, nicht „Erneut verbinden“: der Fehler steht im roten Kasten des Formulars
    const { page, form } = await failTest({
      error: "temporarily_unavailable",
      error_codes: [90033],
    });
    await form.getByRole("alert").waitFor();
    await page.getByLabel("Provider").selectOption("gmail");
    await uiPoll(() => page.getByLabel("IMAP server").count()).toBe(1);
    await uiPoll(() => form.getByRole("alert").count()).toBe(0);
  });

  it("„Erneut verbinden“ läuft: der Hinweis verweist nicht mehr auf den ausgeblendeten Knopf (#131)", async () => {
    const { page, form } = await failTest({ error: "invalid_grant", error_codes: [70000] });
    await form.getByText(HINT).waitFor();
    await form.getByRole("button", { name: en.microsoft_reconnect }).click();
    await page.getByText("ABCD-1234").waitFor();
    await uiPoll(() => form.getByText(HINT).count()).toBe(0);
    // Abgebrochen ist der Knopf wieder da, und mit ihm der Hinweis
    await form.getByRole("button", { name: en.cancel }).click();
    await form.getByText(HINT).waitFor();
  });
});
