/**
 * Rezept booking im echten Chromium, ohne Portal: Das Extranet ist eine erfundene Seite, die ihre Rechnungen wie
 * Booking.com als JSON im HTML mitbringt. Alle Werte sind erfunden.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe, { WAITS, waitForExtranet } from "../recipes/global/booking/recipe.ts";
import { type InvoiceRef, LoginRequiredError, RecipeStepError } from "../src/recipe/contract.ts";
import { baseContext, browserContext, executeRecipe } from "../src/recipe/execute.ts";

const SES = "0123456789abcdeferfunden";
const ORIGIN = "https://admin.booking.com";
const EXTRANET = `${ORIGIN}/hotel/hoteladmin/extranet_ng/manage`;
const PDF = new TextEncoder().encode("%PDF-1.4 erfunden");

function entry(hotelId: number, number: string, invoiceDate: string, dateUntil: string) {
  return {
    invoiceName: `1000-${number}`,
    invoiceDate,
    dateUntil,
    hotelId,
    invoiceAmount: 123.45,
    currencyCode: "EUR",
    invoiceType: "reservations_statement",
  };
}

/** Zwei Unterkünfte; die Rechnung für Dezember 2025 trägt ein Datum im Januar 2026 */
const INVOICES: Record<string, ReturnType<typeof entry>[]> = {
  "111": [
    entry(111, "9000000001", "2026-02-03", "2026-01-31"),
    entry(111, "9000000002", "2026-01-03", "2025-12-31"),
    entry(111, "9000000003", "2025-12-03", "2025-11-30"),
  ],
  "222": [entry(222, "9000000004", "2026-02-03", "2026-01-31")],
};

function invoicesPage(property: string, invoices: unknown[]) {
  const apollo: Record<string, unknown> = {};
  const refs = invoices.map((invoice, i) => {
    apollo[`FinanceInvoice:${i}`] = invoice;
    return { __ref: `FinanceInvoice:${i}` };
  });
  apollo.ROOT_QUERY = {
    [`partnerInvoices({"input":{"debtorId":${property}}})`]: { invoices: refs, extraInfo: {} },
  };
  return `<!doctype html><a href="${EXTRANET}/home.html?hotel_id=${property}&ses=${SES}">Home</a>
<button>Download all PDFs</button>
<script type="application/json" data-capla-store-data="apollo-vuex">${JSON.stringify({ apollo })}</script>`;
}

const HOME = (property: string) => `<!doctype html>
<a href="${EXTRANET}/search_reservations.html?hotel_id=${property}&ses=${SES}">Reservations</a>
<a href="${EXTRANET}/home.html?hotel_id=999&ses=${SES}">Fremde Nummer</a>`;

const GROUP = `<!doctype html>${["111", "222"]
  .map((id) => `<a href="${EXTRANET}/home.html?hotel_id=${id}&ses=${SES}">Haus ${id}</a>`)
  .join("")}`;

const CONFIRM = `<!doctype html><h1>Confirm it's you</h1><input autocomplete="one-time-code">`;
const DENIED = "<!doctype html><p>You don't have access to this page.</p>";

interface Fake {
  /** Mehrere Unterkünfte: Nach der Anmeldung kommt die Gruppen-Startseite */
  group?: boolean;
  /** Antwort der Rechnungsseite je Unterkunft statt der Rechnungen: HTML oder Umleitung zur Anmeldung */
  invoices?: Record<string, string | "sign-in">;
  /** Ab so vielen geladenen PDFs ist die Sitzung weg */
  expireAfter?: number;
  /** Die Startseite zeigt eine Bestätigung statt der Unterkünfte */
  signedOut?: boolean;
  /** HTML der Startseite einer Unterkunft */
  home?: string;
}

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const html = (body: string, status = 200) => ({
  status,
  contentType: "text/html; charset=utf-8",
  body,
});
const redirect = (to: string) => html(`<script>location.replace(${JSON.stringify(to)})</script>`);

/** Erfundenes Extranet; `requests` sammelt alle Aufrufe */
async function openFake(fake: Fake = {}) {
  const context = await browser.newContext();
  const requests: { method: string; path: string; hotel: string | null }[] = [];
  let downloads = 0;
  const expired = () => fake.expireAfter !== undefined && downloads >= fake.expireAfter;
  await context.route("https://account.booking.com/**", (route) =>
    route.fulfill(html('<!doctype html><input type="password">')),
  );
  await context.route(`${ORIGIN}/**`, (route) => {
    const url = new URL(route.request().url());
    const hotel = url.searchParams.get("hotel_id");
    requests.push({ method: route.request().method(), path: url.pathname, hotel });
    const property = url.searchParams.get("hotel_id") ?? "";
    if (expired()) return route.fulfill(redirect("https://account.booking.com/sign-in"));
    if (url.pathname === "/") {
      const start = fake.group
        ? `${ORIGIN}/hotel/hoteladmin/groups/home/index.html?lang=en&ses=${SES}`
        : `${EXTRANET}/home.html?hotel_id=111&lang=en&ses=${SES}`;
      return route.fulfill(redirect(start));
    }
    if (fake.signedOut) return route.fulfill(html(CONFIRM));
    if (url.pathname.includes("/groups/")) return route.fulfill(html(GROUP));
    if (url.pathname.endsWith("finance_invoices.html")) {
      const answer = fake.invoices?.[property];
      if (answer === "sign-in")
        return route.fulfill(redirect("https://account.booking.com/sign-in"));
      return route.fulfill(html(answer ?? invoicesPage(property, INVOICES[property] ?? [])));
    }
    return route.fulfill(html(fake.home ?? HOME(property)));
  });
  // Abrufe mit Sitzung gehen an `route` vorbei
  const fetchFile = async (address: string) => {
    const { pathname, searchParams } = new URL(address);
    requests.push({ method: "GET", path: pathname, hotel: searchParams.get("hotel_id") });
    if (expired()) {
      return { status: 200, contentType: "text/html", bytes: new TextEncoder().encode("<html>") };
    }
    downloads++;
    return { status: 200, contentType: "application/pdf", bytes: PDF };
  };
  const page = await context.newPage();
  const log: string[] = [];
  const base = baseContext(recipe, { secrets: {}, log: (line) => log.push(line) });
  const ctx = { ...browserContext(base, page, context), fetchFile };
  return { ctx, page, context, log, requests };
}

async function list(fake: Fake, since = "2020-01-01") {
  const opened = await openFake(fake);
  expect(await recipe.isLoggedIn(opened.ctx)).toBe(true);
  const invoices = await recipe.listInvoices(opened.ctx, { since });
  return { ...opened, invoices };
}

/** Für Fälle, die sonst die vollen Wartezeiten absitzen; die Seiten dort ändern sich nicht mehr */
async function withShortWaits(fn: () => Promise<void>) {
  const before = { ...WAITS };
  Object.assign(WAITS, { dataMs: 500, extranetMs: 1_000 });
  try {
    await fn();
  } finally {
    Object.assign(WAITS, before);
  }
}

/** Wie die App: laden, scheitern festhalten */
async function downloadAll(ctx: Awaited<ReturnType<typeof openFake>>["ctx"], all: InvoiceRef[]) {
  const loaded: string[] = [];
  const errors: string[] = [];
  for (const invoice of all) {
    await recipe.download(ctx, invoice).then(
      () => loaded.push(invoice.id),
      (error: Error) => errors.push(error.message),
    );
  }
  return { loaded, errors };
}

describe("Rezept booking: Liste", () => {
  it("nimmt ab dem Datum auch die Dezember-Rechnung, die ein Datum im Januar trägt", async () => {
    const { invoices, context } = await list({}, "2026-01-01");
    expect(invoices.map(({ id, date, total, title }) => ({ id, date, total, title }))).toEqual([
      {
        id: "111-1000-9000000001",
        date: "2026-02-03",
        total: 12345,
        title: "Booking.com invoice 2026-01",
      },
      {
        id: "111-1000-9000000002",
        date: "2026-01-03",
        total: 12345,
        title: "Booking.com invoice 2025-12",
      },
    ]);
    await context.close();
  });

  it("holt bei mehreren Unterkünften alle, mit eindeutigen Kennungen", async () => {
    const { invoices, context } = await list({ group: true });
    expect(invoices.map((i) => i.id)).toEqual([
      "111-1000-9000000001",
      "111-1000-9000000002",
      "111-1000-9000000003",
      "222-1000-9000000004",
    ]);
    expect(invoices.at(-1)?.title).toBe("Booking.com invoice 2026-01 (property 222)");
    await context.close();
  });

  it("nennt die Sitzungskennung weder in Rechnungen noch im Protokoll und klickt nichts", async () => {
    const { ctx, invoices, log, requests, context } = await list({ group: true });
    await downloadAll(ctx, invoices);
    expect(JSON.stringify({ invoices, log })).not.toContain(SES);
    expect(requests.every((r) => r.method === "GET")).toBe(true);
    await context.close();
  });
});

describe("Rezept booking: Anmeldung und Rechte", () => {
  it("hält eine Bestätigungsseite auf der Extranet-Adresse nicht für angemeldet", async () => {
    const { page, context } = await openFake({ signedOut: true });
    await page.goto(`${EXTRANET}/home.html?hotel_id=111&ses=${SES}`);
    expect(await waitForExtranet(page, { waitMs: 500 })).toBe(false);
    await page.goto("https://account.booking.com/sign-in");
    expect(await waitForExtranet(page, { waitMs: 500 })).toBe(false);
    await context.close();
  });

  it.each([
    ["eine Umleitung zur Anmeldung", "sign-in"],
    ["eine neue Bestätigung (zweiter Faktor)", CONFIRM],
  ])("meldet %s mitten in der Liste als Fehler, nicht als leere Liste", async (_, answer) => {
    await expect(list({ group: true, invoices: { "222": answer } })).rejects.toThrow(
      "sign in or confirm again",
    );
  });

  it("meldet beim Herunterladen eine abgelaufene Anmeldung und fragt danach nicht weiter nach", async () => {
    const { ctx, invoices, requests, context } = await list({ expireAfter: 1 });
    const before = requests.length;
    const { loaded, errors } = await downloadAll(ctx, invoices);
    expect(loaded).toEqual(["111-1000-9000000001"]);
    expect(errors).toHaveLength(2);
    for (const message of errors) {
      expect(message).toContain("sign in or confirm again");
      expect(message).not.toContain(SES);
    }
    // Ein PDF, ein gescheitertes PDF, einmal die Rechnungsseite; danach nichts mehr
    expect(requests.slice(before)).toHaveLength(3);
    await context.close();
  });

  it("meldet fehlendes Finanzrecht als Fehler", async () => {
    await expect(list({ invoices: { "111": DENIED } })).rejects.toThrow(
      "No access to Finance for 1 of 1",
    );
  });

  it("wirft und nennt die Anzahl, wenn nur einer Unterkunft das Finanzrecht fehlt", async () => {
    const error = await list({ group: true, invoices: { "222": DENIED } }).then(
      () => null,
      (e: Error) => e,
    );
    expect(error?.message).toContain("No access to Finance for 1 of 2 properties");
    expect(error?.message).not.toContain("222");
  });

  it("meldet eine Seite ohne Rechnungsdaten als Fehler", async () => {
    await withShortWaits(async () => {
      const changed = `<!doctype html><a href="${EXTRANET}/home.html?hotel_id=111">Home</a><p>New design</p>`;
      await expect(list({ invoices: { "111": changed } })).rejects.toThrow("No invoice data");
    });
  });
});

/** Der Fehler des Rezepts, auch wenn ein Schritt (`ctx.step`) ihn verpackt */
async function failure(promise: Promise<unknown>): Promise<Error> {
  const error = await promise.then(
    () => expect.unreachable("der Abruf sollte scheitern"),
    (e: Error) => e,
  );
  return error instanceof RecipeStepError ? (error.cause as Error) : error;
}

describe("Rezept booking: Anmeldung nötig mitten im Abruf", () => {
  it.each([
    ["eine Umleitung zur Anmeldung", "sign-in"],
    ["eine neue Bestätigung (zweiter Faktor)", CONFIRM],
  ])(
    "meldet %s in der Liste als Anmeldung nötig, auch nach dem Bereinigen der Meldung, sonst steht das Konto auf fehlgeschlagen und niemand meldet sich an",
    async (_, answer) => {
      const error = await failure(list({ group: true, invoices: { "222": answer } }));
      expect(error).toBeInstanceOf(LoginRequiredError);
      expect(error.message).toContain("sign in or confirm again");
    },
  );

  it("meldet eine neue Bestätigung auf der Startseite als Anmeldung nötig, sonst wartet niemand auf „Anmelden“", async () => {
    await withShortWaits(async () => {
      const { ctx, context } = await openFake({ signedOut: true });
      const error = await failure(recipe.listInvoices(ctx, { since: "2020-01-01" }));
      expect(error).toBeInstanceOf(LoginRequiredError);
      await context.close();
    });
  });

  it("meldet eine abgelaufene Anmeldung beim Herunterladen als Anmeldung nötig, sonst lädt der Abruf mit abgelaufener Sitzung weiter", async () => {
    const { ctx, invoices, context, requests } = await list({ expireAfter: 1 });
    await recipe.download(ctx, invoices[0]!);
    const error = await failure(recipe.download(ctx, invoices[1]!));
    expect(error).toBeInstanceOf(LoginRequiredError);
    expect(error.message).not.toContain(SES);
    // Auch jeder weitere Download, ohne Booking noch einmal zu fragen
    const asked = requests.length;
    expect(await failure(recipe.download(ctx, invoices[2]!))).toBeInstanceOf(LoginRequiredError);
    expect(requests).toHaveLength(asked);
    await context.close();
  });

  it("meldet die Umleitung der Startseite auf die Anmeldung als Anmeldung nötig, sonst steht das Konto auf fehlgeschlagen und niemand meldet sich an", async () => {
    await withShortWaits(async () => {
      // Die Sitzung ist schon vor dem ersten Aufruf weg: Jede Seite leitet auf account.booking.com um
      const { ctx, context } = await openFake({ expireAfter: 0 });
      const error = await failure(recipe.listInvoices(ctx, { since: "2020-01-01" }));
      expect(error).toBeInstanceOf(LoginRequiredError);
      expect(error.message).toContain("sign in or confirm again");
      await context.close();
    });
  });

  it("meldet die Umleitung der Startseite auf eine Anmeldeseite im Extranet als Anmeldung nötig, sonst wartet der Abruf und meldet „fehlgeschlagen“", async () => {
    await withShortWaits(async () => {
      const { ctx, context } = await openFake();
      // Später angemeldete Routen gehen vor: nur die Startseite leitet um
      await context.route(`${ORIGIN}/`, (route) =>
        route.fulfill(redirect(`${ORIGIN}/sign-in?op=token`)),
      );
      const error = await failure(recipe.listInvoices(ctx, { since: "2020-01-01" }));
      expect(error).toBeInstanceOf(LoginRequiredError);
      await context.close();
    });
  });

  it("meldet die Umleitung der Rechnungsseite auf eine Anmeldeseite im Extranet als Anmeldung nötig, sonst hieße sie „andere Seite“", async () => {
    await withShortWaits(async () => {
      const signIn = redirect(`${ORIGIN}/sign-in?op=token`).body;
      const { ctx, context } = await openFake({ invoices: { "111": signIn } });
      expect(await recipe.isLoggedIn(ctx)).toBe(true);
      const error = await failure(recipe.listInvoices(ctx, { since: "2020-01-01" }));
      expect(error).toBeInstanceOf(LoginRequiredError);
      await context.close();
    });
  });

  it("meldet eine Umleitung der Rechnungsseite auf eine andere Seite ohne Anmeldung als gewöhnlichen Fehler, sonst hieße eine Wartungsseite „Anmeldung nötig“", async () => {
    await withShortWaits(async () => {
      const elsewhere = redirect("https://www.booking.com/maintenance.html").body;
      const { ctx, context } = await openFake({ invoices: { "111": elsewhere } });
      await context.route("https://www.booking.com/**", (route) =>
        route.fulfill(html("<!doctype html><h1>We will be back soon</h1>")),
      );
      expect(await recipe.isLoggedIn(ctx)).toBe(true);
      const error = await failure(recipe.listInvoices(ctx, { since: "2020-01-01" }));
      expect(error).not.toBeInstanceOf(LoginRequiredError);
      await context.close();
    });
  });

  it("meldet fehlendes Finanzrecht als gewöhnlichen Fehler, sonst hieße „kein Zugriff“ „Anmeldung nötig“", async () => {
    const error = await failure(list({ invoices: { "111": DENIED } }));
    expect(error).not.toBeInstanceOf(LoginRequiredError);
    expect(error.message).toContain("No access to Finance");
  });

  it("meldet eine Startseite, die nicht fertig lädt, als gewöhnlichen Fehler, sonst hieße eine Zeitüberschreitung „Anmeldung nötig“", async () => {
    await withShortWaits(async () => {
      const { ctx, context } = await openFake({ home: "<!doctype html><p>Loading</p>" });
      const error = await failure(recipe.listInvoices(ctx, { since: "2020-01-01" }));
      expect(error).not.toBeInstanceOf(LoginRequiredError);
      await context.close();
    });
  });

  it("meldet eine Sperrseite als gewöhnlichen Fehler", async () => {
    const blocked = "<!doctype html><p>Access Denied. Reference #18.abc</p>";
    const error = await failure(list({ invoices: { "111": blocked } }));
    expect(error).not.toBeInstanceOf(LoginRequiredError);
    expect(error.message).toContain("blocked");
  });
});

describe("Rezept booking: nichts still auslassen", () => {
  const good = entry(111, "9000000001", "2026-02-03", "2026-01-31");
  const page = (...entries: unknown[]) => ({ "111": invoicesPage("111", entries) });

  it.each([
    ["Rechnungsnummer", { invoiceName: undefined }],
    ["Datum", { invoiceDate: "03.02.2026" }],
    ["Unterkunft", { hotelId: undefined }],
    ["Betrag", { invoiceAmount: undefined }],
    ["Währung", { currencyCode: undefined }],
  ])("meldet einen Eintrag ohne %s als Fehler", async (_, broken) => {
    const error = await list({ invoices: page(good, { ...good, ...broken }) }).then(
      () => null,
      (e: Error) => e,
    );
    expect(error?.message).toContain("changed its data");
  });

  it("meldet eine Seite, deren Liste fehlt, als Fehler, eine leere Liste aber nicht", async () => {
    await withShortWaits(async () => {
      const noList = `<!doctype html><a href="${EXTRANET}/home.html?hotel_id=111">Home</a>
<script type="application/json" data-capla-store-data="apollo-vuex">{"apollo":{"ROOT_QUERY":{"partnerInvoices({\\"input\\":{\\"debtorId\\":111}})":{"invoices":null}}}}</script>`;
      await expect(list({ invoices: { "111": noList } })).rejects.toThrow("No invoice data");
    });
    const { invoices, context } = await list({ invoices: page() });
    expect(invoices).toEqual([]);
    await context.close();
  });

  it("meldet eine leere Liste mit Verweis auf eine andere Seite als Fehler", async () => {
    const apollo = {
      ROOT_QUERY: {
        'partnerInvoices({"input":{"debtorId":111}})': {
          invoices: [],
          extraInfo: { redirectUrl: "/elsewhere" },
        },
      },
    };
    const store = `<script type="application/json" data-capla-store-data="apollo-vuex">${JSON.stringify({ apollo })}</script>`;
    const moved = `<!doctype html><a href="${EXTRANET}/home.html?hotel_id=111">Home</a>${store}`;
    await expect(list({ invoices: { "111": moved } })).rejects.toThrow("on another page");
  });

  it("führt mehrere Abfragen derselben Unterkunft zusammen, jede Rechnung einmal", async () => {
    const other = entry(111, "9000000002", "2025-12-03", "2025-11-30");
    const query = (year: number) => `partnerInvoices({"input":{"debtorId":111,"year":${year}}})`;
    const apollo = {
      "FinanceInvoice:1": good,
      "FinanceInvoice:2": other,
      ROOT_QUERY: {
        [query(2026)]: { invoices: [{ __ref: "FinanceInvoice:1" }] },
        [query(2025)]: { invoices: [{ __ref: "FinanceInvoice:2" }, { __ref: "FinanceInvoice:1" }] },
      },
    };
    const store = `<script type="application/json" data-capla-store-data="apollo-vuex">${JSON.stringify({ apollo })}</script>`;
    const { invoices, context } = await list({
      invoices: {
        "111": `<!doctype html><a href="${EXTRANET}/home.html?hotel_id=111">Home</a>${store}`,
      },
    });
    expect(invoices.map((i) => i.id).sort()).toEqual([
      "111-1000-9000000001",
      "111-1000-9000000002",
    ]);
    await context.close();
  });

  it("ignoriert Abfragen einer anderen Unterkunft auf derselben Seite, auch mit gleicher Rechnungsnummer", async () => {
    const foreign = { ...good, hotelId: 999 };
    const query = (debtor: number) => `partnerInvoices({"input":{"debtorId":${debtor}}})`;
    const apollo = {
      "FinanceInvoice:1": good,
      "FinanceInvoice:2": foreign,
      "FinanceInvoice:3": { ...foreign, invoiceName: "1000-9000000009" },
      ROOT_QUERY: {
        [query(111)]: { invoices: [{ __ref: "FinanceInvoice:1" }] },
        [query(999)]: { invoices: [{ __ref: "FinanceInvoice:2" }, { __ref: "FinanceInvoice:3" }] },
      },
    };
    const store = `<script type="application/json" data-capla-store-data="apollo-vuex">${JSON.stringify({ apollo })}</script>`;
    const { invoices, context } = await list({
      invoices: {
        "111": `<!doctype html><a href="${EXTRANET}/home.html?hotel_id=111">Home</a>${store}`,
      },
    });
    expect(invoices.map((i) => i.id)).toEqual(["111-1000-9000000001"]);
    await context.close();
  });

  it.each([
    ["eine Gutschrift", { invoiceType: "credit_note" }],
    ["einen Eintrag ohne Betrag", { invoiceAmount: undefined }],
  ])("lässt %s vor dem gewählten Datum den Abruf nicht scheitern", async (_, old) => {
    // Vor `since` will niemand etwas laden (ein Abruf geht sonst 31 Tage oder ein Jahr zurück)
    const before = { ...entry(111, "9000000007", "2019-05-03", "2019-04-30"), ...old };
    const { invoices, context } = await list({ invoices: page(good, before) }, "2026-01-01");
    expect(invoices.map((i) => i.id)).toEqual(["111-1000-9000000001"]);
    await context.close();
  });

  it("nennt eine unlesbare Art nicht im Text", async () => {
    const odd = { ...good, invoiceName: "1000-9000000002", invoiceType: "credit\nnote\u0007 <b>" };
    await expect(list({ invoices: page(good, odd) })).rejects.toThrow(
      "Unknown invoice type: unreadable",
    );
  });

  it.each([
    ["eine Gutschrift", "credit_note"],
    ["eine fehlende Art", undefined],
  ])("meldet %s als unbekannte Art, mit der Art im Text", async (_, invoiceType) => {
    const error = await list({
      invoices: page(good, { ...good, invoiceName: "1000-9000000002", invoiceType }),
    }).then(
      () => null,
      (e: Error) => e,
    );
    expect(error?.message).toContain(`Unknown invoice type: ${invoiceType}`);
  });
});

describe("Rezept booking: Unterkünfte", () => {
  it("ruft fremde Nummern der Startseite nie auf, auch mit einem Gruppen-Link nach außen", async () => {
    const home = `${HOME("111")}<a href="https://example.com/hotel/hoteladmin/groups/home">Group</a>`;
    const { ctx, invoices, requests, context } = await list({ home });
    await downloadAll(ctx, invoices);
    expect(invoices).toHaveLength(3);
    expect(requests.map((r) => r.hotel)).not.toContain("999");
    await context.close();
  });
});

describe("Rezept booking: Fehlermeldungen von Playwright", () => {
  it("enthalten weder Adresse noch Sitzungskennung", async () => {
    const opened = await openFake();
    await recipe.isLoggedIn(opened.ctx);
    await opened.context.route(`${ORIGIN}/**`, (route) => route.abort("connectionrefused"));
    const error = await recipe.listInvoices(opened.ctx, { since: "2020-01-01" }).then(
      () => null,
      (e: Error) => e,
    );
    expect(error?.message).toBeTruthy();
    expect(error?.message).not.toContain(SES);
    expect(error?.message).not.toContain("https://");
    await opened.context.close();
  });
});

describe("Rezept booking: zweiter Abruf", () => {
  it("lädt nichts doppelt", async () => {
    const known = new Set<string>();
    const run = () =>
      executeRecipe({
        recipe: {
          ...recipe,
          isLoggedIn: async () => true,
          listInvoices: async () => {
            const { invoices, context } = await list({ group: true });
            await context.close();
            return invoices;
          },
          download: async () => ({ bytes: PDF }),
        },
        secrets: {},
        since: "2020-01-01",
        isKnown: (id) => known.has(id),
        onInvoice: async (invoice) => void known.add(invoice.id),
      });
    expect(await run()).toMatchObject({ status: "ok", downloaded: 4, skipped: 0 });
    expect(await run()).toMatchObject({ status: "ok", downloaded: 0, skipped: 4 });
  });
});
