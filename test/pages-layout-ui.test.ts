/**
 * Konten, Rechnungen und Weitergabe (dazu die Rezeptkarten): nichts Wichtiges liegt außerhalb des Bilds (Handy, Tablet, Computer), der
 * Tastaturfokus bleibt nach „Abbrechen“ und „Jetzt senden“ erhalten, und offene Zustellungen gehen nicht zwischen
 * vielen angekommenen verloren. Echte Oberfläche (im Test gebaut), echter Server, Chromium. Ziele erfunden (.example).
 */

import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Aufbau der Seiten Konten, Rechnungen und Weitergabe", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;
  let answer: () => Response;

  beforeAll(async () => {
    const t = await testDir("pages-layout-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("pages-layout");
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

  /** Elemente im Inhalt, die seitlich scrollen oder über den Rand des Fensters ragen */
  const sideways = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll("main, main *")]
        .filter((el) => {
          const scrolls =
            getComputedStyle(el).overflowX === "auto" && el.scrollWidth > el.clientWidth;
          const box = el.getBoundingClientRect();
          const srOnly = box.width <= 1;
          return scrolls || (!srOnly && box.right > document.documentElement.clientWidth);
        })
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`),
    );

  for (const width of [375, 820, 1100, 1280])
    it(`bei ${width} px liegen Schritt, Betrag und „Jetzt senden“ im Bild, auch mit acht Zielen, damit niemand seitlich scrollen muss`, async () => {
      await seed(["pending", "sent"], 8);
      const page = await open("accounts", width);
      await page.getByRole("button", { name: /^Abrufen: Telekom/ }).waitFor();
      expect(await sideways(page)).toEqual([]);

      await page.goto(`http://127.0.0.1:${server.port}/#invoices`);
      await page.getByRole("button", { name: /302-0000000-0 herunterladen/ }).waitFor();
      await uiPoll(() =>
        page.getByText("12,34 €", { exact: true }).filter({ visible: true }).count(),
      ).toBe(2);
      expect(await sideways(page)).toEqual([]);

      await page.goto(`http://127.0.0.1:${server.port}/#forwarding`);
      await page.getByRole("button", { name: /^Jetzt senden/ }).waitFor();
      expect(await sideways(page)).toEqual([]);
    });

  for (const width of [320, 390])
    it(`bei ${width} px ragt die Rezeptseite nicht seitlich über, auch mit dem langen Namen „Amazon Seller Central – Verkaufsgebühren“`, async () => {
      const page = await open("recipes", width);
      await page.getByRole("button", { name: /Amazon Seller Central/ }).waitFor();
      expect(await sideways(page)).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
    });

  it("die Rezeptkarte nennt das Datum „Zuletzt geprüft“ aus der README im Format der Oberfläche", async () => {
    const page = await open("recipes");
    const card = page.getByRole("button", { name: /Amazon Seller Central/ });
    const readme = readFileSync("recipes/de/amazon-seller-central/README.md", "utf8");
    const tested = readme.match(/^Zuletzt geprüft: (\d{4})-(\d{2})-(\d{2})/m);
    if (!tested) throw new Error("README ohne Datum „Zuletzt geprüft“");
    const [, year, month, day] = tested;
    expect(await card.textContent()).toContain(`Zuletzt geprüft: ${day}.${month}.${year}`);
  });

  it("eine alte gescheiterte Zustellung steht auch nach mehr als 200 angekommenen da, sonst bliebe sie unbemerkt", async () => {
    await seed(["failed", ...Array.from({ length: 205 }, () => "sent" as const)]);
    const page = await open("forwarding");
    const list = page.getByRole("list", { name: "Noch nicht zugestellt" });
    await uiPoll(() => list.getByRole("listitem").count()).toBe(1);
    expect(await list.textContent()).toContain("302-0000000-0");
  });

  it("„Jetzt senden“ sagt, ob es geklappt hat: bei Erfolg geht der Fokus auf die Überschrift, bei einem Fehler bleibt er am Knopf", async () => {
    await seed(["failed"]);
    const page = await open("forwarding");
    const send = page.getByRole("button", { name: /^Jetzt senden/ });
    answer = () => new Response("kaputt", { status: 500 });
    await send.focus();
    await page.keyboard.press("Enter");
    await uiPoll(() => page.getByRole("alert").count()).toBe(1);
    expect(await page.getByRole("alert").textContent()).toContain(
      "302-0000000-0 ist nicht bei „Ziel 1“ angekommen",
    );
    expect(await send.evaluate((el) => el === document.activeElement)).toBe(true);

    answer = () => new Response("ok", { status: 201 });
    await uiPoll(() => send.isEnabled()).toBe(true);
    await page.keyboard.press("Enter");
    await uiPoll(() => page.getByRole("status").textContent()).toBe(
      "302-0000000-0 an „Ziel 1“ zugestellt.",
    );
    await uiPoll(() => send.count()).toBe(0);
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Zustellungen");
  });

  it("nach „Abbrechen“ steht der Fokus wieder dort, wo der Dialog geöffnet wurde, auch über das Menü und über zwei Dialoge", async () => {
    await seed([]);
    const page = await open("accounts");
    const more = page.getByRole("button", { name: /^Mehr zu Telekom/ });
    await more.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: /^Telekom.* bearbeiten$/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();
    await uiPoll(() => page.getByRole("dialog").count()).toBe(0);
    await uiPoll(() => more.evaluate((el) => el === document.activeElement)).toBe(true);

    await page.goto(`http://127.0.0.1:${server.port}/#forwarding`);
    const add = page.getByRole("button", { name: "Ziel hinzufügen" });
    await add.click();
    await page.getByRole("button", { name: /Anderes Ziel \(Webhook\)/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();
    await uiPoll(() => page.getByRole("dialog").count()).toBe(0);
    await uiPoll(() => add.evaluate((el) => el === document.activeElement)).toBe(true);
  });

  it("die Vorschau einer Rechnung schließt mit Esc, weil der Fokus auf „Schließen“ beginnt und nicht im PDF", async () => {
    await seed(["sent"]);
    const page = await open("invoices");
    await page.getByRole("button", { name: "302-0000000-0", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    await uiPoll(() =>
      page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
    ).toBe("Schließen");
    await page.keyboard.press("Escape");
    await uiPoll(() => page.getByRole("dialog").count()).toBe(0);
  });

  it("„Alle abrufen“ verschiebt die Liste nicht, wenn die Rückmeldung erscheint", async () => {
    await seed([]);
    const page = await open("accounts");
    // Ohne echten Abruf: nur die Rückmeldung zählt
    await page.route("**/api/v1/runs/all", (route) =>
      route.fulfill({ status: 202, contentType: "application/json", body: '{"queued":1}' }),
    );
    const top = () =>
      page.locator("ul[aria-label] > li").evaluate((el) => el.getBoundingClientRect().top);
    const before = await top();
    await page.getByRole("button", { name: "Alle abrufen" }).click();
    await uiPoll(() => page.getByRole("status").textContent()).not.toBe("");
    expect(await top()).toBe(before);
  });
});
