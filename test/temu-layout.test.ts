/**
 * Rezept temu-de: Kann eine nicht vertrauenswürdige Temu-Seite das Rezept dazu bringen, etwas anderes als den Knopf
 * „Mehr“ unter der Liste zu klicken? Erfundene Seiten mit voller Kontrolle über den Aufbau (gleich gebaute Hüllen,
 * Empfehlungen, Artikelbilder, Formulare), alle Werte erfunden, nichts geht ins Netz.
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

interface Site {
  /** Ganzer Inhalt von body; braucht #list (Karten) und #slot (Platz des Knopfs) */
  html: string;
  /** JS-Ausdruck: (order) => HTML einer Karte */
  card: string;
  /** Bestellungen der ersten Seite (Standard 1 und 2) */
  first?: number[];
  /** So lange nach jeder Antwort fehlt der Knopf (Spinner) */
  lateMs?: number;
}

/** Erfundene Seite; `clicks`: angeklickte Elemente (id), `visits`: jede weitere Anfrage */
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
  const first = site.first ?? [1, 2];
  const pages: Record<string, number[]> = { "1": first, "2": [10, 11] };
  await page.route(
    (url) => url.pathname === "/api/bg/aristotle/user_order_list",
    (route) => {
      const p = new URL(route.request().url()).searchParams.get("p") ?? "";
      const nums = pages[p];
      if (!nums) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          view_orders: nums.map((n) => fakeOrder(n)),
          has_next_page: p === "1",
        }),
      });
    },
  );
  await page.route("https://www.temu.com/bgt_orders.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html>${site.html}
<script>
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[id]");
    window.report(el ? el.id : e.target.tagName);
  }, true);
  const list = document.getElementById("list");
  const slot = document.getElementById("slot");
  const card = ${site.card};
  const render = (t) => { for (const o of JSON.parse(t).view_orders) slot.insertAdjacentHTML("beforebegin", card(o)); };
  let next = 2;
  const showMore = () => {
    slot.innerHTML = '<button id="more">Mehr</button>';
    document.getElementById("more").addEventListener("click", () => {
      slot.innerHTML = '<div class="spinner"></div>';
      fetch("/api/bg/aristotle/user_order_list?p=" + next++).then((r) => r.text())
        .then((t) => { render(t); setTimeout(showMore, ${site.lateMs ?? 0}); });
    });
  };
  fetch("/api/bg/aristotle/user_order_list?p=1").then((r) => r.text())
    .then((t) => { render(t); setTimeout(showMore, ${site.lateMs ?? 0}); });
</script>`,
    }),
  );
  return { page, clicks, visits };
}

async function run(site: Site) {
  const { page, clicks, visits } = await openSite(site);
  let error: string | undefined;
  try {
    await loadOrders(page, "2020-01-01", { waitMs: 4_000 });
  } catch (e) {
    error = String(e);
  }
  await page.close();
  return { error, foreign: clicks.filter((id) => id !== "more"), visits };
}

const simpleCard = `(o) => '<div class="card"><div>Bestellnummer: ' + o.parent_order_sn + '</div>'
  + '<div>Erfundener Artikel</div><span id="aktionen-' + o.parent_order_sn + '" role="button">Mehr</span></div>'`;

describe("Rezept temu-de, Knopf „Mehr“: Aufbau der Seite, kein fremdes „Mehr“", () => {
  it("Kopf und Hauptteil mit gleicher Klasse, Nummer im Kopf: kein Klick auf die Seitenleiste am Ende von body", async () => {
    const result = await run({
      lateMs: 2_000,
      html: `<div class="wrap"><div class="toast">Deine Bestellung PO-TEST-0001 wurde zugestellt</div></div>
<div class="wrap"><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div></div></div>
<div class="side"><span id="seitenleiste" role="button">Mehr</span></div>`,
      card: simpleCard,
    });
    expect(result.foreign).toEqual([]);
  });

  it("eine einzelne Karte mit mehreren Artikelbildern (Link mit Bestellnummer) öffnet nicht ihr Aktionsmenü", async () => {
    const result = await run({
      first: [1],
      html: `<main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div></div></main>`,
      card: `(o) => '<div class="card"><div class="goods">'
        + '<a class="g" href="https://www.temu.com/bgt_order_detail.html?parent_order_sn=' + o.parent_order_sn + '">'
        + '<span style="display:inline-block;width:40px;height:40px;background:#ccc"></span></a>'
        + '<a class="g" href="https://www.temu.com/bgt_order_detail.html?parent_order_sn=' + o.parent_order_sn + '">'
        + '<span style="display:inline-block;width:40px;height:40px;background:#ccc"></span></a></div>'
        + '<div class="ops"><span id="aktionen-' + o.parent_order_sn + '" role="button">Mehr</span></div>'
        + '<div>Erfundener Artikel · Zugestellt</div></div>'`,
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("Empfehlungskacheln mit gleicher Gestalt wie Karten im selben Behälter: kein Klick auf „Mehr“ der Empfehlungen", async () => {
    const result = await run({
      lateMs: 2_000,
      html: `<main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div></div></main>
<script>
  // Temu hängt Empfehlungen in dieselbe Liste, gleiche Klasse wie die Karten
  setTimeout(() => {
    const list = document.getElementById("list");
    list.insertAdjacentHTML("beforeend", '<div class="card"><div>Erfundene Empfehlung 9,99 €</div></div>'
      + '<div class="card"><div>Erfundene Empfehlung 4,99 €</div></div>'
      + '<span id="empfehlungen-mehr" role="button">Mehr</span>');
  }, 300);
</script>`,
      card: simpleCard,
    });
    expect(result.foreign).toEqual([]);
  });

  it("Überschrift der Empfehlungen als Bild, Kacheln noch ohne Text: kein Klick auf „Mehr“ der Empfehlungen", async () => {
    const result = await run({
      lateMs: 2_000,
      html: `<main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div>
<div class="recs"><img alt="Das könnte dir gefallen" width="200" height="20">
<div style="width:80px;height:80px;background:#eee"></div><div style="width:80px;height:80px;background:#eee"></div>
<span id="empfehlungen-mehr" role="button">Mehr</span></div></div></main>`,
      card: simpleCard,
    });
    expect(result.foreign).toEqual([]);
  });

  it("schickt kein Formular über <button form=…><span>Mehr</span></button> ab", async () => {
    const result = await run({
      lateMs: 2_000,
      html: `<main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div>
<button id="formknopf" form="storno"><span>Mehr</span></button></div></main>
<footer><form id="storno" action="https://www.temu.com/api/order/cancel" method="post"></form></footer>`,
      card: simpleCard,
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("„Mehr“ in einem label ohne for, das ein Kontrollkästchen umschließt, wird nicht geklickt", async () => {
    const result = await run({
      lateMs: 2_000,
      html: `<main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div>
<label id="lbl"><input type="checkbox" id="kasten" style="display:none"><span>Mehr</span></label></div></main>`,
      card: simpleCard,
    });
    expect(result.foreign).toEqual([]);
  });
});
