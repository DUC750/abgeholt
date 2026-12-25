/**
 * #131, #204: Konten und Einstellungen laufen auch im Entwicklungsmodus (Solid wirft dort, wenn ein Komponentenrumpf
 * ein Signal schreibt oder einen noch ladenden Wert liest). Echter Entwicklungsserver von Vite mit der Konfiguration des Projekts, echter Server dahinter, Chromium
 * von Playwright. Ohne das Paraglide-Plugin wie in ui-build.ts: die Meldungen erzeugt `bun run generate`.
 */
import { type Browser, chromium, type Page } from "playwright";
import {
  createServer,
  loadConfigFromFile,
  type Plugin,
  type ProxyOptions,
  type ViteDevServer,
} from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";

describe("Konten und Einstellungen im Entwicklungsmodus (Oberfläche)", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let vite: ViteDevServer;
  let browser: Browser;
  let cleanup: () => Promise<void>;
  let url: string;

  beforeAll(async () => {
    const t = await testDir("accounts-dev");
    cleanup = t.cleanup;
    app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    const loaded = await loadConfigFromFile(
      { command: "serve", mode: "development" },
      "vite.config.ts",
    );
    if (!loaded) throw new Error("vite.config.ts fehlt");
    const plugins = (loaded.config.plugins ?? []).flat(10) as Plugin[];
    vite = await createServer({
      ...loaded.config,
      configFile: false,
      logLevel: "error",
      plugins: plugins.filter((p) => p && !p.name.includes("paraglide")),
      server: {
        port: 0,
        host: "127.0.0.1",
        // Der Proxy des Projekts, nur mit dem Server des Tests als Ziel
        proxy: {
          "/api": {
            ...(loaded.config.server?.proxy?.["/api"] as ProxyOptions),
            target: `http://127.0.0.1:${server.port}`,
          },
        },
      },
    });
    await vite.listen();
    url = vite.resolvedUrls?.local[0] ?? "";
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
    await vite.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  /** `errors`: Ausnahmen der Seite und Diagnosen von Solid zu untracked gelesenen Werten */
  async function open(hash: string): Promise<{ page: Page; errors: string[] }> {
    const context = await uiContext(browser, { locale: "de-DE" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      // Bei STRICT_READ nur die Formulare der Einstellungen; andere Seiten warnen noch
      if (
        /^\[PENDING_ASYNC_UNTRACKED/.test(message.text()) ||
        /^\[STRICT_READ_UNTRACKED\].*<(ScheduleForm|MailboxForm|AccessContent)>/.test(
          message.text(),
        )
      )
        errors.push(message.text());
    });
    await page.goto(`${url}${hash}`);
    return { page, errors };
  }

  it("öffnet die Seite ohne Fehler", async () => {
    const { page, errors } = await open("#accounts");
    await page.getByRole("button", { name: "Konto anlegen" }).first().waitFor();
    await page.getByText("Lädt …").waitFor({ state: "detached" });
    expect(errors).toEqual([]);
  });

  it("„Konto anlegen“ aus dem Katalog öffnet das Formular mit dem Rezept", async () => {
    const { page, errors } = await open("#recipes");
    await page.getByRole("button", { name: /^Cloudflare/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Konto anlegen" }).click();
    const dialog = page.getByRole("dialog", { name: "Konto anlegen" });
    await dialog.waitFor();
    // Der Wert der Auswahl, nicht der Text des Dialogs: der enthält jedes Rezept als Option
    const select = dialog.getByLabel("Rezept", { exact: true });
    await uiPoll(() => select.inputValue()).toBe("cloudflare");
    expect(errors).toEqual([]);
  });

  it.each([
    ["fetching", ["Speichern", "Postfach entfernen"]],
    ["forwarding", ["Speichern"]],
    ["ai", ["Token anlegen"]],
  ])("Einstellungen, Tab „%s“: keine Fehlerkästen", async (tab, buttons) => {
    await app.service.saveMailSettings({
      host: "imap.beispiel.example",
      port: 993,
      user: "post@beispiel.example",
      password: "geheim",
      folder: "INBOX",
    });
    const { page, errors } = await open(`#settings/${tab}`);
    for (const name of buttons) await page.getByRole("button", { name }).first().waitFor();
    await page.getByText("Lädt …").first().waitFor({ state: "detached" });
    expect(await page.getByRole("alert").allInnerTexts()).toEqual([]);
    expect(errors).toEqual([]);
    if (tab !== "fetching") return;
    expect(await page.getByLabel("IMAP-Server").inputValue()).toBe("imap.beispiel.example");
    expect(await page.getByLabel("Port").inputValue()).toBe("993");
  });

  it("Zeitplan: zeigt den gespeicherten Stand und behält ihn nach dem Speichern", async () => {
    await app.service.saveSchedule({ enabled: false, time: "06:15" });
    const { page, errors } = await open("#settings/fetching");
    const enabled = page.getByRole("checkbox", { name: "Täglich alle Konten abrufen" });
    const time = page.getByLabel("Uhrzeit");
    await uiPoll(() => time.inputValue()).toBe("06:15");
    expect(await enabled.isChecked()).toBe(false);
    await enabled.check();
    await time.fill("08:45");
    await page.getByRole("button", { name: "Speichern" }).first().click();
    await page.getByRole("status").filter({ hasText: "Gespeichert" }).waitFor();
    expect(await enabled.isChecked()).toBe(true);
    expect(await time.inputValue()).toBe("08:45");
    expect(errors).toEqual([]);
  });
});
