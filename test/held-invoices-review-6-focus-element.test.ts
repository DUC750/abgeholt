/**
 * Nachprüfung 6 zu #84 (Gegenprobe Fokusrahmen, 0deb55d): Der Rahmen ist ein eigenes, absolut über der ganzen Zeile
 * liegendes Element. (1) Er darf keine Klicks schlucken, solange er sichtbar ist: Nach einer Antwort mit der
 * Tastatur trifft ein Mausklick auf einen Knopf der Zeile den Knopf. (2) Er ist auch auf dem Handy zu sehen (vorher
 * zeigte die outline der Zeile ihn dort). Echte Oberfläche (im Test gebaut), echter Server, Chromium. Ziele erfunden.
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const POLL = { timeout: 10_000 };

describe("Nachprüfung 6 #84 (Gegenprobe): Fokusrahmen als eigenes Element", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-6-84-focus-element-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-6-84-focus-element");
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

  /** Antwort „Nicht senden“ mit der Tastatur: danach steht der Fokus sichtbar auf der Zeile */
  async function answeredWithKeyboard(viewport: { width: number; height: number }): Promise<Page> {
    await heldAccount("Telekom");
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    const context = await browser.newContext({ locale: "de-DE", viewport, colorScheme: "light" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    const keep = page.getByRole("button", { name: "Nicht senden, nur künftige" });
    await keep.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => keep.count(), POLL).toBe(0);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.matches("li:focus-visible")), POLL)
      .toBe(true);
    return page;
  }

  it("ein Mausklick auf einen Knopf der Zeile trifft den Knopf, auch solange der Fokusrahmen der Zeile zu sehen ist", async () => {
    const page = await answeredWithKeyboard({ width: 1400, height: 900 });
    const log = page.getByRole("button", { name: "Protokoll von Telekom" });
    const box = await log.boundingBox();
    if (!box) throw new Error("Knopf Protokoll nicht zu sehen");
    // Echter Mausklick an die Stelle des Knopfs (ohne Prüfung von Playwright, was obenauf liegt)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => page.locator("dialog[open]").count(), POLL).toBe(1);
  });

  it("auf dem Handy zeigt die Kontozeile nach einer Antwort mit der Tastatur den Fokusrahmen, 2 px in der Vordergrundfarbe, in der Zeile", async () => {
    const page = await answeredWithKeyboard({ width: 390, height: 844 });
    const ring = await page.evaluate(() => {
      const li = document.activeElement as HTMLElement;
      const frame = li.querySelector("[data-focus-ring]") as HTMLElement;
      const r = frame.getBoundingClientRect();
      const row = li.getBoundingClientRect();
      const style = getComputedStyle(frame);
      const probe = document.createElement("span");
      probe.style.color = "var(--foreground)";
      document.body.append(probe);
      const foreground = getComputedStyle(probe).color;
      probe.remove();
      return {
        drawn: frame.getClientRects().length > 0 && r.width > 0 && r.height > 0,
        width: style.borderLeftWidth,
        style: style.borderLeftStyle,
        foreground: style.borderLeftColor === foreground,
        inRow: r.left >= row.left && r.right <= row.right && r.top >= row.top,
      };
    });
    expect(ring).toEqual({
      drawn: true,
      width: "2px",
      style: "solid",
      foreground: true,
      inRow: true,
    });
  });
});
