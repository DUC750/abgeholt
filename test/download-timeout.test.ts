/**
 * Wartezeit für `ctx.download` (#133): wartet `{ timeoutMs }` (Standard 30 Sekunden, höchstens 5 Minuten);
 * ungültige Werte gelten als 30 Sekunden. Ohne Browser und ohne echtes Warten: Die Seite ist ein Stellvertreter, bei
 * dem der Download nach einer gedachten Zeit kommt und der wie Playwright nach der übergebenen Frist aufgibt.
 */
import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vitest";
import { defineBrowserRecipe } from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

const recipe = defineBrowserRecipe({
  id: "download-de",
  name: "Download",
  version: "1.0.0",
  loginUrl: "https://abgeholt.invalid/login",
  async isLoggedIn() {
    return true;
  },
  async listInvoices() {
    return [];
  },
  async download() {
    throw new Error("nicht gebraucht");
  },
});

/**
 * Seite, bei der der Download nach `arrivesAfterMs` (gedacht) kommt. Wie bei Playwright gibt `waitForEvent` nach
 * `timeout` auf; 0 hieße dort „ohne Frist“.
 */
function pageWithDownloadAfter(arrivesAfterMs: number) {
  const timeouts: (number | undefined)[] = [];
  const page = {
    async waitForEvent(_event: "download", options?: { timeout?: number }) {
      const timeout = options?.timeout;
      timeouts.push(timeout);
      if (timeout !== 0 && (timeout === undefined || arrivesAfterMs > timeout))
        throw new Error(`Timeout ${timeout}ms exceeded while waiting for event "download"`);
      return {
        suggestedFilename: () => "rechnung.pdf",
        async createReadStream() {
          return (async function* () {
            yield Buffer.from("%PDF-1.4\n%%EOF\n");
          })();
        },
      };
    },
  };
  const ctx = browserContext(
    baseContext(recipe, { secrets: {} }),
    page as unknown as Page,
    {} as BrowserContext,
  );
  return { ctx, timeouts };
}

const click = async () => {};

describe("Wartezeit für ctx.download", () => {
  it("ohne Angabe 30 Sekunden: ein Download nach 31 Sekunden scheitert wie bisher, sonst änderte sich das Verhalten bestehender Rezepte", async () => {
    const { ctx, timeouts } = pageWithDownloadAfter(31_000);
    await expect(ctx.download(click)).rejects.toThrow(/Timeout/);
    expect(timeouts).toEqual([30_000]);
  });

  it("ein Download nach 2 Minuten gelingt mit passender Wartezeit, sonst scheitern Portale, die die Datei erst erzeugen", async () => {
    const { ctx, timeouts } = pageWithDownloadAfter(120_000);
    const file = await ctx.download(click, { timeoutMs: 150_000 });
    expect(file.filename).toBe("rechnung.pdf");
    expect(new TextDecoder().decode(file.bytes)).toBe("%PDF-1.4\n%%EOF\n");
    expect(timeouts).toEqual([150_000]);
  });

  it("eine kürzere gültige Wartezeit gilt wie angegeben, sonst wartet ein Rezept länger als gewollt", async () => {
    const { ctx, timeouts } = pageWithDownloadAfter(5_000);
    await ctx.download(click, { timeoutMs: 10_000 });
    expect(timeouts).toEqual([10_000]);
  });

  it("über 5 Minuten wird auf 5 Minuten begrenzt, sonst hält ein Rezept den Abruf beliebig lange auf", async () => {
    const { ctx, timeouts } = pageWithDownloadAfter(6 * 60_000);
    await expect(ctx.download(click, { timeoutMs: 60 * 60_000 })).rejects.toThrow(/Timeout/);
    expect(timeouts).toEqual([5 * 60_000]);
  });

  it.each([
    ["0", 0],
    ["negativ", -1000],
    ["NaN", Number.NaN],
    ["unendlich", Number.POSITIVE_INFINITY],
    ["Text", "60000" as unknown as number],
  ])(
    "ungültig (%s) gilt als 30 Sekunden, sonst wartet der Download unbegrenzt oder gar nicht",
    async (_name, timeoutMs) => {
      const { ctx, timeouts } = pageWithDownloadAfter(31_000);
      await expect(ctx.download(click, { timeoutMs })).rejects.toThrow(/Timeout/);
      expect(timeouts).toEqual([30_000]);
    },
  );
});
