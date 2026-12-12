/**
 * Nachprüfung 5 zu #84 (Gegenprobe): „Senden“, wenn beim Klick kein eingeschaltetes Ziel das Konto mehr bekommt,
 * lehnt der Server mit 409 `release_no_target` ab (e5739fa). Die Oberfläche soll genau diese Meldung zeigen, in der
 * Sprache der Oberfläche: nichts gesendet, die Frage erscheint wieder. Bisher prüft kein Test den Text; mit einem
 * falschen Text (etwa „schon beantwortet“) blieb alles grün.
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

describe("Nachprüfung 5 #84 (Gegenprobe): Meldung bei „Senden“ ohne Ziel", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-5-84-no-target-text-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-5-84-no-target-text");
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

  for (const [locale, button, text] of [
    ["de-DE", "Senden", "Kein Ziel mehr eingeschaltet, nichts gesendet."],
    ["en-US", "Send", "No destination is enabled any more, nothing was sent."],
  ] as const)
    it(`„Senden“ ohne Ziel beim Klick zeigt die Meldung „nichts gesendet, die Frage kommt wieder“ (${locale}), nicht irgendeinen Fehler`, async () => {
      await heldAccount("Telekom", 1);
      const hook = await app.service.createWebhook({
        name: "Steuerberatung",
        url: "https://stb.example/upload",
      });
      const page = await open(locale);
      const send = page.getByRole("button", { name: button, exact: true });
      await expect.poll(() => send.count(), POLL).toBe(1);
      await app.service.updateWebhook(hook.id, { enabled: false });
      await send.click();
      await expect.poll(() => page.getByRole("alert").count(), POLL).toBe(1);
      expect(await page.getByRole("alert").textContent()).toContain(text);
      // Neu geladen: Ohne Ziel ist die Frage weg
      await expect.poll(() => send.count(), POLL).toBe(0);
    });
});
