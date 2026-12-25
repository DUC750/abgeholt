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
