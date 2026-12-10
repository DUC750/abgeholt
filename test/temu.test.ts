/** Rezept temu-de im echten Chromium auf der erfundenen Seite aus `temu-fake.ts`. */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOrders } from "../recipes/de/temu/recipe.ts";
import {
  type FakeResponse,
  fakeOrder,
  fetchInvoices,
  list,
  openFakeOrders,
  orderDay,
  sn,
} from "./temu-fake.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

describe("Rezept temu-de: nur Antworten mit Bestellliste zählen", () => {
  const broken: Record<string, FakeResponse> = {
    "eine unlesbare Antwort": { contentType: "text/html", body: "<html>Bitte warten</html>" },
    "eine fremde Antwort": { body: JSON.stringify({ success: true, unread_count: 3 }) },
    "eine Fehlerantwort": { status: 429, ...list([], false) },
    "eine unerwartet geformte Antwort": list([{ foo: 1 }], false),
  };

  it.each(Object.keys(broken))(
    "%s beendet das Nachladen nicht, sonst fehlen ältere Quittungen ohne Hinweis",
    async (kind) => {
      const page = await openFakeOrders(browser, {
        responses: {
          "1": list([fakeOrder(1), fakeOrder(2), fakeOrder(3)], true),
          bad: broken[kind]!,
          "2": list([fakeOrder(4), fakeOrder(5)], false),
        },
        onLoad: ["1", "bad"],
        onMore: [["2"]],
      });
      const { ids } = await fetchInvoices(page);
      expect(ids).toEqual(sn(1, 2, 3, 4, 5));
      await page.close();
    },
  );
});

describe("Rezept temu-de: nur die Bestellliste von Temu zählt", () => {
  const foreign = {
    "eines fremden Hosts mit dem Pfad in der Adresse":
      "https://tracker.example/collect?ref=/api/bg/aristotle/user_order_list&p=fremd",
    "eines fremden Hosts mit demselben Pfad":
      "https://temu.com.example/api/bg/aristotle/user_order_list?p=fremd",
    "eines Hosts, der nur auf temu.com endet,":
      "https://nottemu.com/api/bg/aristotle/user_order_list?p=fremd",
    "eines anderen Pfads bei Temu":
      "https://www.temu.com/api/bg/aristotle/user_order_list_unpaid?p=fremd",
  };

  it.each(Object.entries(foreign))(
    "eine Antwort %s zählt nicht, sonst kommen fremde Bestellungen dazu und ältere fehlen",
    async (_kind, url) => {
      const page = await openFakeOrders(browser, {
        responses: {
          "1": list([fakeOrder(1), fakeOrder(2), fakeOrder(3)], true),
          fremd: list([fakeOrder(900)], false),
          "2": list([fakeOrder(4), fakeOrder(5)], false),
        },
        onLoad: ["1", url],
        onMore: [["2"]],
      });
      const { ids } = await fetchInvoices(page);
      expect(ids).toEqual(sn(1, 2, 3, 4, 5));
      await page.close();
    },
  );

  it("liest die Bestellliste auch von einer anderen Subdomain von temu.com, sonst käme dort nichts an", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1)], false) },
      onLoad: ["https://eu.temu.com/api/bg/aristotle/user_order_list?p=1"],
    });
    const { ids } = await fetchInvoices(page);
    expect(ids).toEqual(sn(1));
    await page.close();
  });
});

describe("Rezept temu-de: nur plausible Bestellzeiten", () => {
  const withTime = (n: number, time: number) => ({ ...fakeOrder(n), parent_order_time: time });
  const implausible = {
    "eine Zeit von 1970": 1,
    "eine Zeit außerhalb jedes Kalenders": 1e13,
    "eine Zeit von 2016, vor Temu,": Date.UTC(2016, 5, 1) / 1000,
    "eine Zeit aus der letzten Sekunde vor 2022": Date.UTC(2022, 0, 1) / 1000 - 1,
  };

  it.each(Object.entries(implausible))(
    "%s macht die Antwort ungültig, sonst endet das Nachladen zu früh oder mit „Invalid Date“",
    async (_kind, time) => {
      const page = await openFakeOrders(browser, {
        responses: {
          "1": list([fakeOrder(1), fakeOrder(2), fakeOrder(3)], true),
          bad: list([withTime(9, time)], true),
          "2": list([fakeOrder(4), fakeOrder(5)], false),
        },
        onLoad: ["1", "bad"],
        onMore: [["2"]],
      });
      const { ids } = await fetchInvoices(page);
      expect(ids).toEqual(sn(1, 2, 3, 4, 5));
      await page.close();
    },
  );

  it("eine Zeit in Millisekunden ist ein Fehler, sonst fällt die Bestellung ohne Hinweis weg", async () => {
    const ms = withTime(3, fakeOrder(3).parent_order_time * 1000);
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], true), "2": list([ms], false) },
      onLoad: ["1"],
      onMore: [["2"]],
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_000 })).rejects.toThrow(
      /ältere Bestellungen/,
    );
    await page.close();
  });
});

describe("Rezept temu-de: jede Bestellung zählt einmal", () => {
  it("eine doppelt geschickte Seite ergibt keine doppelten Quittungen und keine zu hohe Zahl im Protokoll", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2, "Storniert"), fakeOrder(3)], false) },
      onLoad: ["1", "1"],
    });
    const { ids, log } = await fetchInvoices(page);
    expect(ids).toEqual(sn(1, 3));
    expect(log).toContain("2 Bestellungen mit Quittung, 1 unbezahlt oder storniert");
    await page.close();
  });

  it("hört an der tatsächlich ältesten Bestellung auf, sonst lädt es weiter und meldet fälschlich einen Fehler", async () => {
    // Die zweite Seite ist nicht sortiert: Die älteste Bestellung (6, vor `since`) steht nicht am Ende
    const page = await openFakeOrders(browser, {
      responses: {
        "1": list([fakeOrder(1), fakeOrder(2), fakeOrder(3)], true),
        "2": list([fakeOrder(6), fakeOrder(4), fakeOrder(5)], true),
      },
      onLoad: ["1"],
      onMore: [["2"]],
    });
    const { ids } = await fetchInvoices(page, orderDay(5));
    expect(ids).toEqual(sn(1, 2, 3, 4, 5));
    await page.close();
  });
});

describe("Rezept temu-de: Nachladen über den Knopf „Mehr“", () => {
  const clicks = (page: Page) =>
    page.evaluate(() => ({
      more: (window as unknown as { moreClicks: number }).moreClicks,
      other: (window as unknown as { otherClicks: number }).otherClicks,
    }));

  it.each(["button", "div"] as const)(
    "lädt als %s alle Seiten bis since und klickt kein anderes „Mehr“",
    async (moreAs) => {
      const page = await openFakeOrders(browser, {
        responses: {
          "1": list([fakeOrder(1), fakeOrder(2)], true),
          "2": list([fakeOrder(3), fakeOrder(4)], true),
          "3": list([fakeOrder(5), fakeOrder(6)], false),
        },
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
      responses: {
        "1": list([fakeOrder(1), fakeOrder(2)], true),
        "2": list([fakeOrder(3), fakeOrder(4)], true),
        "3": list([fakeOrder(5)], true),
      },
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
    });
    const { ids } = await fetchInvoices(page, orderDay(3));
    expect(ids).toEqual(sn(1, 2, 3));
    expect((await clicks(page)).more).toBe(1);
    await page.close();
  });

  it("meldet einen Fehler, wenn es keinen Knopf „Mehr“ gibt, sonst fehlen ältere ohne Hinweis", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], true) },
      onLoad: ["1"],
      moreAs: false,
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_000 })).rejects.toThrow(
      /Bestellungen unvollständig.*keinen Knopf „Mehr“/,
    );
    await page.close();
  });

  it("meldet einen Fehler, wenn nach dem Klick nichts Neues kommt", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], true) },
      onLoad: ["1"],
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_000 })).rejects.toThrow(
      /Bestellungen unvollständig.*beim Nachladen kommen keine neuen/,
    );
    await page.close();
  });

  it("Scrollen allein lädt nichts nach", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1)], true), "2": list([fakeOrder(2)], false) },
      onLoad: ["1"],
      onMore: [["2"]],
    });
    await page.goto("https://www.temu.com/bgt_orders.html");
    await page.mouse.wheel(0, 20_000);
    await page.waitForTimeout(500);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });
});

describe("Rezept temu-de: unvollständiger Abruf ist ein Fehler", () => {
  it("meldet einen Fehler, wenn Temu ältere Bestellungen meldet, aber nichts mehr kommt, sonst fehlen sie ohne Hinweis", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], true) },
      onLoad: ["1"],
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_000 })).rejects.toThrow(
      /ältere Bestellungen/,
    );
    await page.close();
  });

  it("meldet einen Fehler, wenn Nachladen nur dieselbe Seite noch einmal bringt, sonst fehlen ältere ohne Hinweis", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], true) },
      onLoad: ["1"],
      onMore: [["1"]],
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_000 })).rejects.toThrow(
      /ältere Bestellungen/,
    );
    await page.close();
  });

  it("meldet einen Fehler, wenn nach der Höchstzahl der Runden noch ältere Bestellungen fehlen", async () => {
    const page = await openFakeOrders(browser, {
      responses: {
        "1": list([fakeOrder(1)], true),
        "2": list([fakeOrder(2)], true),
        "3": list([fakeOrder(3)], true),
        "4": list([fakeOrder(4)], true),
      },
      onLoad: ["1"],
      onMore: [["2"], ["3"], ["4"]],
    });
    await expect(loadOrders(page, "2020-01-01", { maxRounds: 2 })).rejects.toThrow(
      /im Abrufzeitraum ältere Bestellungen.*nach 2 Runden.*Erneut abrufen hilft nicht.*späterem Startdatum.*Rezepte › Temu/,
    );
    await page.close();
  });

  it("eine verspätet wiederholte erste Seite nach der letzten macht den Abruf nicht fälschlich zum Fehler", async () => {
    const page = await openFakeOrders(browser, {
      responses: {
        "1": list([fakeOrder(1), fakeOrder(2)], true),
        "2": list([fakeOrder(3)], false),
      },
      onLoad: ["1"],
      onMore: [["2", "1"]],
    });
    const { ids } = await fetchInvoices(page);
    expect(ids).toEqual(sn(1, 2, 3));
    await page.close();
  });

  it("eine leere letzte Seite beendet den Abruf mit Erfolg, sonst gälte jeder solche Abruf als Fehler", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], true), ende: list([], false) },
      onLoad: ["1"],
      onMore: [["ende"]],
    });
    const { ids } = await fetchInvoices(page);
    expect(ids).toEqual(sn(1, 2));
    await page.close();
  });
});
