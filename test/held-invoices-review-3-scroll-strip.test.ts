/**
 * Nachprüfung 3 zu #84 (TDD-Review): Die stehende Spalte Name der Kontozeile steht seit 134be32 2 px vom linken Rand
 * der Liste ab (Platz für den Fokusrahmen). Beim waagerechten Scrollen darf in diesem Streifen nichts von den
 * vorbeiziehenden Spalten durchscheinen: Er soll aussehen wie die stehende Spalte daneben.
 * Echte Oberfläche (im Test gebaut), echter Server, Chromium von Playwright. Ziele erfunden (.example).
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const POLL = { timeout: 10_000 };

describe("Nachprüfung 3 #84 (TDD): stehende Spalte Name beim waagerechten Scrollen", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-3-84-scroll-strip-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-3-84-scroll-strip");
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
   * Je Zeile der Liste: wie viele Pixel im Streifen ganz links (1–2 px innerhalb des Rahmens der Liste) deutlich
   * anders aussehen als die stehende Spalte 8 px weiter rechts auf derselben Höhe
   */
  async function stripDiff(page: Page) {
    const geo = await page.evaluate(() => {
      const ul = document.querySelector("ul[aria-label]") as HTMLElement;
      const panel = ul.parentElement as HTMLElement;
      const p = panel.getBoundingClientRect();
      const u = ul.getBoundingClientRect();
      return { left: p.left + panel.clientLeft, top: u.top, bottom: u.bottom };
    });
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
        let differing = 0;
        for (let y = Math.ceil(geo.top) + 1; y < Math.floor(geo.bottom) - 1; y += 0.5) {
          const ref = at(geo.left + 8, y);
          for (const x of [geo.left + 0.25, geo.left + 1.25])
            if (Math.abs(at(x, y) - ref) > 40) differing++;
        }
        return differing;
      },
      { data: png.toString("base64"), geo },
    );
  }

  it("im Streifen links neben der stehenden Spalte scheint beim Scrollen nichts von den anderen Spalten durch", async () => {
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
    const max = await page.evaluate(() => {
      const panel = document.querySelector("ul[aria-label]")?.parentElement as HTMLElement;
      return panel.scrollWidth - panel.clientWidth;
    });
    expect(max, "die Liste scrollt waagerecht").toBeGreaterThan(200);
    const found: Record<number, number> = {};
    for (let scroll = 0; scroll <= max; scroll += 7) {
      await page.evaluate((s) => {
        const panel = document.querySelector("ul[aria-label]")?.parentElement as HTMLElement;
        panel.scrollLeft = s;
      }, scroll);
      const d = await stripDiff(page);
      if (d > 0) found[scroll] = d;
    }
    expect(found).toEqual({});
  });
});
