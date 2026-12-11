/**
 * Erfundene Temu-Seite für die Tests des Rezepts temu-de, ohne Portal: „Deine Bestellungen“ lädt ihre Bestellungen
 * wie Temu über `/api/bg/aristotle/user_order_list`; weitere lädt erst ein Klick auf „Mehr“, Scrollen nicht. Alle
 * Werte sind erfunden.
 */
import type { Browser, Page } from "playwright";
import temu from "../recipes/de/temu/recipe.ts";
import type { BrowserContextForRecipe } from "../src/recipe/contract.ts";

/** Erfundene Bestellung n, je höher n, desto älter (ein Tag je Nummer) */
export function fakeOrder(n: number, status = "Zugestellt") {
  return {
    parent_order_sn: `PO-TEST-${String(n).padStart(4, "0")}`,
    parent_order_time: 1_793_574_000 - n * 86_400,
    status_prompt: status,
    price_desc: { currency: "EUR", display_amount: "12,34" },
  };
}

export const orderDay = (n: number) =>
  new Date(fakeOrder(n).parent_order_time * 1000).toISOString().slice(0, 10);

export interface FakeResponse {
  status?: number;
  contentType?: string;
  body: string;
}

export const list = (orders: unknown[], hasNext: boolean): FakeResponse => ({
  body: JSON.stringify({ view_orders: orders, has_next_page: hasNext }),
});

interface FakeOrders {
  /** Antworten, nach dem Namen im Aufruf (`?p=…`) */
  responses: Record<string, FakeResponse>;
  /**
   * Diese Antworten lädt die Seite beim Öffnen, nacheinander: Name (Bestellliste von Temu) oder volle Adresse. Mit
   * „~“ davor lädt die Seite die Antwort, zeigt aber keine Karte dazu (sie gehört nicht zur Liste)
   */
  onLoad: string[];
  /** Je Klick auf „Mehr“ die nächste Gruppe von Antworten; danach lädt ein Klick nichts mehr */
  onMore?: string[][];
  /**
   * Als was die Seite „Mehr“ unter der Liste baut (Standard: button mit Pfeil); false: gar nicht, andere „Mehr“
   * bleiben
   */
  moreAs?: "button" | "div" | false;
  /** Der Knopf erscheint erst so viele ms nach den ersten Antworten (Temu rendert langsam) */
  moreDelayMs?: number;
  /** Ein Cookie-Hinweis über der ganzen Seite verdeckt den Knopf */
  overlay?: boolean;
  /** Unter dem Knopf stehen ein Formular mit einem Knopf „Mehr“ und ein Submit-Knopf „Mehr“ außerhalb davon */
  form?: boolean;
  /** Ein „Mehr“ ohne Mausereignisse liegt über einem Knopf „Erneut kaufen“ (beides unter dem Knopf) */
  ghost?: boolean;
  /** Der Knopf steht zweimal da, es gibt also keinen eindeutigen */
  twice?: boolean;
}

/**
 * Erfundene Seite „Deine Bestellungen“. Sie zeigt zu jeder geladenen Bestellung eine Karte mit Nummer, „Quittung
 * ansehen“ und einem Aktionsmenü „Mehr“. Wie auf der echten Seite stehen die Karten und der Knopf „Mehr“ im selben
 * Behälter, der Knopf nach der letzten Karte; beim Laden ersetzt ihn ein Spinner; drumherum weitere Elemente mit dem Text „Mehr“: Kopfmenü, Fußzeile, verstecktes Mobilmenü und
 * „Mehr erfahren“. Jeder Klick auf eines davon zählt in `otherClicks`, der Klick auf den Knopf in `moreClicks`.
 */
export async function openFakeOrders(browser: Browser, fake: FakeOrders): Promise<Page> {
  const page = await browser.newPage();
  // Jeder Aufruf mit `?p=` wird hier beantwortet, auch an fremde Hosts: nichts geht ins Netz
  await page.route(
    (url) => url.searchParams.has("p"),
    (route) => {
      const name = new URL(route.request().url()).searchParams.get("p") ?? "";
      const response = fake.responses[name];
      if (!response) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({
        status: response.status ?? 200,
        contentType: response.contentType ?? "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: response.body,
      });
    },
  );
  const moreAs = fake.moreAs ?? "button";
  const more =
    moreAs === false
      ? ""
      : moreAs === "div"
        ? '<div id="more">Mehr</div>'
        : '<button id="more">Mehr <svg width="12" height="12"><path d="M2 4l4 4 4-4"/></svg></button>';
  // Nach dem Knopf, im selben Behälter
  const below = [
    '<a class="other" href="#">Mehr</a>',
    fake.form
      ? '<form action="https://www.temu.com/api/order/cancel" method="post"><button type="button" class="other">Mehr</button></form><button type="submit" form="cancel" class="other">Mehr</button>'
      : "",
    fake.ghost
      ? '<div class="other" style="position:absolute;top:900px;left:0;z-index:1;pointer-events:none">Mehr</div><button class="other" style="position:absolute;top:900px;left:0">Erneut kaufen</button>'
      : "",
  ].join("");
  const overlay = fake.overlay
    ? '<div style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9">Cookies? <button class="other">Ablehnen</button></div>'
    : "";
  await page.route("https://www.temu.com/bgt_orders.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><nav><a class="other" href="#">Mehr</a></nav>
<section><div><span class="other">Mehr</span></div>
<main id="list" style="min-height: 800px"><h1>Deine Bestellungen</h1>
<div id="slot"></div>
${below}</main></section>
<button class="other">Mehr erfahren</button>
${overlay}
<footer><a class="other" href="#">Mehr</a></footer>
<div style="display: none"><a class="other" href="#">Mehr</a></div>
<script>
  const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
  const list = document.getElementById("list");
  const slot = document.getElementById("slot");
  const render = (text) => {
    try {
      for (const order of JSON.parse(text).view_orders) {
        if (typeof order?.parent_order_sn !== "string") continue;
        const sn = order.parent_order_sn;
        slot.insertAdjacentHTML("beforebegin", '<div class="card">' + sn
          + ' <a href="/bgt_order_receipt.html?parent_order_sn=' + sn + '">Quittung ansehen</a>'
          + ' <span class="other" role="button">Mehr</span></div>');
      }
    } catch {}
  };
  const url = (name) => {
    const plain = name.replace(/^~/, "");
    return plain.startsWith("https:") ? plain : "/api/bg/aristotle/user_order_list?p=" + plain;
  };
  const load = (names) => names.reduce((prev, name) => prev
    .then(() => fetch(url(name)))
    .then((r) => r.text(), () => null)
    .then((text) => { if (text && !name.startsWith("~")) render(text); })
    .then(pause), Promise.resolve());
  const groups = ${JSON.stringify(fake.onMore ?? [])};
  let next = 0;
  window.moreClicks = 0;
  window.otherClicks = 0;
  document.addEventListener("click", (e) => {
    if (e.target.closest(".other")) { e.preventDefault(); window.otherClicks++; }
  });
  const show = () => {
    slot.innerHTML = ${JSON.stringify(fake.twice ? more + more : more)};
    slot.firstElementChild?.addEventListener("click", () => {
      window.moreClicks++;
      // Beim Laden steht ein Spinner statt des Knopfs
      slot.innerHTML = '<div class="spinner">…</div>';
      (next < groups.length ? load(groups[next++]) : Promise.resolve()).then(() => setTimeout(show, 150));
    });
  };
  load(${JSON.stringify(fake.onLoad)}).then(() => setTimeout(show, ${fake.moreDelayMs ?? 0}));
</script>`,
    }),
  );
  return page;
}

/** Ruft das Rezept auf der erfundenen Seite ab wie die App; Schritte laufen direkt, das Protokoll wird gesammelt */
export async function fetchInvoices(page: Page, since = "2020-01-01") {
  const log: string[] = [];
  const ctx = {
    page,
    step: <T>(_name: string, fn: () => Promise<T> | T) => Promise.resolve(fn()),
    log: (line: string) => log.push(line),
  } as unknown as BrowserContextForRecipe;
  const invoices = await temu.listInvoices(ctx, { since });
  return { ids: invoices.map((i) => i.id), log };
}

export const sn = (...numbers: number[]) => numbers.map((n) => fakeOrder(n).parent_order_sn);
