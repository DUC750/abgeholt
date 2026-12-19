/**
 * Rezept hdi-de im echten Chromium gegen einen erfundenen Posteingang unter www.hdi.de: Die Seite holt
 * `api/inbox?page=n&size=50`, zeigt eine Tabelle und je Seite einen Knopf mit der Seitenzahl. Alle Werte sind erfunden.
 */
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe from "../recipes/de/hdi/recipe.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

interface Doc {
  documentReferenceId: string;
  dateOfReceipt: string;
  subject: string;
  contractInfo: string;
}

/** n Dokumente, das neueste zuerst; jedes zehnte ist eine Rechnung */
function docs(n: number): Doc[] {
  return Array.from({ length: n }, (_, i) => ({
    documentReferenceId: `doc-${String(i).padStart(3, "0")}`,
    dateOfReceipt: new Date(Date.UTC(2026, 11, 1) - i * 86_400_000).toISOString(),
    subject: i % 10 === 0 ? "Rechnung zum Vertrag" : "Mitteilung",
    contractInfo: "Hausrat X-0000",
  }));
}

const PAGE = `<!doctype html><table><tbody id="rows"></tbody></table><nav id="pages"></nav><script>
  async function show(n) {
    const res = await fetch("api/inbox?page=" + n + "&size=50");
    const rows = await res.json();
    const total = Number(res.headers.get("x-total"));
    document.getElementById("rows").innerHTML = rows.map((r) =>
      '<tr><td>' + new Date(r.dateOfReceipt).toLocaleDateString("de-DE",
        { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }) +
      '</td><td><a data-id="' + r.documentReferenceId + '">' + r.subject + '</a></td><td>' +
      r.contractInfo + '</td></tr>').join("");
    document.getElementById("pages").innerHTML = Array.from({ length: Math.ceil(total / 50) },
      (_, i) => '<button data-page="' + (i + 1) + '">' + (i + 1) + '</button>').join("");
  }
  document.addEventListener("click", (e) => {
    const page = e.target.closest("button")?.dataset.page;
    if (page) show(Number(page));
    const id = e.target.closest("a")?.dataset.id;
    if (id) fetch("api/document/" + id);
  });
  show(1);
</script>`;

async function openFake(all: Doc[]): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ locale: "de-DE", timezoneId: "Europe/Berlin" });
  const page = await context.newPage();
  page.setDefaultTimeout(3000);
  await context.route("https://www.hdi.de/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/api/inbox")) {
      const n = Number(url.searchParams.get("page"));
      return route.fulfill({
        contentType: "application/json",
        headers: { "x-total": String(all.length) },
        body: JSON.stringify(all.slice((n - 1) * 50, n * 50)),
      });
    }
    if (url.pathname.includes("/api/document/"))
      return route.fulfill({
        contentType: "application/pdf",
        body: `%PDF-1.7 ${url.pathname.split("/").at(-1)}`,
      });
    return route.fulfill({ contentType: "text/html", body: PAGE });
  });
  return { page, context };
}

function ctxFor(page: Page, context: BrowserContext) {
  return browserContext(baseContext(recipe, { secrets: {} }), page, context);
}

describe("Rezept hdi-de im Browser: Posteingang lesen", () => {
  it("liest alle Seiten und nimmt nur „Rechnung zum Vertrag“ ab since", async () => {
    const { page, context } = await openFake(docs(120));
    try {
      const list = await recipe.listInvoices(ctxFor(page, context), { since: "2026-01-01" });
      expect(list.map((i) => i.id)).toEqual(
        docs(120)
          .filter((d) => d.subject === "Rechnung zum Vertrag" && d.dateOfReceipt >= "2026-01-01")
          .map((d) => d.documentReferenceId),
      );
    } finally {
      await context.close();
    }
  });

  it("endet bei genau 50 Dokumenten ohne zweite Seite, statt nach einem Knopf „2“ zu suchen", async () => {
    const { page, context } = await openFake(docs(50));
    try {
      const list = await recipe.listInvoices(ctxFor(page, context), { since: "2020-01-01" });
      expect(list).toHaveLength(5);
    } finally {
      await context.close();
    }
  });

  it("bricht bei einem Dokument ohne Eingangsdatum ab, statt es zu überspringen", async () => {
    const all = docs(3);
    all[1] = { ...(all[1] as Doc), dateOfReceipt: "" };
    const { page, context } = await openFake(all);
    try {
      await expect(
        recipe.listInvoices(ctxFor(page, context), { since: "2020-01-01" }),
      ).rejects.toThrow(/Eingangsdatum fehlt/);
    } finally {
      await context.close();
    }
  });
});

describe("Rezept hdi-de im Browser: Rechnung öffnen", () => {
  it("lädt auch eine Rechnung, die erst auf Seite 2 des Posteingangs steht", async () => {
    const { page, context } = await openFake(docs(60));
    try {
      const list = await recipe.listInvoices(ctxFor(page, context), { since: "2020-01-01" });
      const old = list.find((i) => i.id === "doc-050");
      expect(old).toBeDefined();
      const file = await recipe.download(ctxFor(page, context), old as NonNullable<typeof old>);
      expect(Buffer.from(file.bytes).toString()).toBe("%PDF-1.7 doc-050");
    } finally {
      await context.close();
    }
  });
});
