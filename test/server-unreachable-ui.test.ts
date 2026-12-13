/**
 * Server nicht erreichbar (#131) in der Oberfläche: Bricht der Aufruf an die API mit einem Netzwerkfehler ab (hier
 * `route.abort()`, wie bei beendetem Programm), steht in der Meldung der Satz in der Sprache der Oberfläche, nicht
 * „Failed to fetch“. Ein Fehler des Servers (HTTP 500) bleibt wie er ist. Echte Oberfläche (im Test gebaut), echter
 * Server, Chromium von Playwright.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Server nicht erreichbar in der Oberfläche (#131)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("server-unreachable-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("server-unreachable");
    cleanup = t.cleanup;
    app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      targetsDir: "targets",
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

  /** Seite „KI-Assistenten und API“; der Schalter „Zugang erlauben“ ruft PUT auf, das der Test abfängt */
  async function openAccess(locale: string): Promise<Page> {
    const context = await uiContext(browser, { locale });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#settings/ai`);
    return page;
  }

  const toggle = (page: Page, name: RegExp) => page.getByRole("checkbox", { name });

  it.each([
    [
      "de-DE",
      /Zugang mit API-Tokens erlauben/,
      "Abgeholt ist nicht erreichbar. Läuft das Programm noch?",
    ],
    ["en-US", /Allow access with API tokens/, "Abgeholt cannot be reached. Is it still running?"],
  ])(
    "zeigt bei abgebrochenem Aufruf (%s) den Satz statt „Failed to fetch“",
    async (locale, name, sentence) => {
      const page = await openAccess(locale);
      await toggle(page, name).waitFor();
      await page.route("**/api/v1/**", (route) =>
        route.request().method() === "GET" ? route.fallback() : route.abort("connectionrefused"),
      );
      await toggle(page, name).click();
      await uiPoll(() => page.locator("body").textContent()).toContain(sentence);
      expect(await page.locator("body").textContent()).not.toMatch(/Failed to fetch/i);
    },
  );

  it("lässt einen Fehler des Servers (HTTP 500) unverändert", async () => {
    const page = await openAccess("en-US");
    const name = /Allow access with API tokens/;
    await toggle(page, name).waitFor();
    await page.route("**/api/v1/**", (route) =>
      route.request().method() === "GET"
        ? route.fallback()
        : route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { message: "Kaputt am Server" } }),
          }),
    );
    await toggle(page, name).click();
    await uiPoll(() => page.locator("body").textContent()).toContain("Kaputt am Server");
    expect(await page.locator("body").textContent()).not.toContain("cannot be reached");
  });
});
