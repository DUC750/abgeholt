/**
 * Nachprüfung 2 zu #84 (TDD-Review): Der sichtbare Fokusrahmen der Kontozeile nach einer Antwort (2c1b32c) liegt innen
 *. Dass er auch links zu sehen ist, prüft
 * held-invoices-focus-ring-review-2.test.ts.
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

describe("Nachprüfung 2 #84 (TDD): Fokusrahmen der Kontozeile", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-2-84-focus-ring-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-2-84-focus-ring");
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

  /** Neues Konto mit einem gescheiterten ersten Abruf, der `count` Rechnungen gespeichert hat */
  async function heldAccount(name: string, count: number) {
    const id = (await app.service.createAccount({ recipeId: "cloudflare", name })).id;
    await Bun.write(join(dataDir, "x.pdf"), "%PDF-1.4\n%%EOF\n");
    const db = new Database(join(dataDir, "abgeholt.db"));
    try {
      db.run(
        "INSERT INTO runs (id, account_id, recipe_id, recipe_version, status, since) VALUES (?, ?, 'cloudflare', '1.0.0', 'failed', '2026-01-01')",
        [`run-${id}`, id],
      );
      for (let n = 0; n < count; n++)
        db.run(
          "INSERT INTO invoices (id, recipe_id, account_id, run_id, invoice_id, date, kind, path, sha256, size) VALUES (?, 'cloudflare', ?, ?, ?, '2026-11-01', 'pdf', 'x.pdf', 'h', 1)",
          [`i-${id}-${n}`, id, `run-${id}`, `${name}-${n}`],
        );
    } finally {
      db.close();
    }
    return id;
  }

  async function open(locale = "de-DE"): Promise<Page> {
    const context = await browser.newContext({ locale, viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    return page;
  }

  it("der Fokusrahmen der Kontozeile liegt innen (in der Zeile und im sichtbaren Teil der Liste), damit ihn der Rand der Liste nicht abschneidet", async () => {
    await heldAccount("Telekom", 1);
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    const page = await open();
    const send = page.getByRole("button", { name: "Senden", exact: true });
    await send.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => send.count(), POLL).toBe(0);
    // Früher: outline-offset −2px an der Zeile. Jetzt zeichnet ein eigenes Element den Rahmen; geprüft wird, dass
    // es ganz in der Zeile und im sichtbaren Teil der Liste liegt
    const ring = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const frame = (el.querySelector("[data-focus-ring]") as HTMLElement).getBoundingClientRect();
      const row = el.getBoundingClientRect();
      const list = el.parentElement?.parentElement as HTMLElement;
      const box = list.getBoundingClientRect();
      const visibleLeft = box.left + list.clientLeft;
      const visibleRight = visibleLeft + list.clientWidth;
      return {
        tag: el.tagName,
        inRow:
          frame.left >= row.left &&
          frame.right <= row.right &&
          frame.top >= row.top &&
          frame.bottom <= row.bottom,
        inList: frame.left >= visibleLeft && frame.right <= visibleRight,
        drawn: frame.width > 0 && frame.height > 0,
      };
    });
    expect(ring).toEqual({ tag: "LI", inRow: true, inList: true, drawn: true });
  });
});
