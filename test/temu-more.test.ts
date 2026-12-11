/**
 * Rezept temu-de: Ältere Bestellungen lädt erst ein Klick auf „Mehr“ unter der Liste, Scrollen nicht. Der Klick darf
 * nur diesen Knopf treffen, nie ein anderes „Mehr“ der Seite (Kopfmenü, Menü einer Bestellung, Fußzeile, Formular,
 * verstecktes Menü). Die erfundene Seite steht in `temu-fake.ts` und hat all das.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOrders } from "../recipes/de/temu/recipe.ts";
import { fakeOrder, fetchInvoices, list, openFakeOrders, orderDay, sn } from "./temu-fake.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const clicks = (page: Page) =>
  page.evaluate(() => ({
    more: (window as unknown as { moreClicks: number }).moreClicks,
    other: (window as unknown as { otherClicks: number }).otherClicks,
  }));

const threePages = {
  "1": list([fakeOrder(1), fakeOrder(2)], true),
  "2": list([fakeOrder(3), fakeOrder(4)], true),
  "3": list([fakeOrder(5), fakeOrder(6)], false),
};
const noMore = /Knopf „Mehr“ zum Nachladen fehlt oder lässt sich nicht klicken/;

describe("Rezept temu-de: Nachladen über den Knopf „Mehr“", () => {
  it.each(["button", "div"] as const)(
    "lädt als %s alle Seiten bis since und klickt kein anderes „Mehr“",
    async (moreAs) => {
      const page = await openFakeOrders(browser, {
        responses: threePages,
        onLoad: ["1"],
        onMore: [["2"], ["3"]],
        moreAs,
      });
      const { ids } = await fetchInvoices(page);
      expect(ids).toEqual(sn(1, 2, 3, 4, 5, 6));
      expect(await clicks(page)).toEqual({ more: 2, other: 0 });
      await page.close();
    },
  );

  it("klickt nicht mehr, sobald die älteste Bestellung vor since liegt", async () => {
    const page = await openFakeOrders(browser, {
      responses: { ...threePages, "3": list([fakeOrder(5)], true) },
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
    });
    const { ids } = await fetchInvoices(page, orderDay(3));
    expect(ids).toEqual(sn(1, 2, 3));
    expect((await clicks(page)).more).toBe(1);
    await page.close();
  });

  it("wartet auf den Knopf, statt ein anderes „Mehr“ anzuklicken, wenn Temu ihn erst später zeigt", async () => {
    const page = await openFakeOrders(browser, {
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      moreDelayMs: 1_500,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 5_000 });
    expect(orders).toHaveLength(6);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    await page.close();
  });

  it("schickt kein Formular über einen Knopf „Mehr“ ab", async () => {
    const page = await openFakeOrders(browser, {
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      form: true,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 });
    expect(orders).toHaveLength(6);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    await page.close();
  });

  it("ein „Mehr“ ohne Mausereignisse über „Erneut kaufen“ zählt nicht", async () => {
    const page = await openFakeOrders(browser, {
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      ghost: true,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 });
    expect(orders).toHaveLength(6);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    await page.close();
  });
});

describe("Rezept temu-de: fehlender oder nicht klickbarer Knopf „Mehr“ ist ein Fehler", () => {
  it("klickt keinen, wenn es zwei gleiche Knöpfe gibt, und meldet es", async () => {
    const page = await openFakeOrders(browser, {
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      twice: true,
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_500 })).rejects.toThrow(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });

  it("meldet einen Fehler, wenn es den Knopf nicht gibt, und klickt keines der anderen „Mehr“", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], true) },
      onLoad: ["1"],
      moreAs: false,
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_500 })).rejects.toThrow(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });

  it("meldet bei verdecktem Knopf den Fehler und klickt nichts", async () => {
    const page = await openFakeOrders(browser, {
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      overlay: true,
    });
    const error: Error = await loadOrders(page, "2020-01-01", { waitMs: 1_500 }).catch((e) => e);
    expect(error.message).toMatch(/Bestellungen unvollständig/);
    expect(error.message).toMatch(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });

  it("meldet einen Fehler, wenn nach dem Klick nichts Neues kommt", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], true) },
      onLoad: ["1"],
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_500 })).rejects.toThrow(
      /Bestellungen unvollständig.*beim Nachladen kommen keine neuen/,
    );
    await page.close();
  });

  it("wartet je Runde auf Knopf und Antwort zusammen, nicht auf jeden einzeln (der Klick bekommt mindestens 500 ms)", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], true) },
      onLoad: ["1"],
      moreDelayMs: 1_500,
    });
    const start = Date.now();
    await expect(loadOrders(page, "2020-01-01", { waitMs: 2_000 })).rejects.toThrow(
      /Bestellungen unvollständig/,
    );
    // Knopf nach 1,5 s plus noch einmal 2 s auf Neues wären über 3,5 s
    expect(Date.now() - start).toBeLessThan(3_000);
    await page.close();
  });
});
