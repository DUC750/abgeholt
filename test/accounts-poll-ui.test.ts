/**
 * Kontenliste und Nachfragen im Hintergrund: Abrufe aus Zeitplan, API oder MCP tauchen in der offenen Liste auf, und
 * eine gescheiterte Nachfrage lässt offene Dialoge modal. Echte Oberfläche (im Test gebaut), echter Server, Chromium.
 */
import { type Browser, chromium, type Page, type Route } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

/** Antwort von GET /accounts, in der jedes Konto auf einen Code wartet */
const waiting = async (route: Route) => {
  const response = await route.fetch();
  const body = (await response.json()) as { data: { lastRun: unknown }[] };
  for (const a of body.data)
    a.lastRun = {
      id: "r1",
      status: "waiting",
      startedAt: "2026-12-01T00:00:00.000Z",
      finishedAt: null,
      found: 0,
      downloaded: 0,
      skipped: 0,
      errors: [],
      log: [],
      prompt: { id: "p1", kind: "code", label: "Code aus der E-Mail" },
    };
  await route.fulfill({ response, json: body });
};

describe("Kontenliste und Nachfragen im Hintergrund", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;
  let page: Page;

  beforeAll(async () => {
    const t = await testDir("accounts-poll-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("accounts-poll");
    cleanup = t.cleanup;
    app = await createApp({ dataDir: t.dir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    await app.service.createAccount({ recipeId: "cloudflare", name: "Wolke" });
    browser = await chromium.launch();
    const context = await uiContext(browser, { locale: "de-DE" });
    context.setDefaultTimeout(20_000);
    page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await page.getByText("noch nicht abgerufen").waitFor();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  const dialog = () => page.getByRole("dialog", { name: "Wolke: Eingabe nötig" });

  it("ein Abruf von außen (Zeitplan, API, MCP) fragt auch in der offenen Liste nach dem Code", async () => {
    await page.route("**/api/v1/accounts", waiting);
    await dialog().waitFor({ timeout: 20_000 });
  });

  it("eine gescheiterte Nachfrage lässt den Code-Dialog modal und die Eingabe stehen", async () => {
    await page.route("**/api/v1/accounts", waiting);
    await page.reload();
    const code = dialog().getByLabel("Code aus der E-Mail");
    await code.fill("1234");
    const failed = page.waitForEvent("requestfailed");
    await page.route("**/api/v1/accounts", (route) => route.abort("connectionrefused"), {
      times: 1,
    });
    await failed;
    await page.waitForResponse((r) => r.url().endsWith("/api/v1/accounts"));
    await page.waitForTimeout(300);
    expect(await page.locator("dialog[open]:modal").count()).toBe(1);
    expect(await code.inputValue()).toBe("1234");
    expect(await page.getByRole("alert").count()).toBe(0);
  });

  it("eine gescheiterte Nachfrage lässt das offene Formular modal und die Eingabe stehen", async () => {
    // Ein offenes Login-Fenster: die Liste fragt jede Sekunde nach
    await page.route("**/api/v1/accounts", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { data: { login: unknown }[] };
      for (const a of body.data) a.login = { status: "open", message: null };
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    await page.getByRole("button", { name: "Konto anlegen" }).first().click();
    const name = page.getByRole("dialog").getByLabel("Name", { exact: true });
    await name.fill("Zweites");
    const failed = page.waitForEvent("requestfailed");
    await page.route("**/api/v1/accounts", (route) => route.abort("connectionrefused"), {
      times: 1,
    });
    await failed;
    await page.waitForResponse((r) => r.url().endsWith("/api/v1/accounts"));
    await page.waitForTimeout(300);
    expect(await page.locator("dialog[open]:modal").count()).toBe(1);
    expect(await name.inputValue()).toBe("Zweites");
  });

  it("ein aus der Seite genommener und wieder eingehängter Dialog ist wieder modal", async () => {
    await page.getByRole("button", { name: "Konto anlegen" }).first().click();
    await page.getByRole("dialog").waitFor();
    // So macht es eine Fehlergrenze: Der Knoten bleibt derselbe, verlässt aber kurz die Seite
    await page.evaluate(() => {
      const element = document.querySelector("dialog");
      const parent = element?.parentNode;
      element?.remove();
      if (element) parent?.append(element);
    });
    await uiPoll(() => page.locator("dialog[open]:modal").count()).toBe(1);
    // Und er ist dabei nicht „geschlossen“ worden
    await page.waitForTimeout(300);
    expect(await page.getByRole("dialog").count()).toBe(1);
  });
});
