/**
 * Nachprüfung 6 zu #84 (Design): Seit 2080400 reicht die stehende Spalte Name über die volle Höhe der Kontozeile
 * (`md:-mb-3 md:pb-3`), bis an die Linie zwischen den Zeilen (divide-y, 1 px). Liegt die Liste auf einem halben Pixel
 * (etwa unter einer Zeile Rückmeldung oder einem Text mit krummer Höhe), deckt die Fläche der Spalte die Linie zu:
 * Unter der Spalte fehlt sie, rechts davon ist sie da. Auf main (8408476) endet die Spalte am Inhalt, die Linie ist
 * immer ganz. Gefordert: Die Linie zwischen den Zeilen ist unter der Spalte so zu sehen wie rechts davon.
 * Echte Oberfläche (im Test gebaut), echter Server, Chromium. Ziele erfunden.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const POLL = { timeout: 10_000 };

describe("Nachprüfung 6 #84 (Design): Linie zwischen den Kontozeilen unter der stehenden Spalte", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-6-84-divider-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-6-84-divider");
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

  it("die Linie zwischen den Zeilen ist unter der stehenden Spalte zu sehen, auch wenn die Liste auf einem halben Pixel liegt", async () => {
    const names = ["Gas", "Internet", "Strom", "Telekom", "Vodafone", "Wasser", "Zeitung"];
    for (const name of names) await app.service.createAccount({ recipeId: "cloudflare", name });
    // Genug Ziele, dass die Liste seitlich scrollt und die Spalte stehen bleibt
    for (let n = 1; n <= 7; n++)
      await app.service.createWebhook({
        name: `Ziel mit langem Namen ${n}`,
        url: `https://ziel-${n}.example/upload`,
      });
    const context = await browser.newContext({
      locale: "de-DE",
      viewport: { width: 1000, height: 900 },
      deviceScaleFactor: 1,
      colorScheme: "light",
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await expect.poll(() => page.locator("ul[aria-label] > li").count(), POLL).toBe(names.length);
    const rows = await page.evaluate(() => {
      // Ein halbes Pixel über der Liste, wie es eine Zeile Text mit krummer Höhe ergibt
      document.body.style.paddingTop = "0.5px";
      const lis = [...document.querySelectorAll("ul[aria-label] > li")] as HTMLElement[];
      const list = (lis[0] as HTMLElement).closest("ul")?.parentElement as HTMLElement;
      list.scrollLeft = list.scrollWidth;
      return lis.slice(0, -1).map((li) => {
        const r = li.getBoundingClientRect();
        const col = (li.firstElementChild as HTMLElement).getBoundingClientRect();
        return { bottom: r.bottom, inColumn: col.left + 20, besideColumn: col.right + 40 };
      });
    });
    await page.waitForTimeout(200);
    const png = await page.screenshot({ type: "png" });
    const lines = await page.evaluate(
      async ({ data, rows }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${data}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
        ctx.drawImage(img, 0, 0);
        /** Ist in Spalte x um die Unterkante der Zeile ein Pixel der Linie (nicht weiß) zu sehen? */
        const line = (x: number, bottom: number) => {
          for (let y = Math.floor(bottom) - 2; y <= Math.ceil(bottom) + 1; y++) {
            const [r = 255, g = 255, b = 255] = ctx.getImageData(Math.floor(x), y, 1, 1).data;
            if (r + g + b < 3 * 250) return true;
          }
          return false;
        };
        return rows.map((row) => ({
          inColumn: line(row.inColumn, row.bottom),
          besideColumn: line(row.besideColumn, row.bottom),
        }));
      },
      { data: png.toString("base64"), rows },
    );
    expect(
      lines.every((l) => l.besideColumn),
      "Linie rechts der Spalte zu sehen",
    ).toBe(true);
    expect(
      lines.filter((l) => !l.inColumn).length,
      "Zeilen, bei denen die Linie unter der stehenden Spalte fehlt",
    ).toBe(0);
  });
});
