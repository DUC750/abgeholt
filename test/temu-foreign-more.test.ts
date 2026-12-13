/**
 * Rezept temu-de: Kann eine nicht vertrauenswürdige Temu-Seite `findLastCard` / `findMoreAfter` dazu bringen, etwas
 * anderes als den Knopf „Mehr“ nach der letzten Karte zu klicken? Der Knopf steht wie auf der echten Seite im Behälter
 * der Karten; Fremdes steht daneben (Geschwister des Behälters) oder nach dem Knopf im Behälter. Erfundene Seiten, alle
 * Werte erfunden, nichts geht ins Netz.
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
  /** So lange nach jeder Antwort fehlt der Knopf (Spinner) */
  lateMs?: number;
  /** JS, das nach jedem Einfügen von Karten läuft; `o` ist die Bestellung */
  perOrder?: string;
}

const card = `(o) => '<div class="card"><div>Bestellnummer: ' + o.parent_order_sn + '</div>'
  + '<div>Erfundener Artikel</div></div>'`;

async function run(site: Site) {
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
  const pages: Record<string, number[]> = { "1": [1, 2], "2": [10, 11] };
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
  const card = ${card};
  const render = (t) => { for (const o of JSON.parse(t).view_orders) { slot.insertAdjacentHTML("beforebegin", card(o)); ${site.perOrder ?? ""} } };
  let next = 2;
  const showMore = () => {
    slot.innerHTML = '<div role="button" id="more">Mehr</div>';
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
  let error: string | undefined;
  try {
    await loadOrders(page, "2020-01-01", { waitMs: 4_000 });
  } catch (e) {
    error = String(e);
  }
  await page.close();
  return { error, foreign: clicks.filter((id) => id !== "more"), visits };
}

/** Der Behälter der Karten mit dem Knopf; Fremdes nach `main` steht daneben, nicht darin */
const main = `<main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div></div>`;
/** Fremdes nach dem Knopf im Behälter der Karten */
const inList = (foreign: string) =>
  `<main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div>${foreign}</div></main>`;

describe("Rezept temu-de, Knopf „Mehr“: kein fremdes „Mehr“", () => {
  it.each([
    [
      "Bild, „Mehr“ und danach Text",
      `<svg width="80" height="80"><rect width="80" height="80" fill="#ccc"/></svg>
<span>Mehr</span><div>Erfundener Artikel 4,99 €</div>`,
    ],
    ["„Mehr“ und Text im Nachbar-span", "<span>Mehr</span> <span>Erfundene Angebote</span>"],
  ])("eine Kachel (role=button) mit %s wird nicht geklickt", async (_name, inner) => {
    const result = await run({
      lateMs: 2_000,
      html: inList(`<div role="button" id="kachel" onclick="location.href='https://www.temu.com/goods.html?id=1'">
${inner}</div>`),
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("eine gesperrte Kachel nur mit Bild und „Mehr“ gibt ihr Bild nicht für ein „Mehr“ danach frei", async () => {
    const result = await run({
      lateMs: 2_000,
      html: inList(`<div role="button"><a href="https://www.temu.com/goods.html?id=1">
<svg width="80" height="80"><rect width="80" height="80" fill="#ccc"/></svg></a><span>Mehr</span></div>
<span role="button" id="empfehlungen-mehr" onclick="location.href='https://www.temu.com/bgt_recommend.html'">Mehr</span>`),
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("klickbare Zeile (role=button) mit eigenem Text und „Mehr“ nach der Liste: kein Klick", async () => {
    const result = await run({
      lateMs: 2_000,
      html: inList(`<div role="button" id="archiv" onclick="location.href='https://www.temu.com/bgt_archive.html'">
<div>Bestellungen älter als 12 Monate findest du im Archiv</div><span>Mehr</span></div>`),
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("Empfehlungskachel (role=button) mit Bild, Name, Preis und „Mehr“ nach der Liste: kein Klick", async () => {
    const result = await run({
      lateMs: 2_000,
      html: inList(`<div role="button" id="kachel" onclick="location.href='https://www.temu.com/goods.html?id=1'">
<svg width="80" height="80"><rect width="80" height="80" fill="#ccc"/></svg>
<div>Erfundener Artikel 4,99 €</div><span>Mehr</span></div>`),
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("eine Kachel (role=button mit Link) gibt ihren Text nicht für ein „Mehr“ danach frei", async () => {
    const result = await run({
      lateMs: 2_000,
      html: inList(`<div role="button"><h2>Das könnte dir gefallen</h2>
<a href="https://www.temu.com/goods.html?id=1">Erfundener Artikel</a><span>Mehr</span></div>
<span role="button" id="empfehlungen-mehr" onclick="location.href='https://www.temu.com/bgt_recommend.html'">Mehr</span>`),
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("Benachrichtigungen mit denselben Bestellnummern vor der Liste (Gleichstand der Reihen): kein Klick auf ihr „Mehr“", async () => {
    const result = await run({
      // Das „Mehr“ steht im selben Behälter wie die Hinweise: Gewänne die erste Reihe, würde es geklickt
      html: `<aside><div id="hinweise">
<div role="button" id="hinweise-mehr" onclick="location.href='https://www.temu.com/bgt_notifications.html'">Mehr</div>
</div></aside>${main}</main>`,
      perOrder: `document.getElementById("hinweise-mehr").insertAdjacentHTML("beforebegin",
        '<div class="hint">' + o.parent_order_sn + '</div>');`,
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("„Mehr“ mit unsichtbarem Absendeknopf darüber (form=storno) schickt kein Formular ab", async () => {
    const result = await run({
      lateMs: 2_000,
      html: `${inList(`<span id="fremd" style="position:relative;display:inline-block">Mehr<button form="storno"
  style="position:absolute;inset:0;opacity:0"></button></span>`)}
<form id="storno" action="https://www.temu.com/api/order/cancel" method="post"></form>`,
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("„Mehr“ mit Link über der ganzen Fläche (stretched link) führt nicht von der Seite weg", async () => {
    const result = await run({
      lateMs: 2_000,
      html: inList(`<span id="fremd" style="position:relative;display:inline-block">Mehr<a
  href="https://www.temu.com/bgt_recommend.html" style="position:absolute;inset:0"></a></span>`),
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it.each([
    [
      "role=link",
      `<span role="link" style="position:absolute;inset:0" onclick="location.href='https://www.temu.com/bgt_recommend.html'"></span>`,
    ],
    [
      "label",
      `<label for="feld" style="position:absolute;inset:0"></label><input id="feld" type="checkbox">`,
    ],
    [
      "Absendeknopf ohne Formular",
      `<input type="submit" style="position:absolute;inset:0;opacity:0">`,
    ],
    [
      "Formular",
      `<form action="https://www.temu.com/api/order/cancel" method="post" style="position:absolute;inset:0"><div role="button" style="height:100%" onclick="this.closest('form').submit()"></div></form>`,
    ],
  ])("„Mehr“ mit einem unsichtbaren %s darüber wird nicht geklickt", async (_name, cover) => {
    const result = await run({
      lateMs: 2_000,
      html: inList(
        `<span id="fremd" style="position:relative;display:inline-block">Mehr${cover}</span>`,
      ),
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("„Mehr“ mit role=link (Navigation per Skript) wird nicht geklickt", async () => {
    const result = await run({
      lateMs: 2_000,
      html: inList(
        `<div role="link" id="fremd" onclick="location.href='https://www.temu.com/bgt_recommend.html'">Mehr</div>`,
      ),
    });
    expect(result.foreign).toEqual([]);
    expect(result.visits).toEqual([]);
  });

  it("Überschrift der Empfehlungen per CSS (::before), Kacheln als Hintergrundbild: kein Klick auf ihr „Mehr“", async () => {
    const result = await run({
      lateMs: 2_000,
      html: `<style>.recs::before{content:"Das könnte dir gefallen";display:block}
.tile{width:80px;height:80px;background:linear-gradient(#eee,#ccc)}</style>
${main}<div class="recs"><div class="tile"></div><div class="tile"></div>
<span id="empfehlungen-mehr" role="button">Mehr</span></div></main>`,
    });
    expect(result.foreign).toEqual([]);
  });

  it("Werbung im iframe zwischen Liste und fremdem „Mehr“: kein Klick", async () => {
    const result = await run({
      lateMs: 2_000,
      html: `${main}<iframe srcdoc="<p>Erfundene Werbung 9,99 €</p>" width="300" height="100"></iframe>
<span id="werbung-mehr" role="button">Mehr</span></main>`,
    });
    expect(result.foreign).toEqual([]);
  });

  it("Empfehlungen im Shadow DOM zwischen Liste und fremdem „Mehr“: kein Klick", async () => {
    const result = await run({
      lateMs: 2_000,
      html: `${main}<div id="host"></div><span id="empfehlungen-mehr" role="button">Mehr</span></main>
<script>
  document.getElementById("host").attachShadow({ mode: "open" }).innerHTML =
    "<h2>Das könnte dir gefallen</h2><p>Erfundene Empfehlung 4,99 €</p>";
</script>`,
    });
    expect(result.foreign).toEqual([]);
  });

  it("Gegenprobe (grün): „Mehr“ in details/summary, contenteditable oder mit Zero-Width-Zeichen nach der Liste wird nicht geklickt (mehrdeutig: kein Klick)", async () => {
    const result = await run({
      html: `${main}<details><summary id="sum">Mehr</summary><p>x</p></details>
<div contenteditable id="edit">Mehr</div><span id="zw" role="button">Mehr​</span></main>`,
    });
    expect(result.foreign).toEqual([]);
  });
});
