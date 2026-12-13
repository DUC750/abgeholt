/**
 * Auswahl „Rezept“ im Dialog „Konto anlegen“: die Rezepte stehen alphabetisch nach Namen, unabhängig vom Land (wie auf
 * der Seite „Rezepte“). Ohne die Regel stünden zuerst alle deutschen Rezepte, dann alle globalen. Vorausgewählt ist das
 * erste Rezept dieser Liste. Echte Oberfläche (im Test gebaut), echter Server, Chromium von Playwright.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Konto anlegen: Rezepte alphabetisch (Oberfläche)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("konto-rezepte-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("konto-rezepte");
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

  it("Auswahl „Rezept“ ist nach Namen sortiert, auch über Länder hinweg; ohne die Regel stünden alle deutschen Rezepte vor allen globalen", async () => {
    // Land je Kennung aus dem Katalog: deutsch ist `de`, global `null`
    const country = new Map(app.service.listRecipes().map((r) => [r.id, r.country]));
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1000, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await page.getByRole("button", { name: "Konto anlegen" }).click();

    const select = page.getByLabel("Rezept");
    await select.waitFor();
    const options = await select
      .locator("option")
      .evaluateAll((list) =>
        list.map((o) => ({ value: (o as HTMLOptionElement).value, label: o.textContent ?? "" })),
      );
    // Die Anzeige ist „Name (Art)“; der Name steht vor der Klammer
    const names = options.map((o) => o.label.replace(/\s\([^()]*\)$/, ""));

    // Sortiert wie die Seite „Rezepte“ (localeCompare nach Namen)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));

    // Deutsche und globale Rezepte sind gemischt: ein globales steht vor einem deutschen
    const isGerman = (value: string) => country.get(value) === "de";
    const germanIndexes = options.flatMap((o, i) => (isGerman(o.value) ? [i] : []));
    const globalIndexes = options.flatMap((o, i) => (isGerman(o.value) ? [] : [i]));
    expect(germanIndexes.length).toBeGreaterThan(0);
    expect(globalIndexes.length).toBeGreaterThan(0);
    expect(Math.min(...globalIndexes)).toBeLessThan(Math.max(...germanIndexes));

    // Vorausgewählt ist das erste Rezept der sortierten Liste, und das Namensfeld folgt ihm
    expect(await select.inputValue()).toBe(options[0]?.value);
    expect(await page.getByLabel("Name", { exact: true }).inputValue()).toBe(names[0]);

    await context.close();
  });
});
