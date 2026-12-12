/**
 * Die Frage nach dem ersten Abruf (#84) in der Oberfläche: Nach „Senden“ oder „Nicht senden“ verschwindet die Fläche
 * samt dem gedrückten Knopf. Der Fokus geht dann auf die Zeile des Kontos, und die Live-Region sagt, was geschah.
 * Echte Oberfläche (im Test gebaut), echter Server, Chromium von Playwright. Ziele erfunden (.example).
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

/** Unter Last (volle Suite, Chromium) braucht die Antwort länger als die Vorgabe von expect.poll (1 s) */
const POLL = { timeout: 10_000 };

describe("Nachprüfung #84 (TDD): Frage in der Oberfläche", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-84-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-84-ui");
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
    // Die Datei, die eine Zustellung nach „Senden“ liest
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

  async function open(locale = "de-DE", viewport = { width: 1400, height: 900 }): Promise<Page> {
    const context = await browser.newContext({ locale, viewport });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    return page;
  }

  const focused = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement;
      return { tag: el?.tagName ?? "", text: el?.textContent ?? "" };
    });

  it("„an N Ziele gesendet“ zählt die Ziele, nicht die Rechnungen (3 Rechnungen, 2 Ziele)", async () => {
    await heldAccount("Telekom", 3);
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    await app.service.createWebhook({ name: "Buchhaltung", url: "https://bh.example/upload" });
    const page = await open();
    await page.getByRole("button", { name: "Senden", exact: true }).click();
    await expect
      .poll(() => page.getByRole("status").textContent(), POLL)
      .toBe("Telekom: an 2 Ziele gesendet.");
    expect(await app.service.listDeliveries({})).toHaveLength(6);
  });

  it("der Fokus bleibt auf der Kontozeile, auch nachdem die Liste neu geladen ist und die Fläche verschwunden ist (Englisch)", async () => {
    await heldAccount("Telekom", 1);
    await app.service.createWebhook({ name: "Tax", url: "https://stb.example/upload" });
    const page = await open("en-US");
    const send = page.getByRole("button", { name: "Send", exact: true });
    await send.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => send.count(), POLL).toBe(0);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    expect(await page.getByRole("status").textContent()).toBe("Telekom: sent to 1 destination.");
    const active = await focused(page);
    expect(active.tag).toBe("LI");
    expect(active.text).toContain("Telekom");
  });

  it("auf dem Handy: nach „Nicht senden“ Fokus auf der Kontozeile, auch nach dem Neuladen der Liste", async () => {
    await heldAccount("Vodafone", 2);
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    const page = await open("de-DE", { width: 390, height: 844 });
    const keep = page.getByRole("button", { name: "Nicht senden, nur künftige" });
    await keep.click();
    await expect.poll(() => keep.count(), POLL).toBe(0);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    expect(await page.getByRole("status").textContent()).toBe(
      "Vodafone ist freigegeben: Künftige Rechnungen gehen raus.",
    );
    const active = await focused(page);
    expect(active.tag).toBe("LI");
    expect(active.text).toContain("Vodafone");
  });
});
