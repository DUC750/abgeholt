/**
 * Rezepte melden fehlende Belege als Fehler statt „ok“, im echten Chromium gegen erfundene Seiten der Portale.
 * Alle Werte sind erfunden.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import check24, { WAITS } from "../recipes/de/check24/recipe.ts";
import ddownload from "../recipes/de/ddownload/recipe.ts";
import ebay from "../recipes/de/ebay/recipe.ts";
import smartmobil from "../recipes/de/smartmobil/recipe.ts";
import tesla from "../recipes/de/tesla/recipe.ts";
import { type AnyRecipe, fakeContext, type Portal, startBrowser } from "./recipe-gaps-helpers.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const list = (recipe: AnyRecipe, portal: Portal, lines: string[] = []) =>
  startBrowser(browser, portal, (ctx) =>
    fakeContext(recipe, ctx, (line) => lines.push(line)).listInvoices({ since: "2026-01-01" }),
  );

const card = (order: string, date: string) =>
  `<div class="m-ph-card"><h3>Ding</h3>
    <div>${order}</div><div>${date}</div><div>Gesamtbetrag: EUR 5,00</div>
    <a href="https://www.ebay.de/ord/show/taxInfo?o=1">Rechnung ansehen</a></div>`;
const good = card("Bestellnummer: 11-1", "Bestelldatum: 3. Nov. 2026");
const purchases =
  (cards: (page: number) => string): Portal =>
  (url) =>
    `<h3>Bestellungen</h3>${cards(Number(url.searchParams.get("page")))}`;
const onePage = (cards: string) => purchases((page) => (page === 1 ? cards : ""));

describe("Rezept ebay-de", () => {
  it("scheitert an einer Bestellung ohne lesbares Datum, statt das Blättern zu beenden", async () => {
    const bad = card("Bestellnummer: 11-2", "Bestelldatum: gestern");
    await expect(list(ebay, onePage(bad + good))).rejects.toThrow(/Datum/);
  });

  it("scheitert an einer Rechnung ohne Bestellnummer", async () => {
    const bad = card("", "Bestelldatum: 3. Nov. 2026");
    await expect(list(ebay, onePage(good + bad))).rejects.toThrow(/Bestellnummer/);
  });

  it("lässt Karten liegen, die keine Bestellung sind, und liest weiter", async () => {
    const ad = `<div class="m-ph-card"><h3>Werbung</h3></div>`;
    const found = await list(ebay, onePage(ad + good));
    expect(found.map((i) => i.id)).toEqual(["11-1"]);
  });

  it("ein Konto ohne Käufe bleibt ok", async () => {
    expect(await list(ebay, onePage(""))).toEqual([]);
  });

  it("scheitert an der Obergrenze der Seiten", async () => {
    const endless = purchases((page) =>
      card(`Bestellnummer: ${page}`, "Bestelldatum: 3. Nov. 2026"),
    );
    await expect(list(ebay, endless)).rejects.toThrow(/Seiten/);
  }, 60_000);
});

const teslaPortal =
  (orders: unknown, documents: unknown): Portal =>
  (url) =>
    url.pathname.includes("user-orders")
      ? orders
      : url.pathname.includes("/documents")
        ? documents
        : "<p>Konto</p>";

describe("Rezept tesla-de", () => {
  it("scheitert an einer Antwort ohne Fahrzeugliste", async () => {
    await expect(list(tesla, teslaPortal({ error: "x" }, {}))).rejects.toThrow(/Fahrzeugliste/);
  });

  it("scheitert an einer Antwort ohne Dokumente", async () => {
    const orders = { data: { vehicleList: [{ rn: "RN1" }] } };
    await expect(list(tesla, teslaPortal(orders, { error: "x" }))).rejects.toThrow(/Dokumente/);
  });

  it("eine ausdrücklich leere Fahrzeugliste bleibt ok", async () => {
    expect(await list(tesla, teslaPortal({ data: { vehicleList: [] } }, {}))).toEqual([]);
  });
});

const smart =
  (details: string): Portal =>
  () =>
    `<h2>Rechnungen</h2>${details}`;
const month = (summary: string, link: string) =>
  `<details><summary>${summary}</summary>${link}</details>`;
const pdf = `<a href="/pdf/77">Rechnung</a>`;

describe("Rezept smartmobil-de", () => {
  it("scheitert an einem Monat ohne lesbares Datum", async () => {
    const page = smart(month("Rechnung vom November", pdf));
    await expect(list(smartmobil, page)).rejects.toThrow(/Datum/);
  });

  it("scheitert an einem Monat im Zeitraum ohne Link zur Rechnung", async () => {
    const page = smart(month("Rechnung vom 01.11.2026", `<a href="/pdf/1">EVN</a>`));
    await expect(list(smartmobil, page)).rejects.toThrow(/Link/);
  });

  it("alte Monate ohne Link, fremde Abschnitte und ein leeres Konto stören nicht", async () => {
    const page = smart(month("Rechnung vom 01.11.2020", "") + month("Hilfe", ""));
    expect(await list(smartmobil, page)).toEqual([]);
    expect(await list(smartmobil, smart(""))).toEqual([]);
  });
});

const CAR = "https://kfz.check24.de/kundenbereich/vertrag/details/?produktTyp=kfz&vertragsId=abc";
const ENERGY = "https://kundenbereich.energie.check24.de/strom/1/details";
const API = "/api/ms/1/pb/mailbox/providers/2/messages/";

/** CHECK24 mit einem Vertrag; die Energie-Seite lädt die Nachrichten, wenn `messages` gesetzt ist */
const c24 =
  (contract: string, opts: { car?: string; messages?: [number, string] } = {}): Portal =>
  (url) => {
    if (url.pathname.includes("/messages")) {
      const [status, body] = opts.messages!;
      return { status, body, contentType: "application/json" };
    }
    if (url.host === "kundenbereich.check24.de") return `<a href="${contract}">Vertrag</a>`;
    if (url.host === "kfz.check24.de") return opts.car ?? "";
    return opts.messages ? `<script>fetch("${API}")</script>` : "<p>Vertrag</p>";
  };

const carDoc = (date: string) =>
  `<div><div><div><div><a href="/vertragsStand/dokumente/d1">Versicherungsschein</a></div>${date}</div></div></div>`;

/** Mit kurzer Wartezeit auf die Nachrichten */
async function quickly<T>(run: () => Promise<T>) {
  const before = { ...WAITS };
  Object.assign(WAITS, { messagesMs: 1_000 });
  try {
    return await run();
  } finally {
    Object.assign(WAITS, before);
  }
}

describe("Rezept check24-de", () => {
  it("scheitert an unlesbarem JSON der Nachrichten", async () => {
    const portal = c24(ENERGY, { messages: [200, "<p>Wartung</p>"] });
    await expect(list(check24, portal)).rejects.toThrow(/Nachrichten/);
  });

  it("scheitert an einem HTTP-Fehler der Nachrichten", async () => {
    const portal = c24(ENERGY, { messages: [500, "[]"] });
    await expect(list(check24, portal)).rejects.toThrow(/Nachrichten: HTTP 500/);
  });

  it("überspringt einen Vertrag, dessen Seite keine Nachrichten lädt, und sagt es", async () => {
    const lines: string[] = [];
    const found = await quickly(() => list(check24, c24(ENERGY), lines));
    expect(found).toEqual([]);
    expect(lines.join("\n")).toMatch(/Energievertrag übersprungen/);
  });

  it("überspringt Nachrichten mit 404, und sagt es", async () => {
    const lines: string[] = [];
    const found = await list(check24, c24(ENERGY, { messages: [404, "{}"] }), lines);
    expect(found).toEqual([]);
    expect(lines.join("\n")).toMatch(/Energievertrag übersprungen/);
  });

  it("überspringt eine Vertragsseite mit 404, und sagt es", async () => {
    const lines: string[] = [];
    const portal: Portal = (url) =>
      url.host === "kundenbereich.energie.check24.de"
        ? { status: 404, body: "weg" }
        : `<a href="${ENERGY}">Vertrag</a>`;
    expect(await list(check24, portal, lines)).toEqual([]);
    expect(lines.join("\n")).toMatch(/Energievertrag übersprungen/);
  });

  it("meldet eine abgelaufene Anmeldung, auch wenn keine Nachrichten kommen", async () => {
    const portal: Portal = (url) => {
      if (url.host === "accounts.check24.de") return "<p>Anmelden</p>";
      if (url.host === "kundenbereich.check24.de") return `<a href="${ENERGY}">Vertrag</a>`;
      return `<script>location.replace("https://accounts.check24.de/login")</script>`;
    };
    await expect(quickly(() => list(check24, portal))).rejects.toThrow(/erneut anmelden/);
  });

  it("eine leere Liste der Nachrichten bleibt ok", async () => {
    expect(await list(check24, c24(ENERGY, { messages: [200, "[]"] }))).toEqual([]);
  });

  it("nimmt für einen Beleg ohne Datum den Tag des Abrufs, und sagt es", async () => {
    const lines: string[] = [];
    const found = await list(check24, c24(CAR, { car: carDoc("") }), lines);
    expect(found.map((i) => i.date)).toEqual([new Date().toISOString().slice(0, 10)]);
    expect(lines.join("\n")).toMatch(/ohne lesbares Datum/);
  });

  it("liest das Datum eines Belegs", async () => {
    const found = await list(check24, c24(CAR, { car: carDoc("03.11.2026") }));
    expect(found.map((i) => i.date)).toEqual(["2026-11-03"]);
  });

  it("scheitert an einer Fehlerseite des Vertrags", async () => {
    const portal: Portal = (url) =>
      url.host === "kfz.check24.de"
        ? { status: 503, body: "Wartung" }
        : `<a href="${CAR}">Vertrag</a>`;
    await expect(list(check24, portal)).rejects.toThrow(/HTTP 503/);
  });
});

const transactions =
  (rows: string): Portal =>
  () =>
    `<table>${rows}</table>`;
const tr = (date: string) =>
  `<tr><td>${date}</td><td>#1234</td><td>Premium</td><td>€9.99 EUR</td>
    <td><a href="/?op=invoice_download&id=1">PDF</a></td></tr>`;

describe("Rezept ddownload-de", () => {
  it("scheitert an einer Zeile ohne lesbares Datum", async () => {
    const portal = transactions(tr("18.08.2026") + tr("18. August 2026"));
    await expect(list(ddownload, portal)).rejects.toThrow(/Datum/);
  });

  it("ein Konto ohne Käufe bleibt ok", async () => {
    expect(await list(ddownload, transactions(""))).toEqual([]);
  });
});
