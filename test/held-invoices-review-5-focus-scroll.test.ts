/**
 * Nachprüfung 5 zu #84 (Design): Seit 65be4bd zeichnet die stehende Spalte Name den Fokusrahmen der Kontozeile
 * links, oben und (ohne Frage) unten selbst nach, weil sie ihn beim waagerechten Scrollen zudeckt. Steht die Frage
 * unter der Zeile, endet die stehende Spalte über deren Fläche. Gefordert: Fokusrahmen auf allen vier Seiten
 * geschlossen, auch an den Ecken beim waagerechten Scrollen, mit und ohne Frage unter der Zeile.
 * Echte Oberfläche (im Test gebaut), echter Server, Chromium von Playwright. Ziele erfunden (.example).
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const POLL = { timeout: 10_000 };

describe("Nachprüfung 5 #84 (Design): Fokusrahmen der Kontozeile beim waagerechten Scrollen", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-5-84-focus-scroll-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-5-84-focus-scroll");
    cleanup = t.cleanup;
    dataDir = t.dir;
    app = await createApp({ dataDir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  /** Neues Konto mit einem gescheiterten ersten Abruf, der eine Rechnung gespeichert hat: Die Frage steht */
  async function heldAccount(name: string) {
    const id = (await app.service.createAccount({ recipeId: "cloudflare", name })).id;
    await Bun.write(join(dataDir, "x.pdf"), "%PDF-1.4\n%%EOF\n");
    const db = new Database(join(dataDir, "abgeholt.db"));
    try {
      db.run(
        "INSERT INTO runs (id, account_id, recipe_id, recipe_version, status, since) VALUES (?, ?, 'cloudflare', '1.0.0', 'failed', '2026-01-01')",
        [`run-${id}`, id],
      );
      db.run(
        "INSERT INTO invoices (id, recipe_id, account_id, run_id, invoice_id, date, kind, path, sha256, size) VALUES (?, 'cloudflare', ?, ?, ?, '2026-11-01', 'pdf', 'x.pdf', 'h', 1)",
        [`i-${id}`, id, `run-${id}`, `${name}-1`],
      );
    } finally {
      db.close();
    }
    return id;
  }

  /**
   * Pixel auf dem Fokusrahmen der fokussierten Zeile, die hell sind (kein Rahmen), je Seite: links 1 px innerhalb
   * des Rahmens der Liste über die Höhe der Zeile, oben und unten 1 px innerhalb der Zeile auf den ersten 200 px
   * der Liste (dort liegt die stehende Spalte).
   */
  async function lightOnRing(page: Page, rowId: string) {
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
        const light = (x: number, y: number) => {
          const [r = 0, g = 0, b = 0] = ctx.getImageData(
            Math.floor(x * scale),
            Math.floor(y * scale),
            1,
            1,
          ).data;
          return (r + g + b) / 3 > 128 ? 1 : 0;
        };
        let left = 0;
        for (let y = Math.ceil(geo.top) + 0.5; y < Math.floor(geo.bottom); y += 1)
          left += light(geo.left + 1, y);
        let top = 0;
        let bottom = 0;
        for (let x = geo.left + 1.5; x < geo.left + 200; x += 1) {
          top += light(x, geo.top + 1);
          bottom += light(x, geo.bottom - 1);
        }
        return { left, top, bottom };
      },
      { data: png.toString("base64"), geo },
    );
  }

  async function focusedScrolled(rowIndex: number) {
    const context = await browser.newContext({
      locale: "de-DE",
      viewport: { width: 1100, height: 900 },
      colorScheme: "light",
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    await expect.poll(() => page.locator("ul[aria-label] > li").count(), POLL).toBe(2);
    await expect.poll(() => page.locator("p[id^=held-]").count(), POLL).toBe(1);
    // Mit der Tastatur unterwegs, dann geht der Fokus auf die Zeile wie nach einer Antwort auf die Frage
    await page.keyboard.press("Tab");
    const rowId = await page.evaluate((i) => {
      const li = document.querySelectorAll("ul[aria-label] > li")[i] as HTMLElement;
      li.focus();
      return li.id;
    }, rowIndex);
    expect(await page.evaluate(() => document.activeElement?.matches(":focus-visible"))).toBe(true);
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
    return { page, rowId };
  }

  async function setup() {
    // Erste Zeile mit Frage (Name „A…“ steht vorn), zweite ohne
    await heldAccount("A-Telekom Deutschland Geschäftskunden");
    await app.service.createAccount({ recipeId: "cloudflare", name: "B-Vodafone Kabel" });
    for (let n = 1; n <= 8; n++)
      await app.service.createWebhook({
        name: `Ziel ${n}`,
        url: `https://ziel${n}.example/upload`,
      });
  }

  it("mit der Frage unter der Zeile bleibt der Fokusrahmen beim waagerechten Scrollen links über die ganze Höhe und an der unteren Ecke geschlossen", async () => {
    await setup();
    const { page, rowId } = await focusedScrolled(0);
    expect(await page.locator(`#${rowId} p[id^=held-]`).count(), "Zeile mit Frage").toBe(1);
    const ring = await lightOnRing(page, rowId);
    expect(ring, "helle Pixel auf dem Fokusrahmen beim Scrollen").toEqual({
      left: 0,
      top: 0,
      bottom: 0,
    });
  });

  it("ohne Frage bleibt der Fokusrahmen beim waagerechten Scrollen oben und unten über der stehenden Spalte geschlossen", async () => {
    await setup();
    const { page, rowId } = await focusedScrolled(1);
    expect(await page.locator(`#${rowId} p[id^=held-]`).count(), "Zeile ohne Frage").toBe(0);
    const ring = await lightOnRing(page, rowId);
    expect(ring, "helle Pixel auf dem Fokusrahmen beim Scrollen").toEqual({
      left: 0,
      top: 0,
      bottom: 0,
    });
  });
});
