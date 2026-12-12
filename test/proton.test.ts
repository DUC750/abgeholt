/**
 * Rezept proton im echten Chromium, ohne Portal: Die Abo-Seite ist eine erfundene Seite, die ihre Rechnungsliste wie
 * die Web-App von Proton lädt (`/api/payments/v5/invoices`, Seite 0 mit 10 Einträgen, Kopfzeilen `x-pm-*`; Quelle:
 * ProtonMail/WebClients, packages/payments-ui/containers/invoices/useInvoices.ts, `ELEMENTS_PER_PAGE = 10`). Die
 * Abrufe mit Sitzung über `context.request` gehen an `page.route` vorbei und sind deshalb nachgebaut. Alle Werte
 * sind erfunden.
 */
import { type Browser, type BrowserContext, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe from "../recipes/global/proton/recipe.ts";
import type { BrowserContextForRecipe } from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

const PDF = new TextEncoder().encode("%PDF-1.4\n% erfunden\n");
const DAY = 86_400;
/** 2026-01-01 00:00 UTC */
const NEW_YEAR = 1_767_225_600;

interface FakeInvoice {
  ID: string;
  State: number;
  Currency: string;
  AmountCharged?: number;
  CreateTime: number;
}

/** 25 bezahlte Rechnungen, je eine am Tag ab Neujahr 2026, dazu eine offene */
function invoices(): FakeInvoice[] {
  const paid = Array.from({ length: 25 }, (_, i) => ({
    ID: `erfunden-${String(i + 1).padStart(2, "0")}`,
    State: 1,
    Currency: i === 0 ? "USD" : "EUR",
    AmountCharged: 499,
    CreateTime: NEW_YEAR + i * DAY + 3600,
  }));
  return [...paid, { ID: "erfunden-offen", State: 0, Currency: "EUR", CreateTime: NEW_YEAR }];
}

/** Eine Seite der Liste wie Proton: `Page` zählt ab 0 */
function listPage(all: FakeInvoice[], url: string) {
  const params = new URL(url).searchParams;
  const page = Number(params.get("Page"));
  const size = Number(params.get("PageSize"));
  return { Code: 1000, Total: all.length, Invoices: all.slice(page * size, (page + 1) * size) };
}

const subscriptionPage = (uid: string) => `<!doctype html>
<p>Subscription</p>
<script>
  fetch("/api/payments/v5/invoices?Page=0&PageSize=10&Owner=0&Document=invoice", {
    headers: { "x-pm-uid": "${uid}", "x-pm-appversion": "web-account@5.0.0" },
  });
</script>`;

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

/**
 * Ein Konto mit eigener Sitzungs-UID: Seite im Chromium, `context.request` nachgebaut. Liste und PDF gibt es nur mit
 * der UID dieses Kontos, sonst antwortet es wie Proton mit 401.
 */
async function openAccount(uid: string, all: FakeInvoice[] = invoices()) {
  const browserCtx = await browser.newContext();
  const page = await browserCtx.newPage();
  await page.route("https://account.proton.me/api/**", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(listPage(all, route.request().url())),
    }),
  );
  await page.route("https://account.proton.me/vpn/**", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: subscriptionPage(uid) }),
  );
  const respond = (status: number, type: string, body: Uint8Array | string) => ({
    ok: () => status < 400,
    status: () => status,
    headers: () => ({ "content-type": type }),
    json: async () => JSON.parse(String(body)),
    body: async () => Buffer.from(body),
    text: async () => (typeof body === "string" ? body : "%PDF"),
  });
  const requested: string[] = [];
  const context = {
    request: {
      get: async (url: string, options?: { headers?: Record<string, string> }) => {
        requested.push(url);
        if (options?.headers?.["x-pm-uid"] !== uid) {
          return respond(
            401,
            "application/json",
            JSON.stringify({ Code: 401, Error: "Invalid access token" }),
          );
        }
        const { pathname } = new URL(url);
        if (pathname === "/api/payments/v5/invoices") {
          return respond(200, "application/json", JSON.stringify(listPage(all, url)));
        }
        return respond(200, "application/pdf", PDF);
      },
    },
  } as unknown as BrowserContext;
  const base = baseContext(recipe, { secrets: {} });
  const ctx: BrowserContextForRecipe = { ...browserContext(base, page, browserCtx), context };
  return { ctx, requested, close: () => browserCtx.close() };
}

describe("Rezept proton: Liste", () => {
  it("liest alle bezahlten Rechnungen, auch wenn die Web-App nur 10 je Seite lädt", async () => {
    const account = await openAccount("uid-erfunden");
    const refs = await recipe.listInvoices(account.ctx, { since: "2026-01-01" });
    expect(refs.map((r) => r.id).sort()).toEqual(
      Array.from({ length: 25 }, (_, i) => `erfunden-${String(i + 1).padStart(2, "0")}`),
    );
    await account.close();
  });

  it("liest Datum, Betrag in Cent und die Währung nur, wenn sie nicht Euro ist", async () => {
    const account = await openAccount("uid-erfunden");
    const refs = await recipe.listInvoices(account.ctx, { since: "2026-01-01" });
    const byId = new Map(refs.map((r) => [r.id, r]));
    expect(byId.get("erfunden-01")).toMatchObject({
      date: "2026-01-01",
      total: 499,
      currency: "USD",
    });
    expect(byId.get("erfunden-02")).toMatchObject({ date: "2026-01-02", total: 499 });
    expect(byId.get("erfunden-02")?.currency).toBeUndefined();
    await account.close();
  });

  it("meldet einen Fehler statt einer Rechnung ohne Betrag", async () => {
    const all = invoices();
    delete all[3]?.AmountCharged;
    const account = await openAccount("uid-erfunden", all);
    await expect(recipe.listInvoices(account.ctx, { since: "2026-01-01" })).rejects.toThrow(
      "amount",
    );
    await account.close();
  });
});

describe("Rezept proton: PDF", () => {
  it("lädt das PDF mit der Sitzung des eigenen Kontos, auch wenn dazwischen ein zweites Konto gelesen hat", async () => {
    const first = await openAccount("uid-erstes-konto");
    const second = await openAccount("uid-zweites-konto");
    const [invoice] = await recipe.listInvoices(first.ctx, { since: "2026-01-01" });
    await recipe.listInvoices(second.ctx, { since: "2026-01-01" });
    const file = await recipe.download(first.ctx, invoice!);
    expect(new TextDecoder().decode(file.bytes.slice(0, 5))).toBe("%PDF-");
    await first.close();
    await second.close();
  });
});
