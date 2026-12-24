/**
 * #131: Ladebereiche haben eine Fehlergrenze. Ist der Server gestoppt und wechselt man die Seite, steht dort die
 * Meldung „nicht erreichbar“ statt dauerhaft „Lädt …“. Echte Oberfläche (im Test gebaut), echter Server, der mitten
 * im Test gestoppt wird, Chromium von Playwright.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const UNREACHABLE = "Abgeholt ist nicht erreichbar. Läuft das Programm noch?";

describe("Ladebereiche bei gestopptem Server (Oberfläche)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("loading-error-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("loading-error");
    cleanup = t.cleanup;
    app = await createApp({ dataDir: t.dir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  it.each([
    ["Rechnungen", "Konten"],
    ["Weitergabe", "Konten"],
    ["Rezepte", "Konten"],
    ["Einstellungen", "Konten"],
    ["Konten", "Rechnungen"],
  ])("Wechsel zu %s zeigt „nicht erreichbar“ statt „Lädt …“", async (target, start) => {
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/`);
    const nav = page.getByRole("navigation", { name: "Bereiche" });
    await nav.getByRole("button", { name: start }).click();
    await page.getByRole("heading", { level: 1, name: start }).waitFor();
    await page.waitForLoadState("networkidle");
    server.stop(true);
    await nav.getByRole("button", { name: target }).click();
    await page.getByRole("heading", { level: 1, name: target }).waitFor();
    await uiPoll(() => page.locator("body").textContent()).toContain(UNREACHABLE);
    await uiPoll(() => page.getByText("Lädt …").count()).toBe(0);
  });

  const messages = (page: Page) => page.getByRole("alert").filter({ hasText: UNREACHABLE });

  async function open(hash: string): Promise<Page> {
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#${hash}`);
    await page.waitForLoadState("networkidle");
    return page;
  }

  it("Einstellungen › Abrufen: Zeitplan und Postfach sagen es zusammen nur einmal", async () => {
    const page = await open("accounts");
    server.stop(true);
    const nav = page.getByRole("navigation", { name: "Bereiche" });
    await nav.getByRole("button", { name: "Einstellungen" }).click();
    await messages(page).first().waitFor();
    await uiPoll(() => page.getByText("Lädt …").count()).toBe(0);
    await uiPoll(() => messages(page).count()).toBe(1);
  });

  it("Dialog E-Mail-Ziel: die Meldung steht einmal, oben im Bild", async () => {
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
    const email = page.getByRole("dialog").getByRole("button", { name: /^E-Mail/ });
    await email.waitFor();
    server.stop(true);
    await email.click();
    const dialog = page.getByRole("dialog");
    await messages(page).first().waitFor();
    await uiPoll(() => dialog.getByText("Lädt …").count()).toBe(0);
    await uiPoll(() => messages(page).count()).toBe(1);
    const box = await messages(page).boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThan(page.viewportSize()?.height ?? 0);
  });

  it("Dialog „Ziel bearbeiten“ (E-Mail): die Meldung steht einmal, auch mit der Auswahl der Konten", async () => {
    await app.service.createWebhook({
      kind: "email",
      name: "Kanzlei",
      to: "belege@kanzlei.example",
      subject: "Rechnung",
    });
    const page = await open("forwarding");
    const edit = page.getByRole("button", { name: "Kanzlei bearbeiten" });
    await edit.waitFor();
    server.stop(true);
    await edit.click();
    const dialog = page.getByRole("dialog", { name: "Ziel bearbeiten" });
    await dialog.waitFor();
    await messages(page).first().waitFor();
    await uiPoll(() => dialog.getByText("Lädt …").count()).toBe(0);
    await uiPoll(() => messages(page).count()).toBe(1);
  });
  it.each([
    ["accounts", "de-DE", "Erneut versuchen"],
    ["invoices", "de-DE", "Erneut versuchen"],
    ["forwarding", "de-DE", "Erneut versuchen"],
    ["recipes", "de-DE", "Erneut versuchen"],
    ["settings/fetching", "de-DE", "Erneut versuchen"],
  ])(
    "%s: „Erneut versuchen“ lädt nach, sobald Abgeholt wieder da ist",
    async (hash, locale, label) => {
      const context = await uiContext(browser, { locale });
      const page = await context.newPage();
      await page.route("**/api/v1/**", (route) => route.abort("connectionrefused"));
      await page.goto(`http://127.0.0.1:${server.port}/#${hash}`);
      await messages(page).first().waitFor();
      // Je Seite ein Knopf; er lädt auch die Bereiche nach, die ihre Meldung nicht wiederholen
      const retry = page.getByRole("button", { name: label });
      await uiPoll(() => retry.count()).toBe(1);
      await page.unroute("**/api/v1/**");
      await retry.click();
      await uiPoll(() => messages(page).count()).toBe(0);
      await uiPoll(() => page.getByText(UNREACHABLE).count()).toBe(0);
      await uiPoll(() => page.getByText("Lädt …").count()).toBe(0);
      await uiPoll(() => page.getByRole("alert").count()).toBe(0);
    },
  );

  it("„Erneut versuchen“ bleibt stehen, solange Abgeholt fehlt", async () => {
    const page = await open("accounts");
    await page.route("**/api/v1/**", (route) => route.abort("connectionrefused"));
    await page
      .getByRole("navigation", { name: "Bereiche" })
      .getByRole("button", { name: "Rechnungen" })
      .click();
    const retry = page.getByRole("button", { name: "Erneut versuchen" });
    await retry.click();
    await messages(page).first().waitFor();
    await uiPoll(() => retry.count()).toBe(1);
  });
});
