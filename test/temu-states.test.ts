/**
 * Rezept temu-de: Karten mit Zustandsklassen, erste Seite mit nur einer Bestellung, gleich gebaute Hüllen um Kopf
 * und Liste und Teile des Aufbaus, die der Anker beachten muss. Erfundene Seiten, alle Werte erfunden, nichts
 * geht ins Netz.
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
  // (Das Element mit der id end markiert, wo die Karten enden, wenn zwischen Karten und Knopf noch etwas steht)
  const end = document.getElementById("end") ?? slot;
  const put = (html) => listEl.contains(end) ? end.insertAdjacentHTML("beforebegin", html) : listEl.insertAdjacentHTML("beforeend", html);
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
const shell = `<nav><span class="other" role="button">Mehr</span></nav>
<main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div></div></main>
<footer><a class="other" href="#">Mehr</a></footer>`;

/** Karte wie realCard, aber mit zusätzlicher Zustandsklasse für die Bestellungen, deren Nummer auf `ends` endet */
const stateCard = (ends: string[], extra: string) => `(sn) => '<div class="card'
  + (${JSON.stringify(ends)}.some((e) => sn.endsWith(e)) ? ' ${extra}' : '') + '">'
  + '<div class="head"><span>Bestellnummer: ' + sn + '</span></div>'
  + '<div class="actions"><a href="/bgt_order_receipt.html?parent_order_sn=' + sn + '">Quittung ansehen</a>'
  + ' <span class="other" role="button">Mehr</span></div></div>'`;

const threeFirst = {
  "1": list([fakeOrder(1), fakeOrder(2), fakeOrder(3)], true),
  "2": list([fakeOrder(4), fakeOrder(5), fakeOrder(6)], true),
  "3": list([fakeOrder(7), fakeOrder(8)], false),
};

describe("Rezept temu-de, Knopf „Mehr“: Karten mit Zustandsklassen", () => {
  it("letzte Karte der Seite mit eigener Zustandsklasse (storniert): lädt trotzdem alle", async () => {
    const page = await openPage({
      responses: threeFirst,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      // Die älteste Bestellung jeder Seite ist storniert und grau
      card: stateCard(["0003", "0006"], "card--storniert"),
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(orders).toHaveLength(8);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    await page.close();
  });

  it("erste Karte hervorgehoben (neu), die übrigen gleich: lädt alle", async () => {
    const page = await openPage({
      responses: threeFirst,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      card: stateCard(["0001"], "card--neu"),
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(orders).toHaveLength(8);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    await page.close();
  });

  it("jede Karte trägt ihren Zustand als Klasse (zugestellt, versandt): lädt alle", async () => {
    const page = await openPage({
      responses: threeFirst,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      card: stateCard(["1", "3", "5", "7"], "card--versandt"),
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(orders).toHaveLength(8);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    await page.close();
  });
});

describe("Rezept temu-de, Knopf „Mehr“: erste Seite mit nur einer Bestellung", () => {
  it("eine Bestellung und has_next ist keine Reihe: kein Klick, laute Meldung", async () => {
    const page = await openPage({
      responses: {
        "1": list([fakeOrder(1)], true),
        "2": list([fakeOrder(2), fakeOrder(3)], false),
      },
      onLoad: ["1"],
      onMore: [["2"]],
      shell,
      card: realCard,
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 1_500 })).rejects.toThrow(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });

  it("eine Bestellung und has_next, Bestellung vor since: kein Nachladen, kein Fehler", async () => {
    const page = await openPage({
      responses: { "1": list([fakeOrder(1)], true), "2": list([fakeOrder(2)], false) },
      onLoad: ["1"],
      onMore: [["2"]],
      shell,
      card: realCard,
    });
    const orders = await loadOrders(page, "2099-01-01", { waitMs: 1_500 }).catch((e) => String(e));
    expect(orders).toHaveLength(1);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });
});

/** Kopf und Liste je in einer Hülle gleicher Gestalt (React-Layout ohne Klassen) */
const sameWrappers = (aside: string) => `<div id="app">
<div><div class="toast">Bestellnummer: ${fakeOrder(1).parent_order_sn} wurde versandt</div></div>
<div><main><h1>Deine Bestellungen</h1><div id="list"><div id="slot"></div></div></main></div>
${aside}</div>`;

describe("Rezept temu-de, Knopf „Mehr“: Meldung im Kopf in einer Hülle gleicher Gestalt wie die Liste", () => {
  it("lädt normal nach (auch bei gleich gebauten Hüllen)", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: sameWrappers(""),
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(orders).toHaveLength(6);
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    await page.close();
  });

  it("klickt nicht das „Mehr“ einer Seitenleiste nach der Hülle der Liste", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: sameWrappers(
        '<aside class="side"><span class="other" role="button">Mehr</span></aside>',
      ),
      card: realCard,
    });
    await loadOrders(page, "2020-01-01", { waitMs: 1_500 }).catch((e) => String(e));
    expect((await clicks(page)).other).toBe(0);
    await page.close();
  });
});

const cardIn = (inner: string) =>
  `(sn) => '<div class="card"><div class="head">Bestellnummer: ' + sn + '</div>${inner}'
  + '<div class="actions"><span class="other" role="button">Mehr</span></div></div>'`;

describe("Rezept temu-de, Knopf „Mehr“: was als Bestellnummer der Karte zählt", () => {
  it("steht die Nummer nur im Link „Quittung ansehen“, lädt es trotzdem alle", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      card: `(sn) => '<div class="card"><a href="/bgt_order_receipt.html?parent_order_sn=' + sn + '">Quittung ansehen</a>'
        + ' <span class="other" role="button">Mehr</span></div>'`,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it.each([
    ["Text", `'<span style="display:none">${fakeOrder(1).parent_order_sn}</span>'`],
    [
      "Link",
      `'<a style="display:none" href="/bgt_order_receipt.html?parent_order_sn=${fakeOrder(1).parent_order_sn}">Quittung</a>'`,
    ],
    ["durchsichtiger Text", `'<span style="opacity:0">${fakeOrder(1).parent_order_sn}</span>'`],
    [
      "unsichtbarer Text",
      `'<span style="visibility:hidden">${fakeOrder(1).parent_order_sn}</span>'`,
    ],
  ])("ein versteckter %s mit fremder Nummer in jeder Karte zählt nicht", async (_name, inner) => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell,
      card: cardIn(`' + ${inner} + '`),
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("eine Nummer, die in einer anderen steckt (PO-1 in PO-10), zählt als die längere", async () => {
    const order = (n: number, number: string) => ({ ...fakeOrder(n), parent_order_sn: number });
    const page = await openPage({
      responses: {
        "1": list([order(1, "PO-1"), order(2, "PO-10")], true),
        "2": list([order(3, "PO-11"), order(4, "PO-2")], false),
      },
      onLoad: ["1"],
      onMore: [["2"]],
      shell,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(await clicks(page)).toEqual({ more: 1, other: 0 });
    expect(orders).toHaveLength(4);
    await page.close();
  });
});

describe("Rezept temu-de, Knopf „Mehr“: Aufbau um die Liste", () => {
  it("eine kleinere Reihe mit Nummern vor der Liste (zuletzt bestellt) verdrängt die Liste nicht", async () => {
    const page = await openPage({
      responses: threeFirst,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<div class="strip"><div class="chip">${fakeOrder(1).parent_order_sn}</div><div class="chip">${fakeOrder(2).parent_order_sn}</div></div>
${shell}`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(8);
    await page.close();
  });

  it("eine versteckte Kopie der Liste vor der Liste verdrängt sie nicht", async () => {
    const copy = [fakeOrder(1), fakeOrder(2)]
      .map((o) => `<div class="card">Bestellnummer: ${o.parent_order_sn}</div>`)
      .join("");
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<div style="display:none">${copy}</div>${shell}`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("ein „Mehr“ im Behälter vor den Karten (Filter) wird nicht geklickt", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<main><div id="list"><div class="other" role="button">Mehr</div><div id="slot"></div></div></main>`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it.each(["opacity:0", "visibility:hidden"])(
    "ein zweites „Mehr“ mit %s am Elternelement zählt nicht",
    async (style) => {
      const page = await openPage({
        responses: threePages,
        onLoad: ["1"],
        onMore: [["2"], ["3"]],
        shell: `<main><div id="list"><div id="slot"></div><div style="${style}"><div class="other" role="button">Mehr</div></div></div></main>`,
        card: realCard,
      });
      const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) =>
        String(e),
      );
      expect(await clicks(page)).toEqual({ more: 2, other: 0 });
      expect(orders).toHaveLength(6);
      await page.close();
    },
  );

  it("versteckter Text zwischen Liste und Knopf sperrt nicht", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<main><div id="list"><div id="end"></div><div style="display:none">Versteckter Hinweis</div><div id="slot"></div></div></main>`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("versteckte Bilder zwischen Liste und Knopf sperren nicht", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<main><div id="list"><div id="end"></div><img alt="" style="display:none" width="9" height="9">
<svg width="9" height="9" style="visibility:hidden"><path d="M0 0h9v9z"/></svg><div id="slot"></div></div></main>`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("ein „Mehr“ in einem Formular, das kein Bedienelement ist, wird nicht geklickt", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<main><div id="list"><div id="slot"></div>
<form action="https://www.temu.com/api/order/cancel" method="post"><div class="other" role="button">Mehr</div></form></div></main>`,
      card: realCard,
    });
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 3_000 }).catch((e) => String(e));
    expect(await clicks(page)).toEqual({ more: 2, other: 0 });
    expect(orders).toHaveLength(6);
    await page.close();
  });

  it("Liste direkt unter body: kein Klick auf ein „Mehr“ im Rest der Seite, laute Meldung", async () => {
    const page = await openPage({
      responses: threePages,
      onLoad: ["1"],
      onMore: [["2"], ["3"]],
      shell: `<div id="list"></div><div id="slot"></div><aside><span class="other" role="button">Mehr</span></aside>`,
      card: realCard,
      moreDelayMs: 1_500,
    });
    await expect(loadOrders(page, "2020-01-01", { waitMs: 3_000 })).rejects.toThrow(noMore);
    expect(await clicks(page)).toEqual({ more: 0, other: 0 });
    await page.close();
  });
});
