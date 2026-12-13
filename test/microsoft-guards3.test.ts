/**
 * Review #85, Runde 4: fehlende Tests. Grün auf d88dcdf, rot, sobald die genannte Regel fehlt. Nachgebauter Endpunkt
 * von Microsoft, echter Server und selbst gebaute Oberfläche (Chromium von Playwright, englisch). Kein Netz zu
 * Microsoft, erfundene Werte.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import en from "../messages/en.json" with { type: "json" };
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService } from "../src/server/service.ts";
import { testDir, uiContext, until } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const STATUS_PATH = "/api/v1/settings/mail/microsoft";

type Reply = Record<string, unknown>;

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

describe("Stand des Verbindens nach dem Scheitern", () => {
  it("Microsoft lehnt mit unbekanntem Fehler ab: ohne `detail` im Stand fehlt Microsofts Antwort (Fehler und AADSTS-Code) in der Oberfläche", async () => {
    const t = await testDir("ms-guards3-detail");
    const db = openDb(`${t.dir}/abgeholt.db`);
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map(),
      cipher: await loadCipher(t.dir),
      now: () => new Date("2026-12-07T10:00:00Z"),
      fetch: fakeMicrosoft([{ error: "invalid_request", error_codes: [9002313] }]),
    });
    try {
      await service.startMicrosoft({ user: "ich@outlook.com", clientId: CLIENT_ID });
      await until(
        () => service.getMicrosoftStatus().status,
        (s) => s === "failed",
      );
      const status = service.getMicrosoftStatus();
      expect(status.messageCode).toBe("microsoft_refused");
      expect(status.detail).toBe("invalid_request (AADSTS9002313)");
    } finally {
      service.cancelMicrosoft();
      await service.idle();
      db.$client.close();
      await t.cleanup();
    }
  });
});

describe("Abfrage des Stands in der Oberfläche", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let browser: Browser;
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const t = await testDir("ms-guards3-ui-dist");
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

  it("abgebrochen, während eine Abfrage des Stands noch läuft: ohne zweite Prüfung nach der Antwort erscheint danach „abgelehnt“", async () => {
    const replies: Reply[] = [];
    const t = await testDir("ms-guards3-ui");
    const app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      uiDir,
      deliveryIntervalMs: 0,
      fetch: fakeMicrosoft(replies),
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
    let answered = () => {};
    const answeredPromise = new Promise<void>((r) => (answered = r));
    let release = () => {};
    const released = new Promise<void>((r) => (release = r));
    let first = true;
    // Gehalten wird die erste Abfrage nach dem Verbinden (die regelmäßige), nicht die beim Öffnen der Seite
    let connecting = false;
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith(STATUS_PATH)) connecting = true;
    });
    // Die erste Abfrage holt den Stand „declined“ vom Server, kommt aber erst nach dem Abbrechen an. Beides ist keine
    // Frage der Zeit: Sie fragt den Server, bis er „declined“ meldet, und hält die Antwort, bis die Oberfläche das
    // Abbrechen zeigt (#132)
    await page.route(`**${STATUS_PATH}`, async (route) => {
      if (route.request().method() !== "GET" || !connecting || !first) return route.continue();
      first = false;
      replies.push({ error: "authorization_declined" });
      let response = await route.fetch();
      while (((await response.json()) as { status: string }).status !== "declined") {
        await new Promise((r) => setTimeout(r, 100));
        response = await route.fetch();
      }
      answered();
      await released;
      await route.fulfill({ response }).catch(() => {});
    });
    await page.goto(`http://127.0.0.1:${server.port}/#settings/fetching`);
    await page.getByLabel("Provider").selectOption("microsoft");
    await page.getByLabel("Email address").fill("ich@firma.test");
    await page.getByLabel("Client ID (application ID)").fill(CLIENT_ID);
    await page.getByRole("button", { name: en.microsoft_connect }).click();
    await page.getByText("ABCD-1234").waitFor();
    await answeredPromise;
    await page.getByRole("button", { name: en.cancel, exact: true }).click();
    await page.getByText("ABCD-1234").waitFor({ state: "hidden" });
    // Jetzt kommt die späte Antwort an; danach drehen die Ereignisschleifen der Seite ein Stück, bis die App sie
    // verarbeitet hat (kein Zeitraum)
    const delivered = page.waitForEvent(
      "requestfinished",
      (r) => r.method() === "GET" && r.url().endsWith(STATUS_PATH),
    );
    release();
    await delivered;
    await page.evaluate(async () => {
      for (let i = 0; i < 50; i += 1) await new Promise((r) => setTimeout(r, 0));
    });
    expect(await page.textContent("body")).not.toContain(en.microsoft_declined);
  });
});
