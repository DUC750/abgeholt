/**
 * Nachprüfung 2 #84: Der sichtbare Fokus auf der Kontozeile nach einer Antwort (2c1b32c) muss rundum zu sehen sein.
 * Am Computer liegt die Spalte Name als stehende Spalte mit eigenem Hintergrund über dem linken Rand der Zeile.
 * Geprüft wird das gerenderte Bild: Pixel auf dem Rahmen links, rechts, oben und unten.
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

describe("Nachprüfung 2 #84: Fokusrahmen der Kontozeile", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("focus-ring-review-2-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("focus-ring-review-2");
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

  /** Neues Konto mit einem gescheiterten ersten Abruf, der eine Rechnung gespeichert hat */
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
        [`i-${id}`, id, `run-${id}`, `${name}-0`],
      );
    } finally {
      db.close();
    }
    return id;
  }

  async function open(theme: "light" | "dark"): Promise<Page> {
    const context = await browser.newContext({
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
      colorScheme: theme,
    });
    await context.addInitScript((t) => localStorage.setItem("abgeholt-theme", t), theme);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    return page;
  }

  /** Helligkeit (0–255) der Pixel je 1 px innerhalb der Mitte jeder Seite der fokussierten Zeile, dazu die Fläche innen */
  async function ringPixels(page: Page) {
    const box = await page.evaluate(() => {
      const r = (document.activeElement as HTMLElement).getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    const png = await page.screenshot({ type: "png" });
    return page.evaluate(
      async ({ data, box }) => {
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
            Math.round(x * scale),
            Math.round(y * scale),
            1,
            1,
          ).data;
          return Math.round((r + g + b) / 3);
        };
        const midX = box.x + box.w / 2;
        const midY = box.y + box.h / 2;
        return {
          left: at(box.x + 1, midY),
          right: at(box.x + box.w - 1.5, midY),
          top: at(midX, box.y + 1),
          bottom: at(midX, box.y + box.h - 1.5),
          inside: at(box.x + 8, midY),
        };
      },
      { data: png.toString("base64"), box },
    );
  }

  for (const theme of ["light", "dark"] as const) {
    it(`der Fokusrahmen nach „Senden“ mit der Tastatur ist auch am linken Rand zu sehen (${theme === "light" ? "hell" : "dunkel"}), nicht von der stehenden Spalte Name verdeckt`, async () => {
      await heldAccount("Telekom");
      await app.service.createWebhook({
        name: "Steuerberatung",
        url: "https://stb.example/upload",
      });
      const page = await open(theme);
      const send = page.getByRole("button", { name: "Senden", exact: true });
      await send.focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => send.count(), POLL).toBe(0);
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.tagName), POLL)
        .toBe("LI");
      const px = await ringPixels(page);
      // Rahmen in --foreground: hell fast schwarz, dunkel fast weiß; die Fläche innen ist der Hintergrund
      const isRing = (v: number) => (theme === "light" ? v < 60 : v > 195);
      expect({
        top: isRing(px.top),
        bottom: isRing(px.bottom),
        right: isRing(px.right),
        inside: isRing(px.inside),
      }).toEqual({ top: true, bottom: true, right: true, inside: false });
      expect({ left: isRing(px.left), value: px.left }).toMatchObject({ left: true });
    });
  }
});
