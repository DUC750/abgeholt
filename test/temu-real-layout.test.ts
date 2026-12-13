/**
 * Rezept temu-de auf dem Aufbau der echten Bestellseite (Stand 2026-12): Die Bestellkarten und der Knopf „Mehr“ sind
 * Kinder desselben Behälters, die Nummer steht als reiner Text tief in der Karte (kein Link zur Quittung), der Knopf
 * ist ein `div` mit `role="button"`, und in der Kopfnavigation steht ein weiteres „Mehr“. Die Klassen sind bei Temu
 * gehasht und ändern sich; das Rezept darf sie nie nennen. Nachgebaut mit erfundenen Nummern im Format der echten:
 * „PO-“, drei Ziffern, „-“, siebzehn Ziffern. Nichts geht ins Netz.
 */
import { readFileSync } from "node:fs";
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

/** Erfundene Bestellnummer im Format der echten, dieselbe in der Antwort und auf der Karte */
const realSn = (n: number) => `PO-123-${String(n).padStart(17, "0")}`;
const order = (n: number) => ({ ...fakeOrder(n), parent_order_sn: realSn(n) });

const pages: Record<string, { orders: number[]; next: boolean }> = {
  "1": { orders: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], next: true },
  "2": { orders: [11, 12, 13], next: false },
};

async function openRealLayout() {
  const page = await browser.newPage();
  const clicked: string[] = [];
  await page.exposeBinding("report", (_source, id: string) => {
    clicked.push(id);
  });
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><p>Andere Seite</p>" }),
  );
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
<div id="root"><div class="_3xHeader"><div role="navigation"><div class="mainContent"><div class="_2nav">
<div role="button" id="kopf"><span class="_3BZnxvA4">Mehr</span></div></div></div></div></div>
<div class="_1zY-dOWw" id="list"></div></div>
<script>
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[id]");
    window.report(el ? el.id : e.target.tagName);
  }, true);
  const list = document.getElementById("list");
  const render = (text) => {
    for (const o of JSON.parse(text).view_orders) {
      const card = document.createElement("div");
      card.className = "_2DCuXnC8 _3XuYgWk7";
      card.innerHTML = '<div class="_3mkhPT0m"><div class="_3VQB0npX"><span class="_2tnFgQdq">'
        + '<span class="_VlINftPl"><span>' + o.parent_order_sn + '</span></span></span></div></div>'
        + '<div class="_2kT">Erfundener Artikel, Händler Beispiel</div>';
      list.append(card);
    }
  };
  let next = 2;
  const showMore = () => {
    list.insertAdjacentHTML("beforeend", '<div class="_1TSp4WaP"><div class="_ERAkIiIw" role="button" id="more"><span>Mehr</span></div></div>');
    document.getElementById("more").addEventListener("click", () => {
      document.querySelector("._1TSp4WaP").remove();
      fetch("/api/bg/aristotle/user_order_list?p=" + next++).then((r) => r.text())
        .then((t) => { render(t); setTimeout(showMore, 200); });
    });
  };
  fetch("/api/bg/aristotle/user_order_list?p=1").then((r) => r.text())
    .then((t) => { render(t); setTimeout(showMore, 200); });
</script>`,
    }),
  );
  return { page, clicked };
}

describe("Rezept temu-de: echter Aufbau der Temu-Bestellseite (Stand 2026-12)", () => {
  it("die erfundenen Nummern haben das Format der echten", () => {
    expect(realSn(7)).toMatch(/^PO-\d{3}-\d{17}$/);
    expect(order(7).parent_order_sn).toBe(realSn(7));
  });

  it("klickt den Knopf „Mehr“ im Behälter der Karten, lädt Seite 2 und lässt das „Mehr“ der Navigation in Ruhe", async () => {
    const { page, clicked } = await openRealLayout();
    const orders = await loadOrders(page, "2020-01-01", { waitMs: 4_000 });
    expect(orders.map((o) => o.parent_order_sn)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(realSn),
    );
    expect(clicked).toEqual(["more"]);
    await page.close();
  });

  it("nennt keine Klasse der echten Seite im Rezept (sie ändern sich)", () => {
    const source = readFileSync(new URL("../recipes/de/temu/recipe.ts", import.meta.url), "utf8");
    for (const hashed of [
      "_1zY-dOWw",
      "_2DCuXnC8",
      "_3XuYgWk7",
      "_1TSp4WaP",
      "_ERAkIiIw",
      "_3BZnxvA4",
    ])
      expect(source).not.toContain(hashed);
  });
});
