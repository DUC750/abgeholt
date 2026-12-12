/**
 * Nachprüfung 4 zu #84 (Design): Seit 2128b49 zeichnet die stehende Spalte Name den linken Fokusrahmen der Kontozeile
 * selbst nach (Schatten innen), weil sie ihn beim waagerechten Scrollen zudeckt. Die Spalte ist aber nur so hoch wie
 * der Inhalt der Zeile, nicht wie die Zeile samt Innenabstand. Beim Scrollen fehlt der linke Rand darum oben und
 * unten, die Ecken des Rahmens sind offen. Gefordert: Fokusrahmen auf allen vier Seiten sichtbar, auch beim Scrollen.
 * Echte Oberfläche (im Test gebaut), echter Server, Chromium von Playwright. Ziele erfunden (.example).
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const POLL = { timeout: 10_000 };

describe("Nachprüfung 4 #84 (Design): linker Fokusrahmen der Kontozeile beim waagerechten Scrollen", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-4-84-focus-corners-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-4-84-focus-corners");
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

  /**
   * Höhe (in CSS-Pixeln) der fokussierten Zeile, auf der der linke Rand der Liste (1 px innerhalb ihres Rahmens) nicht
   * dunkel ist, also kein Fokusrahmen zu sehen ist. Hell, also misst die Spalte die Farbe des Rahmens (foreground).
   */
  async function gapsOnLeftEdge(page: Page, rowId: string) {
    const geo = await page.evaluate((id) => {
      const ul = document.querySelector("ul[aria-label]") as HTMLElement;
      const panel = ul.parentElement as HTMLElement;
      const p = panel.getBoundingClientRect();
      const r = (document.getElementById(id) as HTMLElement).getBoundingClientRect();
      return { left: p.left + panel.clientLeft, top: r.top, bottom: r.bottom };
    }, rowId);
    const png = await page.screenshot({ type: "png" });
    return page.evaluate(
      async ({ data, geo }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${data}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
        ctx.drawImage(img, 0, 0);
        const scale = img.width / window.innerWidth;
        const at = (x: number, y: number) => {
          const [r = 0, g = 0, b = 0] = ctx.getImageData(
            Math.floor(x * scale),
            Math.floor(y * scale),
            1,
            1,
          ).data;
          return (r + g + b) / 3;
        };
        let light = 0;
        let dark = 0;
        for (let y = Math.ceil(geo.top) + 0.5; y < Math.floor(geo.bottom); y += 1) {
          if (at(geo.left + 1, y) > 128) light++;
          else dark++;
        }
        return { light, dark };
      },
      { data: png.toString("base64"), geo },
    );
  }

  it("der linke Fokusrand reicht beim waagerechten Scrollen über die ganze Höhe der Zeile, damit der Rahmen an den Ecken geschlossen bleibt", async () => {
    for (const name of ["Telekom Deutschland Geschäftskunden", "Vodafone Kabel Rechnungsportal"])
      await app.service.createAccount({ recipeId: "cloudflare", name });
    for (let n = 1; n <= 8; n++)
      await app.service.createWebhook({
        name: `Ziel ${n}`,
        url: `https://ziel${n}.example/upload`,
      });
    const context = await browser.newContext({
      locale: "de-DE",
      viewport: { width: 1100, height: 900 },
      colorScheme: "light",
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await expect.poll(() => page.locator("ul[aria-label] > li").count(), POLL).toBe(2);
    // Mit der Tastatur unterwegs, dann geht der Fokus auf die Zeile wie nach einer Antwort auf die Frage
    await page.keyboard.press("Tab");
    const rowId = await page.evaluate(() => {
      const li = document.querySelector("ul[aria-label] > li") as HTMLElement;
      li.focus();
      return li.id;
    });
    expect(await page.evaluate(() => document.activeElement?.matches(":focus-visible"))).toBe(true);

    // Gegenprobe ohne Scrollen: Der Rand der Zeile selbst ist über die ganze Höhe zu sehen
    const still = await gapsOnLeftEdge(page, rowId);
    expect(still.dark, "Fokusrahmen links ohne Scrollen").toBeGreaterThan(40);
    expect(still.light, "ohne Scrollen geschlossen").toBe(0);

    await page.evaluate(() => {
      const panel = document.querySelector("ul[aria-label]")?.parentElement as HTMLElement;
      panel.scrollLeft = 120;
    });
    await expect
      .poll(() =>
        page.evaluate(
          () => (document.querySelector("ul[aria-label]") as HTMLElement).parentElement?.scrollLeft,
        ),
      )
      .toBe(120);
    const scrolled = await gapsOnLeftEdge(page, rowId);
    expect(scrolled.dark, "der Rand der stehenden Spalte ist zu sehen").toBeGreaterThan(20);
    expect(scrolled.light, "Pixelzeilen der Zeile ohne linken Fokusrand beim Scrollen").toBe(0);
  });
});
