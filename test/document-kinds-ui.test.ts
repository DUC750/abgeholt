/**
 * Dokumentenarten in der Oberfläche (#123): Filter und CSV-Vorschau auf Rechnungen, Arten im Ziel anlegen, ändern
 * und beim Entfernen mit offenen Zustellungen nachfragen. Echte Oberfläche, echter Server, Chromium.
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  documentKinds: [{ id: "payout", label: { de: "Auszahlung", en: "Payout" } }],
  async listInvoices() {
    return [];
  },
  async download() {
    return { bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF\n") };
  },
});

describe("Dokumentenarten in der Oberfläche (#123)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("document-kinds-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("document-kinds-ui");
    cleanup = t.cleanup;
    dataDir = t.dir;
    app = await createApp({
      dataDir,
      recipesDir: "recipes",
      recipes: { recipes: new Map([["beispiel", { recipe, readme: null }]]), errors: [] },
      uiDir,
      deliveryIntervalMs: 0,
    });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  async function open(hash: string, viewport = { width: 1400, height: 900 }): Promise<Page> {
    const context = await uiContext(browser, { locale: "de-DE", viewport });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#${hash}`);
    return page;
  }

  /** Konto und zwei Dokumente (Rechnung als PDF, Auszahlung als CSV) direkt in der Datenbank */
  async function seedDocuments() {
    const account = await app.service.createAccount({ recipeId: "beispiel", name: "Konto" });
    app.service.releaseAccount(account.id, { send: false });
    await Bun.write(join(dataDir, "r1.pdf"), "%PDF-1.4\n%%EOF\n");
    await Bun.write(join(dataDir, "p1.csv"), "Datum;Betrag\n2026-11-02;12,30\n");
    const db = new Database(join(dataDir, "abgeholt.db"), { strict: true });
    try {
      db.run(
        "INSERT INTO invoices (id, recipe_id, account_id, invoice_id, date, title, document_kind, kind, path, sha256, size) VALUES ('r1', 'beispiel', ?, 'R1', '2026-11-01', 'Rechnung', 'invoice', 'pdf', 'r1.pdf', 'h1', 1)",
        [account.id],
      );
      db.run(
        "INSERT INTO invoices (id, recipe_id, account_id, invoice_id, date, title, document_kind, kind, path, sha256, size) VALUES ('p1', 'beispiel', ?, 'P1', '2026-11-02', 'Auszahlung', 'payout', 'csv', 'p1.csv', 'h2', 1)",
        [account.id],
      );
    } finally {
      db.close();
    }
    return account.id;
  }

  it("Rechnungen: nach Art filtern, Auszahlung als CSV ohne Vorschau öffnen und herunterladen", async () => {
    await seedDocuments();
    const page = await open("invoices");
    const kind = page.getByLabel("Art");
    await uiPoll(() => kind.count()).toBe(1);
    await uiPoll(async () => {
      const options = await kind.locator("option").allTextContents();
      return options.includes("Auszahlung");
    });
    expect(await page.getByRole("button", { name: /Rechnung R1 herunterladen/ }).count()).toBe(1);
    await kind.selectOption("payout");
    await uiPoll(() =>
      page.getByRole("button", { name: /Auszahlung P1 herunterladen/ }).count(),
    ).toBe(1);
    expect(await page.getByRole("button", { name: /Rechnung R1 herunterladen/ }).count()).toBe(0);
    await page.getByRole("button", { name: "P1", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    expect(await dialog.textContent()).toContain(
      "Diese Datei lässt sich nicht in der Vorschau anzeigen. Bitte herunterladen.",
    );
    expect(await dialog.locator("iframe").count()).toBe(0);
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Herunterladen" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain(".csv");
  });

  /** Seite mit angehaltener Rezeptliste; `release` gibt `/api/v1/recipes` erst frei */
  async function openWithDelayedRecipes(hash: string, freeRequests = 0) {
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    await page.route("**/api/v1/recipes", async (route) => {
      calls++;
      if (calls <= freeRequests) {
        await route.continue();
        return;
      }
      await blocked;
      await route.continue();
    });
    await page.goto(`http://127.0.0.1:${server.port}/#${hash}`);
    return { page, context, release };
  }

  it("speichert beim neuen Ziel den Standard, auch wenn die Rezeptliste noch lädt", async () => {
    const { page, context, release } = await openWithDelayedRecipes("forwarding");
    try {
      await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
      await page.getByRole("button", { name: /Anderes Ziel \(Webhook\)/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Name").fill("Schnell");
      await dialog.getByLabel("URL").fill("https://schnell.example/upload");
      await dialog.getByRole("button", { name: "Speichern" }).click();
      await uiPoll(
        async () =>
          (await app.service.listWebhooks()).find((w) => w.name === "Schnell")?.documentKinds,
      ).toEqual(["invoice"]);
    } finally {
      release();
      await context.close();
    }
  });

  it("behält den Fokus auf der Rechnung, wenn die Rezeptliste nach dem Öffnen des Dialogs ankommt", async () => {
    const { page, context, release } = await openWithDelayedRecipes("forwarding");
    try {
      await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
      await page.getByRole("button", { name: /Anderes Ziel \(Webhook\)/ }).click();
      const dialog = page.getByRole("dialog");
      const invoiceBox = dialog.getByRole("checkbox", { name: "Rechnung", exact: true });
      await uiPoll(() => invoiceBox.count()).toBe(1);
      await invoiceBox.focus();
      release();
      await uiPoll(() =>
        dialog.getByRole("checkbox", { name: "Auszahlung", exact: true }).count(),
      ).toBe(1);
      expect(await page.evaluate(() => (document.activeElement as HTMLInputElement)?.value)).toBe(
        "invoice",
      );
    } finally {
      release();
      await context.close();
    }
  });

  it("behält die Arten beim Bearbeiten, auch wenn die Rezeptliste noch lädt", async () => {
    const hook = await app.service.createWebhook({
      name: "Archiv",
      url: "https://archiv.example/upload",
      documentKinds: ["invoice", "payout"],
    });
    const { page, context, release } = await openWithDelayedRecipes("forwarding", 1);
    try {
      await page.getByRole("button", { name: "Archiv bearbeiten" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Speichern" }).click();
      await uiPoll(async () => (await app.service.getWebhook(hook.id)).documentKinds).toEqual([
        "invoice",
        "payout",
      ]);
      await uiPoll(() => page.getByRole("dialog").count()).toBe(0);
    } finally {
      release();
      await context.close();
    }
  });

  it("Rechnungen und Weitergabe bleiben nutzbar, wenn die Rezeptliste nicht geladen werden kann", async () => {
    await seedDocuments();
    const hook = await app.service.createWebhook({
      name: "Archiv",
      url: "https://archiv.example/upload",
    });
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    await page.route("**/api/v1/recipes", (route) =>
      route.fulfill({ status: 500, contentType: "text/plain", body: "kaputt" }),
    );
    try {
      await page.goto(`http://127.0.0.1:${server.port}/#invoices`);
      await uiPoll(() =>
        page.getByRole("button", { name: /Rechnung R1 herunterladen/ }).count(),
      ).toBe(1);
      await page.goto(`http://127.0.0.1:${server.port}/#forwarding`);
      await uiPoll(() => page.getByRole("button", { name: "Archiv bearbeiten" }).count()).toBe(1);
      expect(hook.id).toBeTruthy();
    } finally {
      await context.close();
    }
  });

  it("Weitergabe: Arten beim Anlegen wählen, im Ziel sehen, ändern und beim Entfernen offener Zustellungen nachfragen", async () => {
    await seedDocuments();
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
    await page.getByRole("button", { name: /Anderes Ziel \(Webhook\)/ }).click();
    const dialog = page.getByRole("dialog");
    const payoutBox = dialog.getByRole("checkbox", { name: "Auszahlung", exact: true });
    await uiPoll(() => payoutBox.count()).toBe(1);
    expect(await dialog.getByRole("checkbox", { name: "Rechnung", exact: true }).isChecked()).toBe(
      true,
    );
    expect(await payoutBox.isChecked()).toBe(false);
    await dialog.getByLabel("Name").fill("Archiv");
    await dialog.getByLabel("URL").fill("https://archiv.example/upload");
    await payoutBox.focus();
    await page.keyboard.press("Space");
    expect(await payoutBox.isChecked()).toBe(true);
    expect(await page.evaluate(() => (document.activeElement as HTMLInputElement)?.value)).toBe(
      "payout",
    );
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await uiPoll(() => page.getByRole("button", { name: "Archiv bearbeiten" }).count()).toBe(1);
    await uiPoll(async () =>
      ((await page.locator("body").textContent()) ?? "").includes("Arten: Rechnung"),
    );
    const hook = (await app.service.listWebhooks()).find((w) => w.name === "Archiv")!;
    expect(hook.documentKinds).toEqual(["invoice", "payout"]);
    expect(await page.locator("body").textContent()).toContain("Arten: Rechnung, Auszahlung");

    // Offene Zustellung einer Auszahlung: Beim Abwählen der Art fragt der Server nach
    const db = new Database(join(dataDir, "abgeholt.db"), { strict: true });
    db.run(
      "INSERT INTO deliveries (id, webhook_id, invoice_id, status, attempts, next_attempt_at) VALUES ('d1', ?, 'p1', 'pending', 1, '2099-01-01T00:00:00.000Z')",
      [hook.id],
    );
    db.close();

    await page.getByRole("button", { name: "Archiv bearbeiten" }).click();
    const edit = page.getByRole("dialog");
    await edit.getByRole("checkbox", { name: "Auszahlung", exact: true }).uncheck();
    await edit.getByRole("button", { name: "Speichern" }).click();
    const confirm = page.getByRole("dialog", { name: "Offene Zustellungen verwerfen?" });
    await confirm.waitFor();
    expect(await confirm.textContent()).toContain("Eine Zustellung an „Archiv“");
    await confirm.getByRole("button", { name: "Abbrechen" }).click();
    await uiPoll(() => confirm.count()).toBe(0);
    await uiPoll(() =>
      page.evaluate(() => (document.activeElement as HTMLElement)?.textContent),
    ).toBe("Speichern");
    await edit.getByRole("button", { name: "Speichern" }).click();
    await confirm.waitFor();
    await confirm.getByRole("button", { name: "Verwerfen" }).click();
    await uiPoll(async () => (await app.service.getWebhook(hook.id)).documentKinds).toEqual([
      "invoice",
    ]);
  });
});
