/**
 * Rechnungen: Zeitraum und Suche fragen den Server, finden also auch, was jenseits der 500 geladenen liegt (#204).
 * Echte Oberfläche (im Test gebaut), echter Server, Chromium.
 */
import { readFile } from "node:fs/promises";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { insertInvoices } from "./invoice-rows.ts";
import { buildUi } from "./ui-build.ts";
import { readZip } from "./zip-reader.ts";

describe("Rechnungen filtern in der Oberfläche", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;
  let page: Page;
  let dataDir: string;

  beforeAll(async () => {
    const t = await testDir("invoice-filter-ui");
    cleanup = t.cleanup;
    dataDir = t.dir;
    const uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
    app = await createApp({
      dataDir: t.dir,
      recipesDir: "recipes",
      uiDir,
      deliveryIntervalMs: 0,
    });
    insertInvoices(t.dir, [
      ...Array.from({ length: 510 }, (_, n) => ({ id: `neu-${n}`, date: "2026-05-01" })),
      { id: "ALT-2024", date: "2024-03-15", total: 4200 },
    ]);
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#invoices`);
  });

  afterAll(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  const summary = async () =>
    ((await page.locator("p[aria-live]").textContent()) ?? "").replaceAll(/\s/g, " ");
  const old = () => page.getByRole("button", { name: "ALT-2024", exact: true });
  const period = () => page.getByLabel("Zeitraum");

  it("ohne Filter zählt und summiert die Kopfzeile alle, die Liste zeigt die neuesten 500", async () => {
    await uiPoll(summary).toBe("511 Rechnungen · 552,00 € · in der Liste die neuesten 500");
  });

  it("ein Jahr zeigt auch, was beim Öffnen nicht geladen war", async () => {
    await period().selectOption("2024");
    await uiPoll(summary).toBe("1 Rechnung · 42,00 €");
    await uiPoll(() => old().count()).toBe(1);
    // Die Auswahl behält alle Jahre und Monate
    expect(await period().locator("option").allInnerTexts()).toEqual([
      "Gesamter Zeitraum",
      "2026",
      "2024",
      "Mai 2026",
      "März 2024",
      "Eigener Zeitraum",
    ]);
  });

  it("eigener Zeitraum mit Von und Bis", async () => {
    await period().selectOption("custom");
    await page.getByLabel("Von").fill("2024-03-15");
    await page.getByLabel("Bis").fill("2024-03-15");
    await uiPoll(summary).toBe("1 Rechnung · 42,00 €");
    await page.getByLabel("Von").fill("2024-03-16");
    await uiPoll(() => page.getByText("Keine Übereinstimmung mit Suche und Filter.").count()).toBe(
      1,
    );
    await period().selectOption("");
    await uiPoll(() => page.getByLabel("Von").count()).toBe(0);
  });

  it("die Suche findet auch ältere, Zeichen für Zeichen getippt", async () => {
    await page.getByLabel("Suchen").pressSequentially("alt-2024", { delay: 5 });
    await uiPoll(summary).toBe("1 Rechnung · 42,00 €");
    expect(await page.getByLabel("Suchen").inputValue()).toBe("alt-2024");
  });

  it("„Als ZIP exportieren“ lädt, was der Filter zeigt", async () => {
    await page.reload();
    await period().selectOption("2024");
    await uiPoll(summary).toBe("1 Rechnung · 42,00 €");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Als ZIP exportieren" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("abgeholt_2024-01-01_2024-12-31.zip");
    const zip = readZip(new Uint8Array(await readFile(await file.path())));
    // Die Datei zur Zeile gibt es in diesem Test nicht: nur die CSV, mit der einen Rechnung
    const csv = new TextDecoder().decode(zip.get("rechnungen.csv"));
    expect(csv.trim().split("\r\n")).toHaveLength(2);
    expect(csv).toContain('"ALT-2024"');
  });

  it("ohne passende Rechnung gibt es nichts zu exportieren", async () => {
    await page.getByLabel("Suchen").fill("gibt es nicht");
    const button = page.getByRole("button", { name: "Als ZIP exportieren" });
    await uiPoll(() => button.isDisabled()).toBe(true);
  });

  it("ein Jahr mit fünf Ziffern im Datumsfeld wirft die Ansicht nicht weg", async () => {
    await page.reload();
    await period().selectOption("custom");
    // Chromium lässt im Jahresfeld bis zu sechs Ziffern tippen
    await page.getByLabel("Von").fill("20244-03-15");
    await page.getByLabel("Bis").fill("2024-03-15");
    await uiPoll(summary).toBe("1 Rechnung · 42,00 €");
    expect(await page.getByLabel("Von").count()).toBe(1);
  });

  it("ein abgelehnter Export bleibt in der App und sagt warum", async () => {
    insertInvoices(dataDir, [{ id: "riesig", date: "2019-01-01", size: 2 ** 32 }]);
    await page.reload();
    await period().selectOption("2019");
    await uiPoll(summary).toBe("1 Rechnung · 1,00 €");
    await page.getByRole("button", { name: "Als ZIP exportieren" }).click();
    await uiPoll(() => page.getByText("Zu viel für ein ZIP").count()).toBe(1);
    expect(new URL(page.url()).hash).toBe("#invoices");
  });

  it("die Absage verschwindet, sobald ein anderer Filter gilt", async () => {
    await period().selectOption("2024");
    await uiPoll(summary).toBe("1 Rechnung · 42,00 €");
    await uiPoll(() => page.getByText("Zu viel für ein ZIP").count()).toBe(0);
  });
});
