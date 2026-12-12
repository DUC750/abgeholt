/**
 * Nachprüfung 3 zu #84 (TDD-Review): Scheitert die Antwort (409, 500, Netz weg), darf die Oberfläche keinen falschen
 * Eindruck erwecken: keine Erfolgsmeldung in der Live-Region, die Fehlermeldung steht, und bei 500 oder Netz weg bleibt
 * die Frage stehen (nichts wurde freigegeben).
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

describe("Nachprüfung 3 #84 (TDD): Rückmeldung, wenn die Antwort scheitert", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("nachpruefung-3-84-error-feedback-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("nachpruefung-3-84-error-feedback");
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

  it("nach 409 keine Erfolgsmeldung in der Live-Region, die Fehlermeldung bleibt auch nach dem Neuladen stehen", async () => {
    const id = await heldAccount("Telekom", 1);
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    const page = await open();
    const send = page.getByRole("button", { name: "Senden", exact: true });
    await expect.poll(() => send.count(), POLL).toBe(1);
    app.service.releaseAccount(id, { send: false });
    await send.click();
    await expect.poll(() => send.count(), POLL).toBe(0);
    expect(await page.getByRole("alert").textContent()).toBe(
      "Die Frage zu diesem Konto ist schon beantwortet",
    );
    expect(await page.locator("p[role=status].text-success").textContent()).toBe("");
  });

  for (const fail of ["500", "Netz weg"] as const) {
    it(`bei ${fail} bleibt die Frage stehen, keine Erfolgsmeldung, die Fehlermeldung steht`, async () => {
      await heldAccount("Telekom", 2);
      await app.service.createWebhook({
        name: "Steuerberatung",
        url: "https://stb.example/upload",
      });
      const page = await open();
      await page.route("**/api/v1/accounts/*/release", (route) =>
        fail === "500"
          ? route.fulfill({
              status: 500,
              contentType: "application/json",
              body: JSON.stringify({ code: "internal", message: "Interner Fehler" }),
            })
          : route.abort("internetdisconnected"),
      );
      const send = page.getByRole("button", { name: "Senden", exact: true });
      await expect.poll(() => send.count(), POLL).toBe(1);
      await send.click();
      await expect.poll(() => page.getByRole("alert").count(), POLL).toBe(1);
      // Das Neuladen nach dem Fehler abwarten
      await page.waitForTimeout(1500);
      expect(await send.count()).toBe(1);
      expect(
        await page.getByText("2 Rechnungen von Telekom abgeholt", { exact: false }).count(),
      ).toBe(1);
      expect(await page.locator("p[role=status].text-success").textContent()).toBe("");
      expect(await app.service.listDeliveries({})).toHaveLength(0);
      expect(
        (await app.service.getAccount((await app.service.listAccounts())[0]!.id)).heldInvoices
          ?.count,
      ).toBe(2);
    });
  }
});
