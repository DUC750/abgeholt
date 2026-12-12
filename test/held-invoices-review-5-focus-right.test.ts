/**
 * Nachprüfung 5 zu #84 (Design): Ist die Kontozeile breiter als die Liste (viele Ziele), schneidet der Rahmen der
 * Liste den Fokusrahmen der Zeile rechts ab: Beim Scrollen (und schon ohne) fehlt der rechte Rand, solange nicht bis
 * zum Ende gescrollt ist. Gefordert: Fokusrahmen auf allen vier Seiten geschlossen, auch beim waagerechten Scrollen.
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

describe("Nachprüfung 5 #84 (Design): rechter Fokusrand der Kontozeile, wenn sie breiter ist als die Liste", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-5-84-focus-right-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-5-84-focus-right");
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

  /** Helle Pixel (kein Rahmen) am rechten Rand der Liste, 1 px innerhalb ihres Rahmens, über die Höhe der Zeile */
  async function lightOnRightEdge(page: Page, rowId: string) {
    const geo = await page.evaluate((id) => {
      const ul = document.querySelector("ul[aria-label]") as HTMLElement;
      const panel = ul.parentElement as HTMLElement;
      const p = panel.getBoundingClientRect();
      const r = (document.getElementById(id) as HTMLElement).getBoundingClientRect();
      return {
        right: p.left + panel.clientLeft + panel.clientWidth,
        top: r.top,
        bottom: r.bottom,
        overflow: panel.scrollWidth > panel.clientWidth,
      };
    }, rowId);
    const png = await page.screenshot({ type: "png" });
    const light = await page.evaluate(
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
        let n = 0;
        for (let y = Math.ceil(geo.top) + 0.5; y < Math.floor(geo.bottom); y += 1) {
          const [r = 0, g = 0, b = 0] = ctx.getImageData(
            Math.floor((geo.right - 1) * scale),
            Math.floor(y * scale),
            1,
            1,
          ).data;
          if ((r + g + b) / 3 > 128) n++;
        }
        return n;
      },
      { data: png.toString("base64"), geo },
    );
    return { overflow: geo.overflow, light };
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

  for (const [index, label] of [
    [0, "mit Frage"],
    [1, "ohne Frage"],
  ] as const)
    it(`der Fokusrahmen einer Zeile ${label}, die breiter ist als die Liste, ist beim waagerechten Scrollen auch rechts geschlossen`, async () => {
      await setup();
      const { page, rowId } = await focusedScrolled(index);
      expect(await lightOnRightEdge(page, rowId), "helle Pixel am rechten Rand").toEqual({
        overflow: true,
        light: 0,
      });
    });
});
