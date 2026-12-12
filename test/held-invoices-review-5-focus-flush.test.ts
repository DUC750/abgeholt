/**
 * Nachprüfung 5 zu #84 (Design): Seit 65be4bd zeichnet die stehende Spalte Name den unteren Fokusrand der Kontozeile
 * selbst nach (Schatten innen). Sie endet aber am Innenabstand der Zeile, die Linie zwischen den Zeilen (divide-y,
 * 1 px) liegt darunter; der Fokusrahmen der Zeile (outline, -2 px) sitzt in dieser Linie. Unter der stehenden Spalte
 * ist der untere Rand darum 3 px dick, rechts davon 2 px: eine Stufe am Ende der Spalte, auch ohne Scrollen.
 * Gefordert: kein Streifen, Rahmen bündig. Echte Oberfläche (im Test gebaut), echter Server, Chromium. Ziele erfunden.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const POLL = { timeout: 10_000 };

describe("Nachprüfung 5 #84 (Design): unterer Fokusrand der Kontozeile bündig", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-5-84-focus-flush-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-5-84-focus-flush");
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

  it("der untere Fokusrand ist unter der stehenden Spalte so dick wie rechts davon, damit keine Stufe am Ende der Spalte entsteht", async () => {
    // Zwei Konten ohne Frage: Die erste Zeile hat die Linie zur nächsten unter sich
    for (const name of ["A-Telekom Deutschland", "B-Vodafone Kabel"])
      await app.service.createAccount({ recipeId: "cloudflare", name });
    await app.service.createWebhook({ name: "Ziel", url: "https://ziel.example/upload" });
    const context = await browser.newContext({
      locale: "de-DE",
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: "light",
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await expect.poll(() => page.locator("ul[aria-label] > li").count(), POLL).toBe(2);
    // Mit der Tastatur unterwegs, dann geht der Fokus auf die Zeile wie nach einer Antwort auf die Frage
    await page.keyboard.press("Tab");
    const geo = await page.evaluate(() => {
      const li = document.querySelector("ul[aria-label] > li") as HTMLElement;
      li.focus();
      const r = li.getBoundingClientRect();
      const col = (li.firstElementChild as HTMLElement).getBoundingClientRect();
      return { bottom: r.bottom, inColumn: col.left + 40, besideColumn: col.right + 40 };
    });
    expect(await page.evaluate(() => document.activeElement?.matches(":focus-visible"))).toBe(true);
    const png = await page.screenshot({ type: "png" });
    const thickness = await page.evaluate(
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
        /** Dunkle Gerätepixel in der Spalte x über die letzten 6 CSS-px der Zeile */
        const dark = (x: number) => {
          let n = 0;
          for (
            let y = Math.floor((geo.bottom - 6) * scale);
            y < Math.ceil(geo.bottom * scale);
            y++
          ) {
            const [r = 0, g = 0, b = 0] = ctx.getImageData(Math.floor(x * scale), y, 1, 1).data;
            if ((r + g + b) / 3 < 100) n++;
          }
          return n / scale;
        };
        return { inColumn: dark(geo.inColumn), besideColumn: dark(geo.besideColumn) };
      },
      { data: png.toString("base64"), geo },
    );
    expect(thickness.besideColumn, "Fokusrand rechts der Spalte zu sehen").toBeGreaterThan(0);
    expect(thickness.inColumn, "Dicke des unteren Fokusrands in CSS-px").toBe(
      thickness.besideColumn,
    );
  });
});
