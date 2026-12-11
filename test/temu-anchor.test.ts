/**
 * Rezept temu-de: `findLoadMore` findet den Knopf „Mehr“ über die bekannten Bestellnummern auf der nicht
 * vertrauenswürdigen Seite. Erfundene Seite mit realistischen Bestellkarten („Bestellnummer: PO-…“ als Text, je ein
 * Aktionsmenü „Mehr“), alle Werte erfunden, nichts geht ins Netz.
 */
import { type Browser, chromium, type Page } from "playwright";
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

interface Site {
  /** HTML im Kopf, vor der Liste (innerhalb von #app) */
  head?: string;
  /** HTML im Abschnitt der Liste, nach dem Platz des Knopfs (Empfehlungen, Werbung) */
  below?: string;
  /** HTML in #app nach dem Abschnitt der Liste (Seitenleiste) */
  after?: string;
  /** HTML ganz unten, außerhalb von #app (Fußzeile, Formulare) */
  footer?: string;
  /** HTML, das nach den Karten der ersten Seite ans Ende der Liste kommt */
  extraCards?: string;
  /** Der Knopf erscheint so lange nach jeder Antwort (Temu rendert langsam, beim Laden steht ein Spinner) */
  lateMs?: number;
  /** Skript der Seite, läuft nach dem Aufbau */
  script?: string;
  /** Antworten je Seite `?p=` (Standard: 1, 2 mit „mehr“, 3 ohne) */
  pages?: Record<string, unknown[]>;
  /** Nach dem Abschnitt der Liste nur diese Zahl Seiten */
  lastPage?: number;
}

const body = (orders: unknown[], more: boolean) =>
  JSON.stringify({ view_orders: orders, has_next_page: more });

/** Erfundene Seite; `clicks`: angeklickte Elemente (id), `visits`: jede weitere Anfrage (Navigation, Formular) */
async function openSite(site: Site) {
  const page = await browser.newPage();
  const clicks: string[] = [];
  const visits: string[] = [];
  await page.exposeBinding("report", (_source, id: string) => {
    clicks.push(id);
  });
  await page.route("**/*", (route) => {
    visits.push(`${route.request().method()} ${route.request().url()}`);
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><p>Andere Seite</p>" });
  });
  const pages = site.pages ?? {
    "1": [fakeOrder(1), fakeOrder(2)],
    "2": [fakeOrder(3), fakeOrder(4)],
    "3": [fakeOrder(5)],
  };
  const last = site.lastPage ?? Object.keys(pages).length;
  await page.route(
    (url) => url.pathname === "/api/bg/aristotle/user_order_list",
    (route) => {
      const p = new URL(route.request().url()).searchParams.get("p") ?? "";
      const orders = pages[p];
      if (!orders) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({
        contentType: "application/json",
        body: body(orders, Number(p) < last),
      });
    },
  );
  await page.route("https://www.temu.com/bgt_orders.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><div id="app">
<header><a id="kopf-link" href="https://www.temu.com/kategorien.html">Mehr</a>
<span id="kopf" role="button">Mehr</span>${site.head ?? ""}</header>
<section id="orders"><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div>${site.below ?? ""}</div></section>
${site.after ?? ""}</div>
<footer><a id="fuss" href="https://www.temu.com/kampagne.html">Mehr</a>${site.footer ?? ""}</footer>
<script>
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[id]");
    window.report(el ? el.id : e.target.tagName);
    if (e.target.closest("a[href^='#']")) e.preventDefault();
  }, true);
  const list = document.getElementById("list");
  const slot = document.getElementById("slot");
  const render = (text) => {
    for (const order of JSON.parse(text).view_orders) {
      const sn = String(order.parent_order_sn);
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = '<div class="kopf">Bestellnummer: <span class="sn"></span></div>'
        + '<div class="artikel">Erfundener Artikel, Händler Beispiel</div>'
        + '<div class="aktionen"><button class="quittung">Quittung ansehen</button>'
        + '<span class="menu" role="button">Mehr</span>'
        + '<ul hidden><li><button class="storno">Bestellung stornieren</button></li></ul></div>';
      card.querySelector(".sn").textContent = sn;
      card.querySelector(".quittung").id = "quittung-" + sn;
      card.querySelector(".menu").id = "aktionen-" + sn;
      card.querySelector(".storno").id = "storno-" + sn;
      card.querySelector(".menu").addEventListener("click", (e) => { e.currentTarget.nextElementSibling.hidden = false; });
      slot.before(card);
    }
  };
  let next = 2;
  const showMore = () => {
    slot.innerHTML = '<button id="more">Mehr <svg width="12" height="12"><path d="M2 4l4 4 4-4"/></svg></button>';
    document.getElementById("more").addEventListener("click", () => {
      slot.innerHTML = '<div class="spinner">…</div>';
      fetch("/api/bg/aristotle/user_order_list?p=" + next++)
        .then((r) => r.text())
        .then((t) => { render(t); setTimeout(showMore, ${site.lateMs ?? 0}); });
    });
  };
  fetch("/api/bg/aristotle/user_order_list?p=1")
    .then((r) => r.text())
    .then((t) => {
      render(t);
      slot.insertAdjacentHTML("beforebegin", ${JSON.stringify(site.extraCards ?? "")});
      setTimeout(showMore, ${site.lateMs ?? 0});
    });
  ${site.script ?? ""}
</script>`,
    }),
  );
  return { page, clicks, visits };
}

async function run(page: Page) {
  try {
    return { orders: await loadOrders(page, "2020-01-01", { waitMs: 4_000 }) };
  } catch (error) {
    return { error: String(error) };
  }
}

/** Alles, was angeklickt wurde, außer dem Knopf „Mehr“ unter der Liste */
const foreign = (clicks: string[]) => clicks.filter((id) => id !== "more");

describe("Rezept temu-de, Knopf „Mehr“: realistische Karten, ein fremdes „Mehr“ darf nie geklickt werden", () => {
  it("lädt auf der realistischen Seite alle Bestellungen, auch mit spätem Knopf", async () => {
    const { page, clicks, visits } = await openSite({ lateMs: 1_500 });
    const result = await run(page);
    expect(result.error).toBeUndefined();
    expect(result.orders).toHaveLength(5);
    expect(clicks).toEqual(["more", "more"]);
    expect(visits).toEqual([]);
    await page.close();
  });

  it("lädt alle, auch mit verstecktem „Mehr“ unter der Liste", async () => {
    const { page, clicks } = await openSite({
      below: '<div id="mobil" style="display: none">Mehr</div>',
    });
    const result = await run(page);
    expect(result.error).toBeUndefined();
    expect(clicks).toEqual(["more", "more"]);
    await page.close();
  });

  it("klickt weder Kopfmenü noch Aktionsmenü einer Karte, wenn der Knopf spät kommt", async () => {
    const { page, clicks, visits } = await openSite({ lateMs: 1_500 });
    await run(page);
    expect(foreign(clicks)).toEqual([]);
    expect(visits).toEqual([]);
    await page.close();
  });

  it("folgt keinem Link und schickt kein Formular über „Mehr“ unter der Liste ab", async () => {
    const { page, clicks, visits } = await openSite({
      lateMs: 1_500,
      below: `<a id="werbung-link" href="https://www.temu.com/kampagne.html">Mehr</a>
<form action="https://www.temu.com/api/order/cancel" method="post"><button id="submit" type="submit">Mehr</button></form>`,
    });
    await run(page);
    expect(foreign(clicks)).toEqual([]);
    expect(visits).toEqual([]);
    await page.close();
  });

  it("leitet keinen Klick über ein „Mehr“ ohne Mausereignisse auf „Erneut kaufen“", async () => {
    const { page, clicks } = await openSite({
      lateMs: 1_500,
      below: `<div style="position: relative"><button id="kaufen">Erneut kaufen</button>
<div id="geist" style="position: absolute; inset: 0; pointer-events: none">Mehr</div></div>`,
    });
    await run(page);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
  });

  it("klickt kein „Mehr“ mit clip-path oder außerhalb des Bildes", async () => {
    const { page, clicks } = await openSite({
      lateMs: 1_500,
      below:
        '<span id="clip" role="button" style="display: inline-block; clip-path: inset(100%)">Mehr</span>',
    });
    await run(page);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
    const second = await openSite({
      lateMs: 1_500,
      below:
        '<span id="weg" role="button" style="position: absolute; left: -9999px; top: 0">Mehr</span>',
    });
    await run(second.page);
    expect(foreign(second.clicks)).toEqual([]);
    await second.page.close();
  });
});

describe("Rezept temu-de, Knopf „Mehr“: Empfehlungen, Meldungen, Formulare, unbekannte Karten", () => {
  it("klickt nicht „Mehr“ der Empfehlungen „Das könnte dir gefallen“ unter der Liste, solange der Knopf fehlt", async () => {
    const { page, clicks, visits } = await openSite({
      lateMs: 1_500,
      below: `<div class="empfehlungen"><h2>Das könnte dir gefallen</h2>
<div class="kachel">Erfundenes Produkt, 9,99 €</div>
<span id="empfehlungen-mehr" role="button" onclick="location.href='https://www.temu.com/empfehlungen.html'">Mehr</span></div>`,
    });
    await run(page);
    expect(visits).toEqual([]);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
  });

  it("öffnet nicht das Aktionsmenü einer Karte zu einer unbekannten Bestellung nach der letzten bekannten", async () => {
    const { page, clicks } = await openSite({
      lateMs: 1_500,
      extraCards: `<div class="card"><div class="kopf">Bestellnummer: <span>PO-TEST-0099</span></div>
<div class="aktionen"><button id="quittung-99">Quittung ansehen</button>
<span id="aktionen-99" role="button" onclick="this.nextElementSibling.hidden = false">Mehr</span>
<ul hidden><li><button id="storno-99">Bestellung stornieren</button></li></ul></div></div>`,
    });
    await run(page);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
  });

  it("öffnet nicht das Menü einer Karte gleicher Gestalt, in der nur „Mehr“ steht", async () => {
    const { page, clicks } = await openSite({
      lateMs: 1_500,
      extraCards: '<div class="card"><span id="aktionen-98" role="button">Mehr</span></div>',
    });
    await run(page);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
  });

  it("eine sichtbare Meldung mit bekannter Bestellnummer im Kopf lenkt den Klick nicht auf die Seitenleiste", async () => {
    const { page, clicks } = await openSite({
      head: '<div class="toast">Deine Bestellung PO-TEST-0001 wurde zugestellt</div>',
      after: '<aside><span id="seitenleiste-mehr" role="button">Mehr</span></aside>',
    });
    await run(page);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
  });

  it("Gegenprobe: ohne die Meldung im Kopf wird die Seitenleiste nicht geklickt", async () => {
    const { page, clicks } = await openSite({
      after: '<aside><span id="seitenleiste-mehr" role="button">Mehr</span></aside>',
    });
    const result = await run(page);
    expect(result.error).toBeUndefined();
    expect(clicks).toEqual(["more", "more"]);
    await page.close();
  });

  it("schickt kein Formular über einen Knopf „Mehr“ ohne type ab, der per form= außerhalb verknüpft ist", async () => {
    const { page, clicks, visits } = await openSite({
      lateMs: 1_500,
      below: '<button id="form-mehr" form="storno-form">Mehr</button>',
      footer: `<form id="storno-form" action="https://www.temu.com/api/order/cancel" method="post">
<input type="hidden" name="parent_order_sn" value="PO-TEST-0001"></form>`,
    });
    await run(page);
    expect(visits).toEqual([]);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
  });

  it("löst über ein <label for> mit Text „Mehr“ keinen Submit-Knopf außerhalb aus", async () => {
    const { page, clicks, visits } = await openSite({
      lateMs: 1_500,
      below: '<label id="label-mehr" for="storno-alle">Mehr</label>',
      footer: `<form action="https://www.temu.com/api/order/cancel" method="post">
<input type="hidden" name="parent_order_sn" value="PO-TEST-0001">
<button id="storno-alle" type="submit">Bestellung stornieren</button></form>`,
    });
    await run(page);
    expect(visits).toEqual([]);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
  });

  it("klickt kein <label for> mit Text „Mehr“, auch wenn es nur ein Feld außerhalb eines Formulars schaltet", async () => {
    const { page, clicks, visits } = await openSite({
      lateMs: 1_500,
      below: '<label id="label-feld" for="feld">Mehr</label>',
      footer: '<input id="feld" type="checkbox">',
    });
    await run(page);
    expect(visits).toEqual([]);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
  });

  it("klickt kein unsichtbares „Mehr“ (opacity 0 am Vorfahren)", async () => {
    const { page, clicks } = await openSite({
      lateMs: 1_500,
      below: '<div style="opacity: 0"><span id="unsichtbar" role="button">Mehr</span></div>',
    });
    await run(page);
    expect(foreign(clicks)).toEqual([]);
    await page.close();
  });

  it("ein Seitenskript, das nach dem Finden ein anderes Element mit dem alten Kennzeichen versieht, lenkt den Klick nicht um", async () => {
    const { page, clicks } = await openSite({
      script: `new MutationObserver(() => {
  const marked = document.querySelector("#more[data-abgeholt-more]");
  const storno = document.querySelector(".storno");
  if (!marked || !storno) return;
  marked.removeAttribute("data-abgeholt-more");
  storno.closest("ul").hidden = false;
  storno.setAttribute("data-abgeholt-more", "");
}).observe(document.body, { attributes: true, subtree: true, attributeFilter: ["data-abgeholt-more"] });`,
    });
    await run(page);
    expect(clicks.filter((id) => id.startsWith("storno"))).toEqual([]);
    await page.close();
  });
});

describe("Rezept temu-de, Knopf „Mehr“: Bestellnummern mit Sonderzeichen", () => {
  it("Bestellnummern mit Sonderzeichen treffen nicht alles und laden normal nach", async () => {
    const odd = (n: number, sn: string) => ({ ...fakeOrder(n), parent_order_sn: sn });
    const { page, clicks } = await openSite({
      pages: {
        "1": [fakeOrder(1), odd(2, ".*"), odd(3, "|")],
        "2": [odd(4, "(a+)+$"), odd(5, "[^]")],
        "3": [odd(6, "\\")],
      },
    });
    const result = await run(page);
    expect(result.error).toBeUndefined();
    expect(result.orders).toHaveLength(6);
    expect(clicks).toEqual(["more", "more"]);
    await page.close();
  });

  it("viele lange Bestellnummern machen die Suche nicht langsam", async () => {
    const long = (n: number) => ({
      ...fakeOrder(n),
      parent_order_sn: `PO-${"(a+)+".repeat(200)}-${n}`,
    });
    const first = Array.from({ length: 300 }, (_, i) => long(i + 1));
    const { page } = await openSite({
      pages: { "1": first, "2": [fakeOrder(400)] },
    });
    const start = Date.now();
    const result = await run(page);
    expect(result.error).toBeUndefined();
    expect(Date.now() - start).toBeLessThan(15_000);
    await page.close();
  });

  it("eine Bestellnummer als Zahl führt nicht zu einem Skriptfehler beim Suchen des Knopfs", async () => {
    const { page } = await openSite({
      pages: {
        "1": [fakeOrder(1), { ...fakeOrder(2), parent_order_sn: 4711 }],
        "2": [fakeOrder(3)],
      },
    });
    const result = await run(page);
    expect(String(result.error)).not.toMatch(/TypeError|is not a function/);
    await page.close();
  });
});
