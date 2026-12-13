/**
 * Rezept temu-de: der Knopf „Mehr“ unter der Liste auf erfundenen Seiten, deren Bestellkarten die Bestellnummer in
 * verschiedenen Formen zeigen („Bestellnummer: PO-…“, verschachtelt, geteilt, nur als Attribut).
 * Alle Werte sind erfunden, nichts geht ins Netz.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOrders } from "../recipes/de/temu/recipe.ts";
import { type FakeResponse, fakeOrder, list } from "./temu-fake.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

interface Fake {
  responses: Record<string, FakeResponse>;
  onLoad: string[];
  onMore: string[][];
  /** Seite mit `<div id="list">` (Karten) und darin `<div id="slot">` (Knopf, nach den Karten) */
  shell: string;
  /** JS-Ausdruck `(sn) => html` für eine Karte */
  card: string;
  /** Der Knopf erscheint erst so viele ms nach den ersten Antworten */
  moreDelayMs?: number;
  /** Beim Laden steht ein Spinner statt des Knopfs, der Knopf kommt so viele ms nach der Antwort wieder */
  respawnMs?: number;
  /** Nur so viele Karten bleiben im DOM (virtualisierte Liste) */
  keep?: number;
}

const BUTTON =
  '<button id="more">Mehr <svg width="12" height="12"><path d="M2 4l4 4 4-4"/></svg></button>';

async function openPage(fake: Fake): Promise<Page> {
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><p>Andere Seite</p>" }),
  );
  await page.route(
    (url) => url.pathname === "/api/bg/aristotle/user_order_list",
    (route) => {
      const name = new URL(route.request().url()).searchParams.get("p") ?? "";
      const r = fake.responses[name];
      if (!r) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ contentType: "application/json", body: r.body });
    },
  );
  await page.route("https://www.temu.com/bgt_orders.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html>${fake.shell}
<script>
  const card = ${fake.card};
  const keep = ${JSON.stringify(fake.keep ?? null)};
  const listEl = document.getElementById("list");
  const slot = document.getElementById("slot");
  // Wie auf der echten Seite steht der Knopf im Behälter der Karten, nach der letzten Karte
  const put = (html) => listEl.contains(slot) ? slot.insertAdjacentHTML("beforebegin", html) : listEl.insertAdjacentHTML("beforeend", html);
  const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
  const render = (text) => {
    try {
      for (const o of JSON.parse(text).view_orders) put(card(o.parent_order_sn));
      if (keep !== null) while ([...listEl.children].filter((c) => c !== slot).length > keep) listEl.firstElementChild.remove();
    } catch {}
  };
  const load = (names) => names.reduce((prev, name) => prev
    .then(() => fetch("/api/bg/aristotle/user_order_list?p=" + name))
    .then((r) => r.text(), () => null)
    .then((t) => { if (t) render(t); })
    .then(pause), Promise.resolve());
  const groups = ${JSON.stringify(fake.onMore)};
  let next = 0;
  window.moreClicks = 0;
  window.otherClicks = 0;
  document.addEventListener("click", (e) => {
    if (e.target.closest(".other")) { e.preventDefault(); window.otherClicks++; }
  }, true);
  const respawn = ${JSON.stringify(fake.respawnMs ?? null)};
  const show = () => {
    slot.innerHTML = ${JSON.stringify(BUTTON)};
    slot.firstElementChild.addEventListener("click", () => {
      window.moreClicks++;
      const done = next < groups.length ? load(groups[next++]) : Promise.resolve();
      if (respawn !== null) {
        slot.innerHTML = '<div class="spinner">…</div>';
        done.then(() => setTimeout(show, respawn));
      }
    });
  };
  load(${JSON.stringify(fake.onLoad)}).then(() => setTimeout(show, ${fake.moreDelayMs ?? 0}));
</script>`,
    }),
  );
  return page;
}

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

/** Karte wie auf der echten Seite: Kopf mit „Bestellnummer: …“, Quittung, Aktionsmenü „Mehr“ */
const realCard = `(sn) => '<div class="card"><div class="head"><span>Bestellnummer: ' + sn + '</span></div>'
  + '<div class="actions"><a href="/bgt_order_receipt.html?parent_order_sn=' + sn + '">Quittung ansehen</a>'
  + ' <span class="other" role="button">Mehr</span></div></div>'`;
/** Dieselbe Karte ohne Link zur Quittung (etwa unbezahlt oder Link nur per Skript) */
const cardNoLink = (number: string) =>
  `(sn) => '<div class="card"><div class="head">${number}</div><div class="actions"><span class="other" role="button">Mehr</span></div></div>'`;
const shell = `<nav><span class="other" role="button">Mehr</span></nav>
<main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div></div></main>
<footer><a class="other" href="#">Mehr</a></footer>`;

describe("Rezept temu-de, Knopf „Mehr“: Karten „Bestellnummer: PO-…“ mit Menü und Quittung", () => {
  it("Wettlauf: klickt kein Karten- oder Kopfmenü, während der Knopf beim Laden fehlt", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      card: realCard,
      moreDelayMs: 1_000,
      respawnMs: 1_000,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 5_000 }).catch((e) => e);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("verstecktes „Mehr“, Fußzeilen-Link und Submit-Knopf nach dem Knopf stören nicht", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<main><div id="list"><div id="slot"></div>
<div style="display:none"><button class="other">Mehr</button></div>
<a class="other" href="#">Mehr</a>
<form action="https://www.temu.com/api/order/cancel" method="post"><button class="other">Mehr</button></form>
<button type="submit" form="x" class="other">Mehr</button></div></main>`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => e);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("verdeckter Knopf: kein Klick, Meldung „lässt sich nicht klicken“", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `${shell}<div style="position:fixed;inset:0;background:rgba(0,0,0,.5)">Cookies? <button class="other">Ablehnen</button></div>`,
      card: realCard,
    });
    const error: Error = await loadOrders(page, "2020-01-01", { waitMs: 1_500 }).catch((e) => e);
    expect(error.message).toMatch(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });
});

describe("Rezept temu-de, Knopf „Mehr“: Anker an der Bestellnummer", () => {
  it.each([
    ["mit geschütztem Leerzeichen", `'Bestellnummer:\\u00a0' + sn`],
    [
      "in einem tiefer verschachtelten Element",
      `'<p><b>Bestellnummer:</b> <span><i>' + sn + '</i></span></p>'`,
    ],
  ])("klickt richtig, Nummer %s, ohne Link zur Quittung", async (_name, number) => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      card: `(sn) => '<div class="card"><div class="head">' + ${number} + '</div><div class="actions"><span class="other" role="button">Mehr</span></div></div>'`,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => e);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it.each([
    [
      "in zwei Elemente geteilt",
      `'<span>' + sn.slice(0, 6) + '</span><span>' + sn.slice(6) + '</span>'`,
    ],
    ["mit Leerzeichen gruppiert", `sn.replace(/-/g, ' ')`],
    [
      "nur als data-Attribut eines Kopier-Knopfs",
      `'<button class="other" data-copy="' + sn + '">Kopieren</button>'`,
    ],
    ["nur als value eines input", `'<input readonly value="' + sn + '">'`],
    ["nur als Nummer einer Teilbestellung", `'Bestellnummer: SUB-' + sn.slice(-4) + '-01'`],
  ])("klickt nichts und meldet es laut, Nummer %s (fail-closed)", async (_name, number) => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      card: `(sn) => '<div class="card"><div class="head">' + ${number} + '</div><div class="actions"><span class="other" role="button">Mehr</span></div></div>'`,
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_500 })).rejects.toThrow(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });

  it("Nummer zusätzlich in einer Benachrichtigung im Kopf: kein falscher Klick", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<header><div class="toast">Bestellnummer: ${fakeOrder(1).parent_order_sn} wurde versandt <span class="other" role="button">Mehr</span></div></header>
<main><div id="list"><div id="slot"></div></div></main>`,
      card: realCard,
    });
    await loadOrders(page, "2020-01-01", { waitMs: 1_500 }).catch((e) => e);
    expect((await clicks(page)).other).toBe(0);
    await page.close();
  });

  it("virtualisierte Liste (alte Karten fliegen aus dem DOM) lädt alles", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      card: realCard,
      keep: 2,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => e);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("eine einzelne Karte ist keine Reihe: kein Klick auf ihr Aktionsmenü, laute Meldung", async () => {
    const page = await openPage({
      responses: {
        "1": list([fakeOrder(1)], true),
        "2": list([fakeOrder(2)], false),
      },
      onLoad: ["1"],
      onMore: [["2"]],
      shell,
      // Unbezahlte Bestellung oder Link zur Quittung nur per Skript: die Karte hat keinen Link mit der Nummer
      card: cardNoLink(`<span>Bestellnummer: ' + sn + '</span>`),
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_500 })).rejects.toThrow(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });

  it("klickt nicht das Aktionsmenü „Mehr“, wenn die virtualisierte Liste nur eine Karte im DOM hält", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      // Die Liste hält nur die neueste Karte im DOM, der Knopf kommt etwas später
      card: cardNoLink(`<span>Bestellnummer: ' + sn + '</span>`),
      keep: 1,
      moreDelayMs: 1_000,
    });
    await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => e);
    expect((await clicks(page)).other).toBe(0);
    await page.close();
  });

  it("eine Bestellung mit Link zur Quittung: kein Klick, laute Meldung (fail-closed)", async () => {
    const page = await openPage({
      responses: { "1": list([fakeOrder(1)], true), "2": list([fakeOrder(2)], false) },
      onLoad: ["1"],
      onMore: [["2"]],
      shell,
      card: realCard,
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_500 })).rejects.toThrow(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });

  it("Knopf außerhalb des Elternelements der Liste: kein Klick, laute Meldung (fail-closed)", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<main><div class="wrap"><div class="inner"><div id="list"></div></div></div><div class="foot"><div id="slot"></div></div></main>`,
      card: realCard,
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_500 })).rejects.toThrow(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });

  it("Wettlauf: klickt kein „Mehr“ in einem durchsichtigen Menü (opacity am Elternelement), solange der Knopf fehlt", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<main><div id="list"><div id="slot"></div><div class="menu" style="opacity:0"><span class="other" role="button">Mehr</span></div></div></main>`,
      card: realCard,
      moreDelayMs: 1_000,
    });
    await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => e);
    expect((await clicks(page)).other).toBe(0);
    await page.close();
  });
});

describe("Rezept temu-de, Knopf „Mehr“: Unsichtbares, Fußzeile und versteckte Kopien", () => {
  it("unsichtbare, durchsichtige und außerhalb des Bereichs liegende „Mehr“ (keine Links) stören nicht", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<main><div id="list"><div id="slot"></div>
<div style="display:none"><span class="other" role="button">Mehr</span></div>
<span class="other" role="button" style="visibility:hidden">Mehr</span>
<span class="other" role="button" style="opacity:0">Mehr</span></div></main>
<aside><span class="other" role="button">Mehr</span></aside>`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => e);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("eine versteckte Kopie der Bestellnummer außerhalb der Liste verhindert das Nachladen nicht", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `${shell}<div style="display:none">Bestellnummer: ${fakeOrder(1).parent_order_sn}</div>`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => e);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("eine Meldung mit bekannter Bestellnummer im Kopf ist keine Karte: der Knopf wird geklickt, nicht die Fußzeile", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<header>Bestellnummer: ${fakeOrder(1).parent_order_sn} wurde versandt</header>
<main><div id="list"><div id="slot"></div></div></main>
<footer><span class="other" role="button">Mehr</span></footer>`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => e);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("eine versteckte Kopie der ganzen Liste nach dem Knopf verschiebt den Anker nicht", async () => {
    const copy = [fakeOrder(1), fakeOrder(2)]
      .map(
        (o) =>
          `<div class="card">Bestellnummer: ${o.parent_order_sn} <span class="other" role="button">Mehr</span></div>`,
      )
      .join("");
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `${shell}<div style="display:none">${copy}</div>`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => e);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });
});
