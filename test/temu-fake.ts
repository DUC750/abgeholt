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
  /** Diese Antworten lädt die Seite beim Öffnen, nacheinander: Name (Bestellliste von Temu) oder volle Adresse */
  onLoad: string[];
  /** Je Klick auf „Mehr“ die nächste Gruppe von Antworten; danach lädt ein Klick nichts mehr */
  onMore?: string[][];
  /** Als was die Seite „Mehr“ baut (Standard: button mit Pfeil); false: ganz ohne, auch ohne Menü „Mehr“ */
  moreAs?: "button" | "div" | false;
}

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
  await page.route("https://www.temu.com/bgt_orders.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><nav>${moreAs === false ? "" : '<a id="menu" href="#">Mehr</a>'}</nav>
<main style="height: 5000px">Deine Bestellungen</main>
<button id="decoy">Mehr erfahren</button>
${more}
<script>
  const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
  const load = (names) => names.reduce((prev, name) => prev
    .then(() => fetch(name.startsWith("https:") ? name : "/api/bg/aristotle/user_order_list?p=" + name))
    .then((r) => r.text(), () => {})
    .then(pause), Promise.resolve());
  load(${JSON.stringify(fake.onLoad)});
  const groups = ${JSON.stringify(fake.onMore ?? [])};
  let next = 0;
  window.moreClicks = 0;
  window.otherClicks = 0;
  for (const id of ["menu", "decoy"])
    document.getElementById(id)?.addEventListener("click", () => window.otherClicks++);
  document.getElementById("more")?.addEventListener("click", () => {
    window.moreClicks++;
    if (next < groups.length) load(groups[next++]);
  });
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
