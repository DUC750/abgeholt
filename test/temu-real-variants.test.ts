/**
 * Rezept temu-de: Varianten nahe am echten Aufbau der Temu-Bestellseite (Behälter > Karten mit Nummer als Text,
 * Knopf-Wrapper als Geschwister nach der letzten Karte, „Mehr“ auch in der Kopfnavigation). Alle Werte erfunden,
 * nichts geht ins Netz.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOrders } from "../recipes/de/temu/recipe.ts";
import { fakeOrder } from "./temu-fake.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const realSn = (n: number) => `PO-123-${String(n).padStart(17, "0")}`;
const order = (n: number) => ({ ...fakeOrder(n), parent_order_sn: realSn(n) });
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

interface Variant {
  /** JS-Ausdruck (o) => innerHTML der Karte */
  card?: string;
  /** HTML des Knopf-Wrappers, muss id="more" enthalten */
  more?: string;
  /** Wrapper im Behälter (wie echt) oder als Geschwister nach dem Behälter */
  moreOutside?: boolean;
  /** HTML zwischen letzter Karte und Wrapper */
  between?: string;
  pages?: Record<string, { orders: number[]; next: boolean }>;
  /** Nach Seite 1 eine Karte zu einer Bestellung, die in keiner Antwort steht */
  unknownCard?: "end" | "middle";
  lateMs?: number;
  /** Verschachtelung wie am echten Konto ausgelesen, Navigation vor oder nach role=main */
  deep?: "before" | "after";
}

const deepNav = `<div class="_n1"><div class="_n2"><div class="_n3"><div role="navigation"><div class="mainContent">
<div class="_n4"><div class="_n5"><div role="button" id="kopf"><span class="_n6">Mehr</span></div></div></div></div></div></div></div></div>`;
const deepMain = `<div class="mainContent" role="main"><div class="_m1"><div class="_m2"><div class="_m3">
<div class="_m4"><div class="_1zY-dOWw" id="list"></div></div></div></div></div></div>`;

const defaultCard = `(o) => '<div class="_3mkhPT0m"><div class="_3VQB0npX"><span class="_2tnFgQdq">'
  + '<span class="_VlINftPl"><span>' + o.parent_order_sn + '</span></span></span></div></div>'
  + '<div class="_2kT">Erfundener Artikel, Händler Beispiel</div>'`;
const defaultMore =
  '<div class="_1TSp4WaP"><div class="_ERAkIiIw" role="button" id="more"><span>Mehr</span></div></div>';
const defaultPages: Record<string, { orders: number[]; next: boolean }> = {
  "1": { orders: range(1, 10), next: true },
  "2": { orders: range(11, 13), next: false },
};

async function run(v: Variant) {
  const pages = v.pages ?? defaultPages;
  const page = await browser.newPage();
  const clicked: string[] = [];
  const visits: string[] = [];
  await page.exposeBinding("report", (_s, id: string) => {
    clicked.push(id);
  });
  await page.route("**/*", (route) => {
    visits.push(`${route.request().method()} ${route.request().url()}`);
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><p>Andere Seite</p>" });
  });
  await page.route(
    (url) => url.pathname === "/api/bg/aristotle/user_order_list",
    (route) => {
      const entry = pages[new URL(route.request().url()).searchParams.get("p") ?? ""];
      if (!entry) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ view_orders: entry.orders.map(order), has_next_page: entry.next }),
      });
    },
  );
  await page.route("https://www.temu.com/bgt_orders.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html>
${
  v.deep === "before"
    ? `<div id="root">${deepNav}${deepMain}</div>`
    : v.deep === "after"
      ? `<div id="root">${deepMain}${deepNav}</div>`
      : `<div id="root"><div class="_3xHeader"><div role="navigation"><div class="_2nav">
<div role="button" id="kopf"><span class="_3BZnxvA4">Mehr</span></div></div></div>
<div class="_outer"><div class="_1zY-dOWw" id="list"></div></div></div>`
}
<script>
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[id]");
    window.report(el ? el.id : e.target.tagName);
  }, true);
  const list = document.getElementById("list");
  const cardOf = ${v.card ?? defaultCard};
  const addCard = (o, before) => {
    const card = document.createElement("div");
    card.className = "_2DCuXnC8 _3XuYgWk7";
    card.innerHTML = cardOf(o);
    if (before) list.insertBefore(card, before); else list.append(card);
  };
  const render = (text) => { for (const o of JSON.parse(text).view_orders) addCard(o); };
  const unknown = ${JSON.stringify(v.unknownCard ?? null)};
  const between = ${JSON.stringify(v.between ?? "")};
  const moreHtml = ${JSON.stringify(v.more ?? defaultMore)};
  const outside = ${Boolean(v.moreOutside)};
  let next = 2;
  let wrapper = [];
  const showMore = () => {
    const holder = document.createElement("div");
    holder.innerHTML = between + moreHtml;
    wrapper = [...holder.children];
    for (const el of wrapper) (outside ? list.parentElement : list).append(el);
    document.getElementById("more").addEventListener("click", () => {
      for (const el of wrapper) el.remove();
      fetch("/api/bg/aristotle/user_order_list?p=" + next++).then((r) => r.text())
        .then((t) => { render(t); setTimeout(showMore, ${v.lateMs ?? 200}); });
    });
  };
  fetch("/api/bg/aristotle/user_order_list?p=1").then((r) => r.text())
    .then((t) => {
      render(t);
      const ghost = { parent_order_sn: "PO-999-99999999999999999" };
      if (unknown === "end") addCard(ghost);
      if (unknown === "middle") addCard(ghost, list.children[3]);
      setTimeout(showMore, ${v.lateMs ?? 200});
    });
</script>`,
    }),
  );
  let numbers: string[] | undefined;
  let error: string | undefined;
  try {
    numbers = (await loadOrders(page, "2020-01-01", { waitMs: 4_000 })).map(
      (o) => o.parent_order_sn,
    );
  } catch (e) {
    error = String(e);
  }
  await page.close();
  return { numbers, error, clicked, visits };
}

const ALL = range(1, 13).map(realSn);
const MORE_FAILS = /Knopf „Mehr“ zum Nachladen fehlt/;
const svg = '<svg width="12" height="12" viewBox="0 0 12 12"><path d="M1 4l5 5 5-5"/></svg>';
const gif = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";

describe("Rezept temu-de, echter Aufbau: Varianten, die richtig klicken sollen", () => {
  it("Grundfall wie test/temu-real-layout (Behälter eine Ebene tiefer): lädt alle, klickt nur den Knopf", async () => {
    const r = await run({});
    expect(r.error).toBeUndefined();
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Nummer mit Präfix „Bestellnummer: “ im selben Textknoten", async () => {
    const r = await run({
      card: `(o) => '<div><span>Bestellnummer: ' + o.parent_order_sn + '</span></div><div>Erfundener Artikel</div>'`,
    });
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Nummer zweimal in der Karte (Kopf und Details) und Bildlink zur Quittung mit derselben Nummer", async () => {
    const r = await run({
      card: `(o) => '<div><span>' + o.parent_order_sn + '</span></div>'
        + '<a href="/bgt_order_receipt.html?parent_order_sn=' + o.parent_order_sn + '"><img alt="" src="${gif}" width="20" height="20"></a>'
        + '<div class="_d">Bestellnummer ' + o.parent_order_sn + ' kopieren</div>'`,
    });
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Trennlinie (hr und leeres div) zwischen letzter Karte und Wrapper", async () => {
    const r = await run({ between: '<hr><div class="_sep"></div>' });
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Pfeil-Icon als svg hinter dem Text im Knopf", async () => {
    const r = await run({
      more: `<div class="_1TSp4WaP"><div role="button" id="more"><span>Mehr</span>${svg}</div></div>`,
    });
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Pfeil-Icon als svg vor dem Text im Knopf", async () => {
    const r = await run({
      more: `<div class="_1TSp4WaP"><div role="button" id="more">${svg}<span>Mehr</span></div></div>`,
    });
    expect(r.error).toBeUndefined();
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Pfeil-Icon vor dem Text und versteckter Zusatztext im Knopf", async () => {
    const r = await run({
      more: `<div class="_1TSp4WaP"><div role="button" id="more">${svg}<span>Mehr</span><span style="display:none">Bestellungen</span></div></div>`,
    });
    expect(r.error).toBeUndefined();
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Pfeil-Icon als img hinter dem Text im Knopf", async () => {
    const r = await run({
      more: `<div class="_1TSp4WaP"><div role="button" id="more"><span>Mehr</span><img alt="" width="12" height="12" src="${gif}"></div></div>`,
    });
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Spinner statt Knopf für 2 s nach jeder Antwort", async () => {
    const r = await run({ lateMs: 2_000 });
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Wrapper mit leerem Platzhalter vor dem Knopf", async () => {
    const r = await run({
      more: '<div class="_1TSp4WaP"><div class="_ph"></div><div role="button" id="more"><span>Mehr</span></div></div>',
    });
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("Knopf-Wrapper außerhalb des Behälters (Geschwister danach): kein Klick, laute Meldung", async () => {
    const r = await run({ moreOutside: true });
    expect(r.error).toMatch(MORE_FAILS);
    expect(r.clicked).toEqual([]);
  });

  it("Text „Mehr“ mit geschütztem Leerzeichen dahinter", async () => {
    const r = await run({
      more: '<div class="_1TSp4WaP"><div role="button" id="more"><span>Mehr&nbsp;</span></div></div>',
    });
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });
});

describe("Rezept temu-de, echter Aufbau: Verschachtelung mit role=main und Navigation in getrenntem Teilbaum", () => {
  const three = {
    "1": { orders: range(1, 10), next: true },
    "2": { orders: range(11, 20), next: true },
    "3": { orders: range(21, 23), next: false },
  };
  for (const deep of ["before", "after"] as const)
    it(`Navigation ${deep === "before" ? "vor" : "nach"} role=main, Spinner 2 s: nur der Knopf, 3 Seiten, 2 Runden`, async () => {
      const r = await run({ deep, pages: three, lateMs: 2_000 });
      expect(r.error).toBeUndefined();
      expect(r.numbers).toEqual(range(1, 23).map(realSn));
      expect(r.clicked).toEqual(["more", "more"]);
    });
});

describe("Rezept temu-de, echter Aufbau: Varianten, die laut enden müssen (kein Klick, Meldung)", () => {
  it("Nummer in zwei Textknoten: keine Karte erkannt, kein Klick, Meldung", async () => {
    const r = await run({
      card: `(o) => '<div><span>' + o.parent_order_sn.slice(0, 7) + '</span><span>' + o.parent_order_sn.slice(7) + '</span></div><div>Erfundener Artikel</div>'`,
    });
    expect(r.error).toMatch(MORE_FAILS);
    expect(r.clicked).toEqual([]);
  });

  it("Hinweistext zwischen letzter Karte und Wrapper: kein Klick, Meldung", async () => {
    const r = await run({ between: '<div class="_hint">Bestellungen der letzten 12 Monate</div>' });
    expect(r.error).toMatch(MORE_FAILS);
    expect(r.clicked).toEqual([]);
  });

  it("nur eine sichtbare Karte (Filter) und has_next: kein Klick, Meldung", async () => {
    const r = await run({
      pages: { "1": { orders: [1], next: true }, "2": { orders: [2], next: false } },
    });
    expect(r.error).toMatch(MORE_FAILS);
    expect(r.clicked).toEqual([]);
  });
});

describe("Rezept temu-de, echter Aufbau: unbekannte Karte und Seite mit einer Bestellung", () => {
  it("unbekannte Karte am Ende der Liste: kein Klick, Meldung", async () => {
    const r = await run({ unknownCard: "end" });
    expect(r.error).toMatch(MORE_FAILS);
    expect(r.clicked).toEqual([]);
  });

  it("unbekannte Karte mitten in der Liste: lädt normal nach", async () => {
    const r = await run({ unknownCard: "middle" });
    expect(r.numbers).toEqual(ALL);
    expect(r.clicked).toEqual(["more"]);
  });

  it("eine einzige Bestellung, Temu meldet keine weiteren: Erfolg ohne Klick", async () => {
    const r = await run({ pages: { "1": { orders: [1], next: false } } });
    expect(r.error).toBeUndefined();
    expect(r.numbers).toEqual([realSn(1)]);
    expect(r.clicked).toEqual([]);
  });

  it("zwei Bestellungen auf Seite 1, has_next: zwei Karten reichen als Reihe", async () => {
    const r = await run({
      pages: { "1": { orders: [1, 2], next: true }, "2": { orders: [3], next: false } },
    });
    expect(r.numbers).toEqual([1, 2, 3].map(realSn));
    expect(r.clicked).toEqual(["more"]);
  });
});

describe("Rezept temu-de, echter Aufbau: Laufzeit bei vielen Karten", () => {
  it("600 Bestellungen in 6 Runden: lädt alle in unter 20 s", async () => {
    const pages: Record<string, { orders: number[]; next: boolean }> = {};
    for (let p = 1; p <= 6; p++)
      pages[String(p)] = { orders: range((p - 1) * 100 + 1, p * 100), next: p < 6 };
    const start = Date.now();
    const r = await run({ pages, lateMs: 50 });
    const took = Date.now() - start;
    expect(r.error).toBeUndefined();
    expect(r.numbers).toHaveLength(600);
    expect(r.clicked).toHaveLength(5);
    expect(took).toBeLessThan(20_000);
  }, 60_000);
});
