/**
 * Review #85, Runde 2: Befunde, die auf 5d23ab1 rot sind. „Mit Microsoft verbinden“ in der englischen Oberfläche:
 * Scheitert das Verbinden mit einem Grund ohne eigenen Satz (Microsoft lehnt den Gerätecode ab, kein Access-Token),
 * zeigt die Oberfläche `message` aus GET /settings/mail/microsoft, und die ist deutsch. Echte Oberfläche (selbst
 * gebaut), echter Server, nachgebauter Endpunkt von Microsoft, Chromium von Playwright. Kein Netz zu Microsoft.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import en from "../messages/en.json" with { type: "json" };
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const CLIENT_ID = "11111111-2222-3333-4444-555555555555";

type Reply = Record<string, unknown>;

/** Nachgebauter Endpunkt von Microsoft: Gerätecode, dann eine feste Antwort auf token */
function fakeMicrosoft(tokenReply: { body: Reply; status: number }) {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const reply = (value: Reply, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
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
    if (url.endsWith("/oauth2/v2.0/token")) return reply(tokenReply.body, tokenReply.status);
    throw new Error(`Unerwarteter Aufruf: ${url}`);
  }) as typeof fetch;
}

describe("Mit Microsoft verbinden in der englischen Oberfläche: Meldung nach dem Scheitern", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let browser: Browser;
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const t = await testDir("ms-review2-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
    await removeUi();
  });

  beforeEach(() => {
    stop = async () => {};
  });

  afterEach(async () => {
    await stop();
  });

  async function connectInEnglish(tokenReply: { body: Reply; status: number }) {
    const t = await testDir("ms-review2-ui");
    const app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      uiDir,
      deliveryIntervalMs: 0,
      fetch: fakeMicrosoft(tokenReply),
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
    await page.goto(`http://127.0.0.1:${server.port}/#settings/fetching`);
    await page.getByLabel("Provider").selectOption("microsoft");
    await page.getByLabel("Email address").fill("ich@firma.test");
    await page.getByLabel("Client ID (application ID)").fill(CLIENT_ID);
    await page.getByRole("button", { name: "Connect with Microsoft" }).click();
    // Der Stand wird alle zwei Sekunden abgefragt; danach steht die Meldung im Alarm
    const alert = page.getByRole("alert");
    await alert.waitFor();
    return (await alert.textContent()) ?? "";
  }

  it("Microsoft lehnt den Gerätecode ab (invalid_grant): sonst steht ein deutscher Satz in der englischen Oberfläche", async () => {
    const text = await connectInEnglish({
      body: { error: "invalid_grant", error_codes: [70000] },
      status: 400,
    });
    expect(text).not.toContain("Die Verbindung zu Microsoft gilt nicht mehr");
    expect(text).toContain(en.error_microsoft_reconnect);
  });

  it("Microsoft schickt kein Access-Token: sonst steht ein deutscher Satz in der englischen Oberfläche", async () => {
    const text = await connectInEnglish({ body: { token_type: "Bearer" }, status: 200 });
    expect(text).not.toContain("Microsoft hat kein Access-Token geschickt");
    expect(text).toContain(en.error_microsoft_no_token);
  });
});

describe("Mit Microsoft verbinden in der englischen Oberfläche: Testmail über das verbundene Konto", () => {
  it("Microsoft lehnt das Token beim Senden ab (535): sonst steht hinter dem englischen Satz ein deutscher", async () => {
    const { openDb } = await import("../src/server/db/index.ts");
    const { loadCipher } = await import("../src/server/secrets.ts");
    const { createService } = await import("../src/server/service.ts");
    const { sendMail } = await import("../src/server/smtp.ts");
    const { errorText } = await import("../src/ui/errors.ts");
    const { startSmtpServer } = await import("./smtp-server.ts");
    const { until } = await import("./helpers.ts");
    const t = await testDir("ms-review2-smtp");
    const db = openDb(`${t.dir}/abgeholt.db`);
    const smtp = await startSmtpServer();
    smtp.replies.auth = "535 5.7.3 Authentication unsuccessful";
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map(),
      cipher: await loadCipher(t.dir),
      now: () => new Date("2026-12-05T10:00:00Z"),
      fetch: fakeMicrosoft({
        body: {
          token_type: "Bearer",
          expires_in: 3600,
          access_token: "at-1",
          refresh_token: "rt-1",
        },
        status: 200,
      }),
      // Echter Versand per nodemailer, nur an den Testserver statt an Microsoft
      sendMail: (settings, mail) =>
        sendMail({ ...settings, host: "127.0.0.1", port: smtp.port }, mail, { plain: true }),
    });
    try {
      await service.startMicrosoft({ user: "ich@outlook.com", clientId: CLIENT_ID });
      await until(
        () => service.getMicrosoftStatus().status,
        (status) => status === "connected",
      );
      await service.saveSmtpSettings({ source: "mailbox" });
      const error = await service.testSmtp().catch((caught: unknown) => caught);
      const asApiError = Object.assign(
        new Error((error as Error).message),
        JSON.parse(JSON.stringify(error)),
      );
      const text = errorText(asApiError, "en");
      expect(text).not.toContain("Microsoft hat die Anmeldung zum Senden abgelehnt");
    } finally {
      await service.idle();
      await smtp.close();
      db.$client.close();
      await t.cleanup();
    }
  });
});

describe("Mit Microsoft verbinden: Postfach entfernt, während der Gerätecode noch geholt wird", () => {
  it("Postfach entfernt während der Anfrage nach dem Gerätecode: sonst kommt es nach der Bestätigung wieder", async () => {
    const { openDb } = await import("../src/server/db/index.ts");
    const { loadCipher } = await import("../src/server/secrets.ts");
    const { createService } = await import("../src/server/service.ts");
    const t = await testDir("ms-review2-start");
    const db = openDb(`${t.dir}/abgeholt.db`);
    let releaseCode = () => {};
    const codeHeld = new Promise<void>((r) => (releaseCode = r));
    let tokenCalls = 0;
    const inner = fakeMicrosoft({
      body: { token_type: "Bearer", expires_in: 3600, access_token: "at-1", refresh_token: "rt-1" },
      status: 200,
    });
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map(),
      cipher: await loadCipher(t.dir),
      now: () => new Date("2026-12-05T10:00:00Z"),
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith("/devicecode")) await codeHeld;
        else tokenCalls += 1;
        return inner(input, init);
      }) as typeof fetch,
    });
    try {
      const started = service.startMicrosoft({ user: "ich@outlook.com", clientId: CLIENT_ID });
      await new Promise((r) => setTimeout(r, 20));
      service.deleteMailSettings();
      releaseCode();
      await started.catch(() => {});
      // Zeit für einige Abfragen bei Microsoft (Intervall 0)
      await new Promise((r) => setTimeout(r, 300));
      await service.idle();
      expect(await service.getMailSettings()).toBeNull();
      expect(tokenCalls).toBe(0);
    } finally {
      service.cancelMicrosoft();
      await service.idle();
      db.$client.close();
      await t.cleanup();
    }
  });
});
