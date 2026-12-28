/**
 * Rezept sim-de im echten Chromium gegen eine erfundene Rechnungsseite der Servicewelt: je Monat eine aufklappbare
 * Gruppe mit Rechnung und Einzelverbindungsnachweis. Alle Werte sind erfunden.
 */
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe, { toInvoices } from "../recipes/de/sim/recipe.ts";
import { LoginRequiredError, type RecipeStepError } from "../src/recipe/contract.ts";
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

const ORIGIN = "https://service.sim.de";

const group = (date: string, id: string, hidden = false) =>
  `<div${hidden ? ' style="display:none"' : ""}><details><summary> Rechnung vom ${date} </summary>
<a href="/mytariff/invoice/showEVN/${id}">Einzelverbindungsnachweis</a>
<a href="/mytariff/invoice/showPDF/${id}"> Rechnung </a></details></div>`;

async function openFake(session = true) {
  const context = await browser.newContext({ locale: "de-DE", timezoneId: "Europe/Berlin" });
  const page = await context.newPage();
  await context.route(`${ORIGIN}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/")
      return route.fulfill({ contentType: "text/html", body: "<h1>Login</h1>" });
    if (!session)
      return route.fulfill({
        contentType: "text/html",
        body: `<script>location.replace("/")</script>`,
      });
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><h2>Rechnungen</h2>${group("30.11.2026", "R2")}${group("31.12.2025", "R1", true)}`,
    });
  });
  return { page, context };
}

describe("Rezept sim-de: Rechnungen umwandeln", () => {
  it("bricht ab, wenn die Liste keine Rechnung enthält", () => {
    expect(() => toInvoices([], "2026-01-01")).toThrow("Keine Rechnung");
    expect(() => toInvoices([{ summary: "Hilfe", path: null }], "2026-01-01")).toThrow(
      "Keine Rechnung",
    );
  });

  it("bricht ab, wenn einer Rechnung das Datum oder im Zeitraum der Link fehlt", () => {
    expect(() =>
      toInvoices([{ summary: "Rechnung vom November", path: "/x/1" }], "2026-01-01"),
    ).toThrow("ohne Datum");
    expect(() =>
      toInvoices(
        [
          { summary: "Rechnung vom 30.11.2026", path: "/x/2" },
          { summary: "Rechnung 12/2026", path: "/x/3" },
        ],
        "2026-01-01",
      ),
    ).toThrow("ohne Datum");
    const withoutLink = [{ summary: "Rechnung vom 30.11.2026", path: null }];
    expect(() => toInvoices(withoutLink, "2026-01-01")).toThrow("kein Link");
    expect(toInvoices(withoutLink, "2026-12-01")).toEqual([]);
  });
});

describe("Rezept sim-de im Browser", () => {
  it("liest auch ausgeblendete Jahre und nimmt die Rechnung, nicht den Einzelverbindungsnachweis", async () => {
    const { page, context } = await openFake();
    try {
      const invoices = await recipe.listInvoices(ctxFor(page, context), { since: "2025-01-01" });
      expect(invoices).toEqual([
        {
          id: "R2",
          date: "2026-11-30",
          title: "sim.de Rechnung 11/2026",
          data: { path: "/mytariff/invoice/showPDF/R2" },
        },
        {
          id: "R1",
          date: "2025-12-31",
          title: "sim.de Rechnung 12/2025",
          data: { path: "/mytariff/invoice/showPDF/R1" },
        },
      ]);
    } finally {
      await context.close();
    }
  });

  it("erkennt die Umleitung zur Anmeldung", async () => {
    for (const session of [true, false]) {
      const { page, context } = await openFake(session);
      try {
        expect(await recipe.isLoggedIn(ctxFor(page, context))).toBe(session);
        if (session) continue;
        const error = await recipe
          .listInvoices(ctxFor(page, context), { since: "2026-01-01" })
          .catch((e: unknown) => e);
        expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
      } finally {
        await context.close();
      }
    }
  });

  it("lädt die gewählte Rechnung und meldet eine andere Antwort als Fehler", async () => {
    const { page, context } = await openFake();
    const asked: string[] = [];
    const download = (status: number) =>
      recipe.download(
        {
          ...ctxFor(page, context),
          fetchFile: async (url: string) => {
            asked.push(url);
            return { status, contentType: "application/pdf", bytes: new Uint8Array([37, 80]) };
          },
        },
        { id: "R2", date: "2026-11-30", data: { path: "/mytariff/invoice/showPDF/R2" } },
      );
    try {
      expect(await download(200)).toEqual({
        bytes: new Uint8Array([37, 80]),
        filename: "sim-2026-11-30.pdf",
      });
      expect(asked).toEqual(["/mytariff/invoice/showPDF/R2"]);
      await expect(download(404)).rejects.toThrow("HTTP 404");
    } finally {
      await context.close();
    }
  });

  it("verlangt eine Anmeldung, wenn die Sitzung vor dem Download abläuft", async () => {
    for (const session of [false, true]) {
      const { page, context } = await openFake(session);
      try {
        const error = await recipe
          .download(
            {
              ...ctxFor(page, context),
              fetchFile: async () => ({
                status: 200,
                contentType: "text/html; charset=UTF-8",
                bytes: new TextEncoder().encode("<html></html>"),
              }),
            },
            { id: "R2", date: "2026-11-30", data: { path: "/mytariff/invoice/showPDF/R2" } },
          )
          .catch((e: unknown) => e);
        if (session) expect(String(error)).toContain("kein PDF");
        else expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
      } finally {
        await context.close();
      }
    }
  });
});

/** Login-Seite wie auf service.sim.de: „Login“ ist ein Link, der das Formular abschickt */
const LOGIN_FORM = `<!doctype html><a href="/">Zum Login</a><main>
<form id="login" method="post" action="/public/login_check">
<label for="alias">Benutzername:</label><input id="alias" name="alias" type="text">
<label for="remember">Benutzername merken</label><input id="remember" type="checkbox">
<label for="password">Servicewelt-Passwort:</label><input id="password" name="password" type="password">
<label for="plain">Servicewelt-Passwort anzeigen</label><input id="plain" type="checkbox">
<a href="#" onclick="document.getElementById('login').submit(); return false">Login</a>
</form></main>`;

/** Kürzt das Warten auf ein Element oder Ereignis, das in der nachgebauten Seite nie kommt */
function shortenWaits(page: Page, timeout: number) {
  const byRole = page.getByRole.bind(page);
  page.getByRole = (...args) => {
    const locator = byRole(...args);
    const waitFor = locator.waitFor.bind(locator);
    locator.waitFor = (options) => waitFor({ ...options, timeout });
    return locator;
  };
  const waitForEvent = page.waitForEvent.bind(page) as (event: string, options: object) => unknown;
  page.waitForEvent = ((event: string, options: object) =>
    waitForEvent(event, { ...options, timeout })) as Page["waitForEvent"];
}

/**
 * Servicewelt mit Login: Nur `right` ergibt eine Sitzung; `landing` ersetzt die Login-Seite, `waitMs` die Wartezeiten
 * des Rezepts
 */
async function logIn(password: string, { landing = LOGIN_FORM, redirect = "", waitMs = 0 } = {}) {
  const context = await browser.newContext({ locale: "de-DE", timezoneId: "Europe/Berlin" });
  const page = await context.newPage();
  if (waitMs) shortenWaits(page, waitMs);
  const posted: string[] = [];
  let session = false;
  const html = (body: string) => ({ contentType: "text/html; charset=utf-8", body });
  await context.route(/^https?:/, (route) => {
    const request = route.request();
    const { protocol, host, pathname } = new URL(request.url());
    if (request.method() === "POST") {
      const form = new URLSearchParams(request.postData() ?? "");
      posted.push(`${host} ${form.get("alias")} ${form.get("password")}`);
      session = form.get("password") === "right";
      return route.fulfill(html(session ? "<h1>Start</h1>" : landing));
    }
    if (`${protocol}//${host}${pathname}` === "https://service.sim.de/" && redirect)
      return route.fulfill(html(`<script>location.replace("${redirect}")</script>`));
    if (pathname === "/") return route.fulfill(html(landing));
    return route.fulfill(
      html(session ? "<h2>Rechnungen</h2>" : `<script>location.replace("/")</script>`),
    );
  });
  try {
    const ctx = ctxFor(page, context);
    const error = await recipe.login!(ctx, { username: "erika", password }).then(
      () => null,
      (e: unknown) => String(e),
    );
    return { error, posted, loggedIn: error === null && (await recipe.isLoggedIn(ctx)) };
  } finally {
    await context.close();
  }
}

describe("Rezept sim-de: automatisch anmelden", () => {
  it("meldet sich mit den hinterlegten Zugangsdaten an", async () => {
    expect(await logIn("right")).toEqual({
      error: null,
      posted: ["service.sim.de erika right"],
      loggedIn: true,
    });
  });

  it("meldet abgelehnte Zugangsdaten nach einem Versuch als Fehler, ohne sie zu nennen", async () => {
    const { error, posted } = await logIn("wrong-secret");
    expect(error).toContain("nicht angenommen");
    expect(error).not.toContain("wrong-secret");
    expect(posted).toHaveLength(1);
  });

  it("gibt die Zugangsdaten nicht auf einer fremden Seite ein", async () => {
    const { error, posted } = await logIn("right", { redirect: "https://login.example.com/" });
    expect(error).toContain("unerwartete Seite login.example.com");
    expect(posted).toEqual([]);
  });

  it("gibt die Zugangsdaten nicht ohne https ein", async () => {
    const { error, posted } = await logIn("right", { redirect: "http://service.sim.de/" });
    expect(error).toContain("unerwartete Seite service.sim.de");
    expect(posted).toEqual([]);
  });

  it("gibt das Passwort nicht auf einer fremden Seite ein, die nach dem Benutzernamen lädt", async () => {
    const landing = `${LOGIN_FORM}<script>document.getElementById("alias").addEventListener("input", () => {
      if (location.host === "service.sim.de") location.replace("https://login.example.com/");
    })</script>`;
    const { error, posted } = await logIn("right", { landing, waitMs: 500 });
    expect(error).not.toBeNull();
    expect(posted.join()).not.toContain("right");
  });

  it("verweist auf das Login-Fenster, wenn die Seite kein Login-Formular zeigt", async () => {
    const { error, posted } = await logIn("right", { landing: "<h1>Captcha</h1>", waitMs: 500 });
    expect(error).toContain("kein Login-Formular");
    expect(error).toContain("bitte im Login-Fenster anmelden");
    expect(posted).toEqual([]);
  });

  it("verweist auf das Login-Fenster, wenn der Klick auf „Login“ keine neue Seite lädt", async () => {
    const landing = LOGIN_FORM.replace("document.getElementById('login').submit(); ", "");
    const { error, posted } = await logIn("right", { landing, waitMs: 500 });
    expect(error).toContain("nicht angenommen");
    expect(error).toContain("bitte im Login-Fenster anmelden");
    expect(posted).toEqual([]);
  });
});
