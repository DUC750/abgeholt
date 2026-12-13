/**
 * Rezept temu-de: ungültige Adressen und unerwartet geformte Zeiten übergehen, den Mithörer nach dem Laden entfernen,
 * eine nicht erkannte Bestellliste eigens melden, eine Sperre von Temu nicht damit verwechseln. Dazu, wie die App die
 * README des Rezepts zeigt.
 */
import { readFile } from "node:fs/promises";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadOrders } from "../recipes/de/temu/recipe.ts";
import { fakeOrder, fetchInvoices, list, openFakeOrders, sn } from "./temu-fake.ts";

/** Erwartet ein Test, dass keine Bestellung ankommt, wartet er nicht die vollen 20 s des Rezepts */
const quick = { firstWaitMs: 5_000 };

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const ORDER_LIST = "https://www.temu.com/api/bg/aristotle/user_order_list";

type Listener = (response: unknown) => Promise<void>;

/** Der Mithörer des Rezepts, solange `loadOrders` läuft */
const listenerOf = (page: Page) =>
  (page as unknown as { listeners(event: string): Listener[] }).listeners("response")[0]!;

describe("Rezept temu-de: ungültige Adressen werden übergangen", () => {
  /** Adressen, die Chromium kennt, `new URL` aber ablehnt */
  const invalid = {
    "ungültigem Punycode": "https://xn--a.tracker.example/pixel",
    "ungültigem Punycode unter temu.com":
      "https://xn--zz.temu.com/api/bg/aristotle/user_order_list",
    "kodiertem Leerzeichen im Host": "https://ad%20s.tracker.example/pixel",
  };

  it.each(Object.entries(invalid))("eine Antwort von einer Adresse mit %s", async (_kind, url) => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], false) },
      onLoad: ["1"],
    });
    const fetching = fetchInvoices(page);
    // Den Mithörer direkt aufrufen: So braucht der Test die Adresse nicht zu laden
    await expect(listenerOf(page)({ url: () => url })).resolves.toBeUndefined();
    expect((await fetching).ids).toEqual(sn(1, 2));
    await page.close();
  });
});

describe("Rezept temu-de: nach dem Lesen der Liste hört das Rezept nicht weiter mit", () => {
  const listeners = (page: Page) =>
    (page as unknown as { listenerCount(event: string): number }).listenerCount("response");

  it.each([
    ["nach Erfolg", false],
    ["nach einem Fehler", true],
  ])("auch %s ist der Mithörer wieder weg", async (_kind, hasNext) => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1)], hasNext) },
      onLoad: ["1"],
    });
    const before = listeners(page);
    await loadOrders(page, "2020-01-01", { waitMs: 1_000 }).catch(() => {});
    expect(listeners(page)).toBe(before);
    await page.close();
  });
});

describe("Rezept temu-de: eine nicht erkannte Bestellliste heißt nicht „Anmeldung abgelaufen“", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const unrecognized = /Temu antwortet, aber das Rezept erkennt die Bestellliste nicht/;

  it("eine Zeit in Millisekunden auf der ersten Seite, sonst meldet sich der Nutzer vergeblich neu an", async () => {
    const ms = { ...fakeOrder(2), parent_order_time: fakeOrder(2).parent_order_time * 1000 };
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), ms, fakeOrder(3)], false) },
      onLoad: ["1"],
    });
    await expect(loadOrders(page, "2020-01-01", quick)).rejects.toThrow(unrecognized);
    await page.close();
  });

  it("eine Rechneruhr, die drei Tage nachgeht, sonst sucht der Nutzer den Fehler bei der Anmeldung", async () => {
    const fresh = { ...fakeOrder(0), parent_order_time: Math.floor(Date.now() / 1000) - 3_600 };
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fresh, fakeOrder(1)], false) },
      onLoad: ["1"],
    });
    const now = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => now() - 3 * 86_400_000);
    await expect(loadOrders(page, "2020-01-01", quick)).rejects.toThrow(unrecognized);
    await page.close();
  });

  it.each([
    ["eine gültige, aber leere Liste", ["leer"]],
    ["eine leere Liste nach einer verworfenen Antwort", ["kaputt", "leer"]],
    ["eine leere Liste vor einer verworfenen Antwort", ["leer", "kaputt"]],
  ])(
    "%s ist ein Konto ohne Bestellungen, nicht eine unbekannte Bestellliste",
    async (_kind, onLoad) => {
      const page = await openFakeOrders(browser, {
        responses: { leer: list([], false), kaputt: list([{ foo: 1 }], false) },
        onLoad,
      });
      await expect(loadOrders(page, "2020-01-01", quick)).rejects.toThrow(
        /Temu zeigt keine Bestellungen/,
      );
      await page.close();
    },
  );

  it.each([
    ["eine fremde Antwort danach", ["kaputt", "fremd"]],
    ["eine fremde Antwort davor", ["fremd", "kaputt"]],
    ["eine 429 danach", ["kaputt", "gesperrt"]],
    ["eine Prüfseite (HTML) davor", ["html", "kaputt"]],
    // `fehlt` hat keine Antwort: Die erfundene Seite antwortet mit 404
    ["eine 404 danach", ["kaputt", "fehlt"]],
  ])("unbekannte Bestellliste und %s: erkennt die Bestellliste nicht", async (_kind, onLoad) => {
    const page = await openFakeOrders(browser, {
      responses: {
        kaputt: list([{ foo: 1 }], false),
        fremd: { body: JSON.stringify({ success: true, unread_count: 3 }) },
        gesperrt: { status: 429, ...list([], false) },
        html: { contentType: "text/html", body: "<html>Bitte warten</html>" },
      },
      onLoad,
    });
    await expect(loadOrders(page, "2020-01-01", quick)).rejects.toThrow(unrecognized);
    await page.close();
  });

  it("ohne jede Antwort der Bestellliste bleibt es bei Anmeldung oder Prüfung durch Temu", async () => {
    const page = await openFakeOrders(browser, { responses: {}, onLoad: [] });
    await expect(loadOrders(page, "2020-01-01", quick)).rejects.toThrow(/Anmeldung abgelaufen/);
    await page.close();
  });
});

describe("Rezept temu-de: eine unerwartet geformte Zeit wird übergangen", () => {
  // JSON kann einem Wert eigene `toString` und `valueOf` geben; er lässt sich dann in keine Zahl umwandeln
  const odd = { toString: 1, valueOf: 1 };
  const withTime = (time: unknown) => ({ ...fakeOrder(3), parent_order_time: time });

  it.each([
    ["ein Objekt", odd],
    ["ein Objekt in einer Liste", [odd]],
  ])("%s als Zeit ändert nichts an den übrigen Bestellungen", async (_kind, time) => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1), fakeOrder(2)], false) },
      onLoad: ["1"],
    });
    const fetching = fetchInvoices(page);
    const response = {
      url: () => ORDER_LIST,
      ok: () => true,
      json: async () => ({ view_orders: [withTime(time)] }),
    };
    await expect(listenerOf(page)(response)).resolves.toBeUndefined();
    expect((await fetching).ids).toEqual(sn(1, 2));
    await page.close();
  });

  it("kommt nur eine solche Antwort, erkennt das Rezept die Bestellliste nicht", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([withTime(odd)], false) },
      onLoad: ["1"],
    });
    await expect(loadOrders(page, "2020-01-01", quick)).rejects.toThrow(
      /erkennt die Bestellliste nicht/,
    );
    await page.close();
  });

  it("eine Antwort, die sich nicht auswerten lässt, wird übergangen", async () => {
    const page = await openFakeOrders(browser, {
      responses: { "1": list([fakeOrder(1)], false) },
      onLoad: ["1"],
    });
    const fetching = fetchInvoices(page);
    const response = {
      url: () => ORDER_LIST,
      ok: () => {
        throw new Error("nicht auswertbar");
      },
    };
    await expect(listenerOf(page)(response)).resolves.toBeUndefined();
    expect((await fetching).ids).toEqual(sn(1));
    await page.close();
  });
});

describe("Rezept temu-de: eine Sperre von Temu ist keine unbekannte Bestellliste", () => {
  const loginOrCheck = /Anmeldung abgelaufen oder Prüfung durch Temu/;
  const blocked = {
    "429 (zu viele Anfragen)": { status: 429, ...list([], false) },
    "403 (verweigert)": { status: 403, contentType: "text/html", body: "<html>Nein</html>" },
    "eine Prüfseite (HTML statt JSON)": {
      contentType: "text/html",
      body: "<html>Bitte bestätige, dass du kein Roboter bist</html>",
    },
    "eine lesbare Antwort ohne Bestellliste (Status 200, Fehlercode)": {
      body: JSON.stringify({ success: false, error_code: 40001 }),
    },
  };

  it.each(Object.entries(blocked))(
    "%s meldet Anmeldung oder Prüfung durch Temu, sonst sucht der Nutzer den Fehler im Rezept",
    async (_kind, response) => {
      const page = await openFakeOrders(browser, {
        responses: { gesperrt: response },
        onLoad: ["gesperrt"],
      });
      await expect(loadOrders(page, "2020-01-01", quick)).rejects.toThrow(loginOrCheck);
      await page.close();
    },
  );

  it("eine nicht mehr lesbare Antwort einer früheren Seitenladung ändert die Meldung nicht", async () => {
    const page = await openFakeOrders(browser, { responses: {}, onLoad: [] });
    const loading = loadOrders(page, "2020-01-01", quick);
    // Wie aus isLoggedIn: Die frühere Ladung der Seite ist weg, der Inhalt ihrer Antwort nicht mehr abrufbar
    await listenerOf(page)({
      url: () => ORDER_LIST,
      ok: () => true,
      json: () => Promise.reject(new Error("nicht mehr abrufbar")),
    });
    await expect(loading).rejects.toThrow(loginOrCheck);
    await page.close();
  });
});

describe("Rezept temu-de: README in der App", () => {
  it("hat keine eingerückten Listenpunkte, sonst zeigt die App sie als einen Fließtext", async () => {
    const readme = await readFile("recipes/de/temu/README.md", "utf8");
    expect(readme.split("\n").filter((line) => /^\s+- /.test(line))).toEqual([]);
  });
});
