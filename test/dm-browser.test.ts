/**
 * Rezept dm-de im echten Chromium gegen eine erfundene Seite „Meine Einkäufe“: Sie holt die Liste seitenweise als JSON
 * und den Kassenbon als PDF, wie account.dm.de. Alle Werte sind erfunden.
 */
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe, { type DmHistory, type DmPurchase, toInvoices } from "../recipes/de/dm/recipe.ts";
import { LoginRequiredError, RecipeStepError } from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

function ctxFor(page: Page, context: BrowserContext) {
  return browserContext(baseContext(recipe, { secrets: {} }), page, context);
}

const HISTORY = "https://purchasehistory-prod.services.dmtech.com";
const EBON = "https://ebon-prod.services.dmtech.com";

function purchase(id: string, date: string, more: Partial<DmPurchase> = {}): DmPurchase {
  return {
    id,
    purchaseType: "MARKET",
    dateTimePlaced: `${date}T12:00:00`,
    currency: "EUR",
    totalAmount: 8.25,
    ...more,
  };
}

const LIST_PAGE = `<!doctype html><h1>Meine Einkäufe</h1><button>Mehr laden</button><script>
  const state = { page: 0 };
  const load = () => fetch("${HISTORY}/v1/purchasehistory?page=" + state.page++);
  document.querySelector("button").addEventListener("click", load);
  load();
</script>`;

const RECEIPT_PAGE = `<!doctype html><button>Kassenbon anzeigen</button><script>
  document.querySelector("button").addEventListener("click", () => {
    window.open("about:blank");
    // Auch ein anderer Kassenbon wird geladen, und zwar zuerst
    fetch("${EBON}/api/customer/ebons/anderer/download");
    fetch("${EBON}/api/customer/ebons/" + location.pathname.split("/").pop() + "/download");
  });
</script>`;

/** Erfundenes dm; `pages` sind die Antworten der Liste, `status` ihr HTTP-Status, ohne Sitzung geht es zur Anmeldung */
async function openFake(
  pages: DmHistory[],
  { status = 200, ebonStatus = 200, session = true } = {},
) {
  const context = await browser.newContext({ locale: "de-DE", timezoneId: "Europe/Berlin" });
  const page = await context.newPage();
  const requested: number[] = [];
  const headers = { "access-control-allow-origin": "*" };
  await context.route("https://account.dm.de/**", (route) => {
    if (!session)
      return route.fulfill({
        contentType: "text/html",
        body: `<script>location.href = "https://signin.dm.de/"</script>`,
      });
    const receipt = new URL(route.request().url()).pathname.startsWith("/ebons/");
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: receipt ? RECEIPT_PAGE : LIST_PAGE,
    });
  });
  await context.route("https://signin.dm.de/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Anmelden</h1>" }),
  );
  await context.route(`${HISTORY}/**`, (route) => {
    const index = Number(new URL(route.request().url()).searchParams.get("page"));
    requested.push(index);
    return route.fulfill({ status, headers, json: pages[index] ?? {} });
  });
  await context.route(`${EBON}/**`, (route) =>
    route.fulfill({
      status: ebonStatus,
      headers,
      contentType: "application/pdf",
      body: `%PDF-1.7 ${new URL(route.request().url()).pathname.split("/").at(-2)}`,
    }),
  );
  return { page, context, requested };
}

async function list(pages: DmHistory[], since: string, options = {}) {
  const { page, context, requested } = await openFake(pages, options);
  try {
    return {
      invoices: await recipe.listInvoices(ctxFor(page, context), { since }),
      requested,
    };
  } finally {
    await context.close();
  }
}

describe("Rezept dm-de: Einkäufe umwandeln", () => {
  it("nimmt Einkäufe im Markt ab since, je Kennung einmal, mit Betrag in Cent", () => {
    const invoices = toInvoices(
      [
        purchase("bon-3", "2026-11-03", { totalAmount: 19.99 }),
        purchase("bon-3", "2026-11-03", { totalAmount: 19.99 }),
        purchase("online", "2026-11-02", { purchaseType: "ONLINE" }),
        purchase("bon-1", "2026-10-31"),
      ],
      "2026-11-01",
    );
    expect(invoices).toEqual([
      {
        id: "bon-3",
        date: "2026-11-03",
        total: 1999,
        title: "dm Kassenbon 03.11.2026",
      },
    ]);
  });

  it("übernimmt negative Beträge und nennt nur eine andere Währung als EUR", () => {
    const [invoice] = toInvoices(
      [purchase("a", "2026-11-03", { totalAmount: -8.25, currency: "CHF" })],
      "2026-11-01",
    );
    expect(invoice).toMatchObject({ total: -825, currency: "CHF" });
  });

  it("bricht ab, wenn Datum, Art, Kennung oder Betrag fehlt", () => {
    const since = "2026-11-01";
    expect(() => toInvoices([purchase("a", "2026-11-03", { purchaseType: null })], since)).toThrow(
      "keine Art",
    );
    expect(() =>
      toInvoices([purchase("a", "2026-11-03", { dateTimePlaced: null })], since),
    ).toThrow("ohne Datum");
    expect(() => toInvoices([purchase("", "2026-11-03")], since)).toThrow("keine Kennung");
    expect(() => toInvoices([purchase("a", "2026-11-03", { totalAmount: null })], since)).toThrow(
      "kein Betrag",
    );
  });

  it("nimmt den Einkauf am Stichtag mit", () => {
    const invoices = toInvoices([purchase("a", "2026-11-01")], "2026-11-01");
    expect(invoices.map(({ id }) => id)).toEqual(["a"]);
  });

  it("nimmt keine Kennung, die aus der Adresse des Kassenbons ausbricht", () => {
    for (const id of ["../konto", "a?b", "a.b", "a|b"]) {
      expect(() => toInvoices([purchase(id, "2026-11-03")], "2026-11-01")).toThrow("keine Kennung");
    }
  });
});

describe("Rezept dm-de im Browser", () => {
  it("lädt weiter, wenn der älteste Einkauf der Seite am Stichtag liegt", async () => {
    const { invoices } = await list(
      [
        { hasMoreElements: true, purchaseHistoryItems: [purchase("a", "2026-11-01")] },
        { hasMoreElements: false, purchaseHistoryItems: [purchase("b", "2026-11-01")] },
      ],
      "2026-11-01",
    );
    expect(invoices.map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("scheitert an der Obergrenze der Seiten, statt Ältere still wegzulassen", async () => {
    const pages = Array.from({ length: 101 }, (_, index) => ({
      hasMoreElements: true,
      purchaseHistoryItems: [purchase(`bon-${index}`, "2026-11-03")],
    }));
    await expect(list(pages, "2026-01-01")).rejects.toThrow("Mehr als 100 Seiten");
  }, 60_000);

  it("nimmt eine Fehlerantwort nicht als Kassenbon", async () => {
    const { page, context } = await openFake([], { ebonStatus: 500 });
    try {
      const error = await recipe
        .download(ctxFor(page, context), { id: "bon-1", date: "2026-11-03" })
        .catch((e: unknown) => e);
      expect(String((error as RecipeStepError).cause)).toContain("HTTP 500");
    } finally {
      await context.close();
    }
  });

  it("lädt ältere Seiten nach, bis ein Einkauf vor since liegt", async () => {
    const { invoices, requested } = await list(
      [
        { hasMoreElements: true, purchaseHistoryItems: [purchase("c", "2026-11-20")] },
        { hasMoreElements: true, purchaseHistoryItems: [purchase("b", "2026-10-20")] },
        { hasMoreElements: true, purchaseHistoryItems: [purchase("a", "2026-09-20")] },
        { hasMoreElements: false, purchaseHistoryItems: [purchase("z", "2026-08-20")] },
      ],
      "2026-10-01",
    );
    expect(invoices.map(({ id }) => id)).toEqual(["c", "b"]);
    expect(requested).toEqual([0, 1, 2]);
  });

  it("nimmt eine ausdrücklich leere Liste hin", async () => {
    const { invoices } = await list(
      [{ hasMoreElements: false, purchaseHistoryItems: [] }],
      "2026-01-01",
    );
    expect(invoices).toEqual([]);
  });

  it("scheitert im Schritt, wenn Liste oder Seitenangabe fehlt oder dm keine Kassenbons liefern kann", async () => {
    const answers: [DmHistory, string][] = [
      [{ hasMoreElements: false }, "keine Liste"],
      [{ purchaseHistoryItems: [] }, "keine Angabe zu weiteren Seiten"],
      [{ hasMoreElements: false, ebonFailed: true, purchaseHistoryItems: [] }, "nicht liefern"],
    ];
    for (const [answer, message] of answers) {
      const error = await list([answer], "2026-01-01").catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RecipeStepError);
      expect((error as RecipeStepError).step).toBe("Einkäufe öffnen");
      expect(String((error as RecipeStepError).cause)).toContain(message);
    }
  });

  it("scheitert, wenn eine Seite leer ist, obwohl es ältere Einkäufe gibt", async () => {
    await expect(
      list([{ hasMoreElements: true, purchaseHistoryItems: [] }], "2026-01-01"),
    ).rejects.toThrow("leere Seite");
  });

  it("verlangt ohne Sitzung eine Anmeldung", async () => {
    for (const options of [{ session: false }, { status: 401 }]) {
      const error = await list([], "2026-01-01", options).catch((e: unknown) => e);
      expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
    }
  });

  it("nennt den Schritt, wenn einer Online-Bestellung das Datum fehlt", async () => {
    const undated = purchase("a", "2026-11-03", { purchaseType: "ONLINE", dateTimePlaced: null });
    const error = await list(
      [{ hasMoreElements: false, purchaseHistoryItems: [undated] }],
      "2026-01-01",
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RecipeStepError);
    expect((error as RecipeStepError).step).toBe("Einkäufe prüfen");
  });

  it("lädt nicht den vorigen Kassenbon, wenn die Seite des nächsten nicht erscheint", async () => {
    const { page, context } = await openFake([]);
    try {
      await recipe.download(ctxFor(page, context), { id: "bon-1", date: "2026-11-03" });
      await context.route("https://account.dm.de/ebons/bon-2", (route) => route.abort("aborted"));
      const error = await recipe
        .download(ctxFor(page, context), { id: "bon-2", date: "2026-11-04" })
        .catch((e: unknown) => e);
      expect((error as RecipeStepError).step).toBe("Einkauf öffnen");
    } finally {
      await context.close();
    }
  });

  it("nennt im Protokoll die übersprungenen Einkäufe im Zeitraum", async () => {
    const online = (id: string, date: string) => purchase(id, date, { purchaseType: "ONLINE" });
    const { page, context } = await openFake([
      {
        hasMoreElements: false,
        purchaseHistoryItems: [online("neu", "2026-11-03"), online("alt", "2026-10-03")],
      },
    ]);
    const lines: string[] = [];
    try {
      await recipe.listInvoices(
        { ...ctxFor(page, context), log: (line: string) => void lines.push(line) },
        { since: "2026-11-01" },
      );
      expect(lines.filter((line) => line.includes("übersprungen"))).toEqual([
        "Einkäufe außerhalb des Markts übersprungen: 1",
      ]);
    } finally {
      await context.close();
    }
  });

  it("verlangt beim Kassenbon eine Anmeldung, wenn die Sitzung inzwischen abgelaufen ist", async () => {
    for (const options of [{ session: false }, { ebonStatus: 401 }]) {
      const { page, context } = await openFake([], options);
      try {
        const error = await recipe
          .download(ctxFor(page, context), { id: "bon-1", date: "2026-11-03" })
          .catch((e: unknown) => e);
        expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
      } finally {
        await context.close();
      }
    }
  });

  it("unterscheidet bei der Anmeldeprüfung Abmeldung und Ausfall", async () => {
    const check = async (options: { status?: number; session?: boolean }) => {
      const { page, context } = await openFake([{ purchaseHistoryItems: [] }], options);
      try {
        return await recipe.isLoggedIn(ctxFor(page, context));
      } finally {
        await context.close();
      }
    };
    expect(await check({})).toBe(true);
    expect(await check({ session: false })).toBe(false);
    expect(await check({ status: 401 })).toBe(false);
    await expect(check({ status: 503 })).rejects.toThrow("HTTP 503");
  });

  it("lädt den Kassenbon Byte für Byte", async () => {
    const { page, context } = await openFake([]);
    try {
      const file = await recipe.download(ctxFor(page, context), {
        id: "bon-1",
        date: "2026-11-03",
      });
      expect(Buffer.from(file.bytes).toString()).toBe("%PDF-1.7 bon-1");
      expect(file.filename).toBe("dm-2026-11-03.pdf");
    } finally {
      await context.close();
    }
  });
});
