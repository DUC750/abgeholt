/** Fokus, Speichern der Haken, Reihenfolge und Ladegrenzen auf den Seiten Konten, Rechnungen und Weitergabe */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Verhalten der Seiten Konten, Rechnungen und Weitergabe", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;
  let answer: () => Response;

  beforeAll(async () => {
    const t = await testDir("pages-behaviour-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("pages-behaviour");
    cleanup = t.cleanup;
    dataDir = t.dir;
    answer = () => new Response("ok", { status: 201 });
    app = await createApp({
      dataDir,
      recipesDir: "recipes",
      uiDir,
      deliveryIntervalMs: 0,
      fetch: (async () => answer()) as unknown as typeof fetch,
    });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  async function open(hash: string, width = 1400): Promise<Page> {
    const context = await uiContext(browser, {
      locale: "de-DE",
      viewport: { width, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#${hash}`);
    return page;
  }

  /** Ein Konto, Ziele und Rechnungen mit Zustellungen an das erste Ziel, die älteste zuerst */
  async function seed(statuses: ("sent" | "pending" | "failed")[], targets = 1) {
    const account = await app.service.createAccount({
      recipeId: "cloudflare",
      name: "Telekom Deutschland Geschäftskunden",
    });
    app.service.releaseAccount(account.id, { send: false });
    const ids: string[] = [];
    for (let n = 1; n <= targets; n++)
      ids.push(
        (
          await app.service.createWebhook({
            name: `Ziel ${n}`,
            url: `https://ziel${n}.example/upload`,
          })
        ).id,
      );
    await Bun.write(join(dataDir, "x.pdf"), "%PDF-1.4\n%%EOF\n");
    const db = new Database(join(dataDir, "abgeholt.db"));
    db.transaction(() => {
      statuses.forEach((status, i) => {
        db.run(
          "INSERT INTO invoices (id, recipe_id, account_id, invoice_id, date, total, currency, title, kind, path, sha256, size) VALUES (?, 'cloudflare', ?, ?, '2026-11-01', 1234, 'EUR', 'Rechnung mit einem langen Titel, der gekürzt werden darf', 'pdf', 'x.pdf', ?, 1)",
          [`i-${i}`, account.id, `302-0000000-${i}`, `h${i}`],
        );
        db.run(
          "INSERT INTO deliveries (id, webhook_id, invoice_id, status, attempts, next_attempt_at, created_at) VALUES (?, ?, ?, ?, 1, '2099-01-01T00:00:00.000Z', ?)",
          [
            `d-${i}`,
            ids[0] ?? "",
            `i-${i}`,
            status,
            new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
          ],
        );
      });
    })();
    db.close();
  }

  const focused = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement;
      return el?.getAttribute("aria-label") ?? el?.tagName;
    });

  it("Weitergabe: nach einem Haken und Esc steht der Fokus wieder auf „ändern“, sonst beginnt die Tastatur oben", async () => {
    await seed([]);
    const page = await open("forwarding");
    const change = page.getByRole("button", { name: "Konten für „Ziel 1“ ändern" });
    await change.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("checkbox", { name: "Alle Konten, auch künftige" }).click();
    await page.getByText("Kein Konto ausgewählt").waitFor({ state: "attached" });
    await page.keyboard.press("Escape");
    await uiPoll(() => page.getByRole("dialog").count()).toBe(0);
    await uiPoll(() => focused(page)).toBe("Konten für „Ziel 1“ ändern");
  });

  it("Weitergabe: nach „Vorhandene senden“ bleibt der Fokus auf dem Knopf", async () => {
    await seed([]);
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Vorhandene senden: Ziel 1" }).focus();
    const loaded = page.waitForResponse(
      (r) => r.request().method() === "GET" && r.url().endsWith("/webhooks"),
    );
    await page.keyboard.press("Enter");
    await loaded;
    await page.waitForTimeout(500);
    expect(await focused(page)).toBe("Vorhandene senden: Ziel 1");
  });

  it("Konten: scheitert ein Haken, nachdem der Dialog schon zu ist, steht der Fehler auf der Seite, sonst glaubt man, es sei gespeichert", async () => {
    await seed([]);
    const page = await open("accounts");
    await page.route("**/api/v1/webhooks/*/accounts/*", async (route) => {
      await new Promise((r) => setTimeout(r, 700));
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: '{"error":"kaputt"}',
      });
    });
    await page.getByRole("button", { name: /Ziele von Telekom.* ändern/ }).click();
    await page.getByRole("checkbox", { name: "Ziel 1" }).click();
    const failed = page.waitForResponse((r) => r.status() === 500);
    await page.getByRole("button", { name: "Schließen" }).click();
    await failed;
    await uiPoll(() => page.getByRole("alert").count()).toBe(1);
  });

  it("Weitergabe: ist das Ziel anderswo gelöscht, steht der Fehler auf der Seite, sonst verschwindet der Dialog stumm", async () => {
    await seed([]);
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Konten für „Ziel 1“ ändern" }).click();
    const all = page.getByRole("checkbox", { name: "Alle Konten, auch künftige" });
    await all.waitFor();
    app.service.deleteWebhook((await app.service.listWebhooks())[0]?.id ?? "");
    await all.click();
    await uiPoll(() => page.getByRole("dialog").count()).toBe(0);
    await uiPoll(() => page.getByRole("alert").count()).toBe(1);
  });

  it("Konten: ein im Dialog gelesener Fehler steht nach dem Schließen nicht noch einmal auf der Seite", async () => {
    await seed([]);
    const page = await open("accounts");
    await page.route("**/api/v1/webhooks/*/accounts/*", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"kaputt"}' }),
    );
    await page.getByRole("button", { name: /Ziele von Telekom.* ändern/ }).click();
    await page.getByRole("checkbox", { name: "Ziel 1" }).click();
    await page.getByRole("dialog").getByRole("alert").waitFor();
    await uiPoll(() =>
      page.locator('[role="dialog"] [aria-disabled="true"], dialog [aria-disabled="true"]').count(),
    ).toBe(0);
    await page.getByRole("button", { name: "Schließen" }).click();
    await uiPoll(() => page.getByRole("dialog").count()).toBe(0);
    expect(await page.getByRole("alert").count()).toBe(0);
  });

  it("Schneller zweiter Klick: „Alle“ direkt nach einem abgewählten Konto rechnet mit dem gespeicherten Stand", async () => {
    await seed([]);
    await app.service.createAccount({ recipeId: "cloudflare", name: "B" });
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Konten für „Ziel 1“ ändern" }).click();
    const all = page.getByRole("checkbox", { name: "Alle Konten, auch künftige" });
    await all.waitFor();
    await page.route("**/api/v1/webhooks", async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await page.getByRole("checkbox", { name: "B", exact: true }).click();
    await page.getByText("Gespeichert.", { exact: true }).waitFor();
    await all.click();
    await page.waitForTimeout(2500);
    // Ein Konto abgewählt (Strich), dann „Alle“: voll, nicht leer
    expect((await app.service.listWebhooks())[0]?.accounts).toBe("all");
  });

  it("Verlauf nennt die wahre Zahl der zugestellten, nicht die Grenze der Abfrage", async () => {
    await seed(Array.from({ length: 205 }, () => "sent" as const));
    const page = await open("forwarding");
    await page.getByText("205 zugestellt").first().waitFor();
    expect(await page.locator("summary").textContent()).toContain("205");
  });

  it("der Monat, in dem die Ladegrenze von 500 liegt, zeigt keine zu kleine Summe", async () => {
    await seed(Array.from({ length: 510 }, () => "sent" as const));
    const page = await open("invoices");
    const total = await page.locator('th[scope="rowgroup"] + td').first().textContent();
    expect(total).toBe("");
  });

  it("die Reihenfolge der Konten bleibt, während ein Abruf läuft und scheitert, damit keine Zeile unter der Maus wegspringt", async () => {
    for (const name of ["A", "B", "C"])
      await app.service.createAccount({ recipeId: "cloudflare", name });
    const state: Record<string, string> = { C: "failed" };
    const page = await open("invoices");
    await page.route("**/api/v1/accounts", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { data: { name: string; lastRun: unknown }[] };
      for (const a of body.data)
        if (state[a.name])
          a.lastRun = {
            id: `r-${a.name}`,
            status: state[a.name],
            startedAt: "2026-12-01T00:00:00.000Z",
            finishedAt: null,
            found: 0,
            downloaded: 0,
            skipped: 0,
            errors: [],
            log: [],
            prompt: null,
          };
      await route.fulfill({ response, json: body });
    });
    await page.evaluate(() => {
      location.hash = "#accounts";
    });
    const rows = page.locator("ul[aria-label] > li");
    const names = () => rows.locator("span.font-medium[title]").allTextContents();
    await uiPoll(names).toEqual(["C", "A", "B"]);
    // „Erneut abrufen“ an C: der Abruf läuft, jede Sekunde lädt die Liste nach; dann scheitert B
    await page.route("**/api/v1/accounts/*/runs", (route) =>
      route.fulfill({ status: 202, json: {} }),
    );
    state.C = "running";
    await page.getByRole("button", { name: /^Erneut abrufen: C/ }).click();
    await uiPoll(() => rows.nth(0).textContent()).toContain("läuft");
    expect(await names()).toEqual(["C", "A", "B"]);
    state.B = "failed";
    state.C = "ok";
    await uiPoll(() => rows.filter({ hasText: "fehlgeschlagen" }).count()).toBe(1);
    expect(await names()).toEqual(["C", "A", "B"]);
  });

  it("der Fokusrahmen einer Zeile, die nicht die letzte ist, deckt auch ihre Trennlinie, damit er unten geschlossen ist", async () => {
    for (const name of ["A", "B"])
      await app.service.createAccount({ recipeId: "cloudflare", name });
    const page = await open("accounts");
    const row = page.locator("ul[aria-label] > li").first();
    await row.waitFor();
    await page.keyboard.press("Tab");
    const gap = await row.evaluate((li: HTMLElement) => {
      li.focus();
      const ring = li.querySelector("[data-focus-ring]") as HTMLElement;
      return li.getBoundingClientRect().bottom - ring.getBoundingClientRect().bottom;
    });
    expect(gap).toBe(0);
  });

  it("mehr als 200 gescheiterte: die Seite sagt, dass nicht alle gezeigt werden", async () => {
    await seed(Array.from({ length: 205 }, () => "failed" as const));
    const page = await open("forwarding");
    const list = page.getByRole("list", { name: "Noch nicht zugestellt" });
    await uiPoll(() => list.getByRole("listitem").count()).toBe(200);
    expect(await page.getByText(/neuesten 200/).count()).toBe(1);
  });
});
