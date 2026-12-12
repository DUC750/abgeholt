/**
 * Die Frage nach dem ersten Abruf (#84) in der Oberfläche: Nach „Senden“ oder „Nicht senden“ verschwindet die Fläche
 * samt dem gedrückten Knopf. Der Fokus geht dann auf die Zeile des Kontos, und die Live-Region sagt, was geschah.
 * Echte Oberfläche (im Test gebaut), echter Server, Chromium von Playwright. Ziele erfunden (.example).
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

/** Unter Last (volle Suite, Chromium) braucht die Antwort länger als die Vorgabe von expect.poll (1 s) */
const POLL = { timeout: 10_000 };

describe("Frage nach dem ersten Abruf in der Oberfläche (#84)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("held-invoices-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  }, 120_000);

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("held-invoices-ui");
    cleanup = t.cleanup;
    dataDir = t.dir;
    app = await createApp({ dataDir, recipesDir: "recipes", uiDir, deliveryIntervalMs: 0 });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.app.fetch });
    browser = await chromium.launch();
  });

  afterEach(async () => {
    await browser.close();
    server.stop(true);
    await app.close();
    await cleanup();
  });

  /** Neues Konto mit einem gescheiterten ersten Abruf, der `count` Rechnungen gespeichert hat */
  async function heldAccount(name: string, count: number) {
    const id = (await app.service.createAccount({ recipeId: "cloudflare", name })).id;
    // Die Datei, die eine Zustellung nach „Senden“ liest
    await Bun.write(join(dataDir, "x.pdf"), "%PDF-1.4\n%%EOF\n");
    const db = new Database(join(dataDir, "abgeholt.db"));
    try {
      db.run(
        "INSERT INTO runs (id, account_id, recipe_id, recipe_version, status, since) VALUES (?, ?, 'cloudflare', '1.0.0', 'failed', '2026-01-01')",
        [`run-${id}`, id],
      );
      for (let n = 0; n < count; n++)
        db.run(
          "INSERT INTO invoices (id, recipe_id, account_id, run_id, invoice_id, date, kind, path, sha256, size) VALUES (?, 'cloudflare', ?, ?, ?, '2026-11-01', 'pdf', 'x.pdf', 'h', 1)",
          [`i-${id}-${n}`, id, `run-${id}`, `${name}-${n}`],
        );
    } finally {
      db.close();
    }
    return id;
  }

  async function open(): Promise<Page> {
    const context = await browser.newContext({
      locale: "de-DE",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#accounts`);
    return page;
  }

  const focused = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement;
      return { tag: el?.tagName ?? "", text: el?.textContent ?? "" };
    });

  it("nach „Senden“ steht der Fokus auf der Zeile des Kontos und die Live-Region nennt die Ziele, damit Tastatur und Screenreader nicht auf dem Seitenanfang landen", async () => {
    await heldAccount("Telekom", 2);
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    await app.service.createWebhook({ name: "Buchhaltung", url: "https://bh.example/upload" });
    const page = await open();
    const send = page.getByRole("button", { name: "Senden", exact: true });
    await send.focus();
    await page.keyboard.press("Enter");
    await expect
      .poll(() => page.getByRole("status").textContent(), POLL)
      .toBe("Telekom: an 2 Ziele gesendet.");
    const active = await focused(page);
    expect(active.tag).toBe("LI");
    expect(active.text).toContain("Telekom");
    expect(await app.service.listDeliveries({})).toHaveLength(4);
  });

  it("die Zahl in „an N Ziele gesendet“ kommt aus der Antwort des Servers: wird zwischen Anzeige und Klick ein Ziel abgewählt, nennt die Meldung trotzdem die Ziele, an die wirklich gesendet wurde", async () => {
    const id = await heldAccount("Telekom", 1);
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    const other = await app.service.createWebhook({
      name: "Buchhaltung",
      url: "https://bh.example/upload",
    });
    const page = await open();
    const question = page.locator("p[id^=held-]");
    await expect.poll(() => question.textContent(), POLL).toContain("„Buchhaltung“");
    // Anderswo (API, zweiter Tab) wird das Konto am Ziel Buchhaltung abgewählt; die Seite zeigt noch zwei Ziele
    await app.service.setWebhookAccount(other.id, id, { selected: false });
    expect(await question.textContent()).toContain("„Buchhaltung“");
    await page.getByRole("button", { name: "Senden", exact: true }).click();
    await expect
      .poll(() => page.getByRole("status").textContent(), POLL)
      .toBe("Telekom: an 1 Ziel gesendet.");
    expect(await app.service.listDeliveries({})).toHaveLength(1);
  });

  it("die Kontozeile zeigt den Fokus nach einer Antwort mit der Tastatur sichtbar, damit man sieht, wo man steht", async () => {
    await heldAccount("Telekom", 1);
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    const page = await open();
    const send = page.getByRole("button", { name: "Senden", exact: true });
    await send.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => send.count(), POLL).toBe(0);
    // Den Rahmen zeichnet ein eigenes Element in der Zeile (AccountList.tsx, FocusRing), nicht ihre outline
    const ring = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const frame = el.querySelector("[data-focus-ring]") as HTMLElement;
      const style = getComputedStyle(frame);
      const probe = document.createElement("span");
      probe.style.color = "var(--foreground)";
      document.body.append(probe);
      const foreground = getComputedStyle(probe).color;
      probe.remove();
      const sides = ["Top", "Right", "Bottom", "Left"] as const;
      return {
        tag: el.tagName,
        visible: el.matches(":focus-visible") && frame.getClientRects().length > 0,
        style: [
          ...new Set(sides.map((s) => style.getPropertyValue(`border-${s.toLowerCase()}-style`))),
        ],
        width: [
          ...new Set(sides.map((s) => style.getPropertyValue(`border-${s.toLowerCase()}-width`))),
        ],
        foreground: [
          ...new Set(sides.map((s) => style.getPropertyValue(`border-${s.toLowerCase()}-color`))),
        ].every((c) => c === foreground),
      };
    });
    expect(ring).toEqual({
      tag: "LI",
      visible: true,
      style: ["solid"],
      width: ["2px"],
      foreground: true,
    });
  });

  it("nach einer Antwort mit der Maus zeigt die Kontozeile keinen Fokusrahmen, damit ein Klick keinen Rahmen hinterlässt", async () => {
    await heldAccount("Telekom", 1);
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    const page = await open();
    const send = page.getByRole("button", { name: "Senden", exact: true });
    await send.click();
    await expect.poll(() => send.count(), POLL).toBe(0);
    const ring = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const frame = el.querySelector("[data-focus-ring]") as HTMLElement | null;
      return { tag: el.tagName, shown: frame !== null && frame.getClientRects().length > 0 };
    });
    expect(ring).toEqual({ tag: "LI", shown: false });
  });

  it("nach „Nicht senden, nur künftige“ steht der Fokus auf der Zeile und die Live-Region sagt, dass künftige Rechnungen rausgehen, damit die Antwort nicht stumm verschwindet", async () => {
    await heldAccount("Vodafone", 1);
    await app.service.createWebhook({ name: "Steuerberatung", url: "https://stb.example/upload" });
    const page = await open();
    await page.getByRole("button", { name: "Nicht senden, nur künftige" }).click();
    await expect
      .poll(() => page.getByRole("status").textContent(), POLL)
      .toBe("Vodafone ist freigegeben: Künftige Rechnungen gehen raus.");
    const active = await focused(page);
    expect(active.tag).toBe("LI");
    expect(active.text).toContain("Vodafone");
    expect(await app.service.listDeliveries({})).toHaveLength(0);
  });
});
