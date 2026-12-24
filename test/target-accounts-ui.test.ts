/**
 * Konten je Ziel (#64) in der Oberfläche: die Haken im Dialog „Konten für <Ziel>“ (dreistufiger Haken oben, Haken je
 * Konto, Rückfrage mit Anzahl, Sperre gegen schnelle Klicks) und im Dialog „Ziele von <Konto>“, die Dialoge „Ziel
 * hinzufügen“ (Webhook, Vorlage, E-Mail) und „Ziel bearbeiten“ und die Anzeige „Kein Konto ausgewählt“ auf der Seite
 * Weitergabe. Die ersten sechs Tests stammen aus der Prüfung (TDD-Review). Echte Oberfläche (im Test gebaut), echter
 * Server, Chromium von Playwright. Alle Ziele erfunden (.example).
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, uiContext, uiPoll } from "./helpers.ts";
import { buildUi } from "./ui-build.ts";

describe("Konten je Ziel in der Oberfläche (#64)", () => {
  let uiDir: string;
  let removeUi: () => Promise<void>;
  let dataDir: string;
  let app: Awaited<ReturnType<typeof createApp>>;
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const t = await testDir("pruef-64-ui-dist");
    removeUi = t.cleanup;
    uiDir = `${t.dir}/dist`;
    await buildUi(uiDir);
  });

  afterAll(async () => {
    await removeUi();
  });

  beforeEach(async () => {
    const t = await testDir("pruef-64-ui");
    cleanup = t.cleanup;
    dataDir = t.dir;
    app = await createApp({
      dataDir,
      recipesDir: "recipes",
      targetsDir: "targets",
      uiDir,
      deliveryIntervalMs: 0,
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

  const account = async (name: string) =>
    (await app.service.createAccount({ recipeId: "cloudflare", name })).id;

  const target = (name: string, accounts?: "all" | string[]) =>
    app.service.createWebhook({
      name,
      url: "https://ziel.example/upload",
      ...(accounts ? { accounts } : {}),
    });

  const selectionOf = async (id: string) => (await app.service.getWebhook(id)).accounts;

  async function open(hash: string, viewport = { width: 1400, height: 900 }): Promise<Page> {
    const context = await uiContext(browser, { locale: "de-DE", viewport });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.port}/#${hash}`);
    return page;
  }

  /** Zustand eines Kästchens: voll, Strich oder leer */
  const tri = (page: Page, name: string) =>
    page
      .getByRole("checkbox", { name, exact: true })
      .evaluate((el: HTMLInputElement) =>
        el.indeterminate ? "some" : el.checked ? "all" : "none",
      );

  /** Haken oben im Dialog „Konten für <Ziel>“ */
  const ALL = "Alle Konten, auch künftige";

  /** Seite Weitergabe mit offenem Dialog „Konten für <Ziel>“ */
  async function openAccountsOf(target: string, viewport?: { width: number; height: number }) {
    const page = await open("forwarding", viewport);
    await page.getByRole("button", { name: `Konten für „${target}“ ändern` }).click();
    await page.getByRole("dialog", { name: `Konten für „${target}“` }).waitFor();
    return page;
  }

  /** Offene und zugestellte Zustellungen direkt in der Datenbank, wie sie ein Abruf hinterlässt */
  function seedDeliveries(webhookId: string, accountId: string, statuses: string[]) {
    const db = new Database(join(dataDir, "abgeholt.db"), { strict: true });
    statuses.forEach((status, i) => {
      db.run(
        `INSERT INTO invoices (id, recipe_id, account_id, invoice_id, date, kind, path, sha256, size)
         VALUES ('inv-${i}', 'cloudflare', '${accountId}', 'R-${i}', '2026-11-0${i + 1}', 'pdf', 'x.pdf', 'h${i}', 1)`,
      );
      db.run(
        `INSERT INTO deliveries (id, webhook_id, invoice_id, status, attempts, next_attempt_at)
         VALUES ('d-${i}', '${webhookId}', 'inv-${i}', '${status}', 1, '2099-01-01T00:00:00.000Z')`,
      );
    });
    db.close();
  }

  function deliveryStatuses(webhookId: string) {
    const db = new Database(join(dataDir, "abgeholt.db"), { strict: true });
    const rows = db
      .query("SELECT status FROM deliveries WHERE webhook_id = ? ORDER BY status")
      .all(webhookId) as { status: string }[];
    db.close();
    return rows.map((r) => r.status);
  }

  it("Haken oben: voll wird leer, leer wird voll; ein Konto aus voll abgewählt ergibt den Strich; alle einzeln angehakt wieder voll, damit der Haken zeigt, was das Ziel bekommt", async () => {
    const a = await account("Konto A");
    const b = await account("Konto B");
    const c = await account("Konto C");
    const hook = await target("Ziel");
    const page = await openAccountsOf("Ziel");
    const head = ALL;
    await uiPoll(() => tri(page, head)).toBe("all");

    // voll → leer
    await page.getByRole("checkbox", { name: head, exact: true }).click();
    await uiPoll(() => selectionOf(hook.id)).toEqual([]);
    await uiPoll(() => tri(page, head)).toBe("none");
    // leer → voll
    await page.getByRole("checkbox", { name: head, exact: true }).click();
    await uiPoll(() => selectionOf(hook.id)).toBe("all");
    await uiPoll(() => tri(page, head)).toBe("all");

    // Ein Konto aus voll abwählen → Strich, die übrigen bleiben
    await page.getByRole("checkbox", { name: "Konto B", exact: true }).click();
    await uiPoll(() => selectionOf(hook.id)).toEqual([a, c].sort());
    await uiPoll(() => tri(page, head)).toBe("some");
    expect(await tri(page, "Konto A")).toBe("all");
    expect(await tri(page, "Konto B")).toBe("none");

    // Strich → voll
    await page.getByRole("checkbox", { name: head, exact: true }).click();
    await uiPoll(() => selectionOf(hook.id)).toBe("all");

    // Wieder Strich, dann alle einzeln angehakt → voll
    await page.getByRole("checkbox", { name: "Konto B", exact: true }).click();
    await uiPoll(() => tri(page, head)).toBe("some");
    await page.getByRole("checkbox", { name: "Konto B", exact: true }).click();
    await uiPoll(() => selectionOf(hook.id)).toBe("all");
    await uiPoll(() => tri(page, head)).toBe("all");
    expect(b).toBeTruthy();
  });

  it("Abwählen mit offenen Zustellungen fragt mit der Anzahl; Abbrechen ändert nichts, Verwerfen entfernt nur die offenen, damit nichts ohne Bestätigung wegfällt", async () => {
    const a = await account("Konto A");
    const b = await account("Konto B");
    const hook = await target("Ziel", [a, b]);
    seedDeliveries(hook.id, a, ["pending", "failed", "sent"]);
    const page = await openAccountsOf("Ziel");
    const cell = page.getByRole("checkbox", { name: "Konto A", exact: true });
    await uiPoll(() => tri(page, "Konto A")).toBe("all");

    await cell.click();
    const dialog = page.getByRole("dialog", { name: "Offene Zustellungen verwerfen?" });
    await uiPoll(() => dialog.textContent()).toContain("2 Zustellungen an „Ziel“ warten");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await uiPoll(() => dialog.count()).toBe(0);
    expect(await selectionOf(hook.id)).toEqual([a, b].sort());
    expect(deliveryStatuses(hook.id)).toEqual(["failed", "pending", "sent"]);
    expect(await tri(page, "Konto A")).toBe("all");

    await cell.click();
    await page
      .getByRole("dialog", { name: "Offene Zustellungen verwerfen?" })
      .getByRole("button", { name: "Verwerfen" })
      .click();
    await uiPoll(() => selectionOf(hook.id)).toEqual([b]);
    expect(deliveryStatuses(hook.id)).toEqual(["sent"]);
    await uiPoll(() => tri(page, "Konto A")).toBe("none");
  });

  it("Haken oben bei voll mit offenen Zustellungen fragt ebenfalls nach, nennt die ohne Konto und verwirft erst nach Bestätigung, damit auch der Haken oben nichts ohne Bestätigung verwirft", async () => {
    const a = await account("Konto A");
    const hook = await target("Ziel");
    seedDeliveries(hook.id, a, ["pending", "failed", "sent"]);
    // Dazu eine wartende Zustellung einer Rechnung ohne Konto (ihr Konto wurde gelöscht)
    const db = new Database(join(dataDir, "abgeholt.db"), { strict: true });
    db.run(
      "INSERT INTO invoices (id, recipe_id, account_id, invoice_id, date, kind, path, sha256, size) VALUES ('ohne', 'cloudflare', NULL, 'R-ohne', '2026-11-09', 'pdf', 'x.pdf', 'h', 1)",
    );
    db.run(
      `INSERT INTO deliveries (id, webhook_id, invoice_id, status, attempts, next_attempt_at) VALUES ('d-ohne', '${hook.id}', 'ohne', 'pending', 1, '2099-01-01T00:00:00.000Z')`,
    );
    db.close();
    const page = await openAccountsOf("Ziel");
    const head = ALL;
    await uiPoll(() => tri(page, head)).toBe("all");
    await page.getByRole("checkbox", { name: head, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Offene Zustellungen verwerfen?" });
    await uiPoll(() => dialog.textContent()).toContain("3 Zustellungen");
    expect(await dialog.textContent()).toContain(
      "Eine der Zustellungen, die verworfen würden, gehört zu einem Dokument ohne Konto",
    );
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    expect(await selectionOf(hook.id)).toBe("all");
    expect(deliveryStatuses(hook.id)).toEqual(["failed", "pending", "pending", "sent"]);

    await page.getByRole("checkbox", { name: head, exact: true }).click();
    await page
      .getByRole("dialog", { name: "Offene Zustellungen verwerfen?" })
      .getByRole("button", { name: "Verwerfen" })
      .click();
    await uiPoll(() => selectionOf(hook.id)).toEqual([]);
    expect(deliveryStatuses(hook.id)).toEqual(["sent"]);
    await uiPoll(() =>
      page.getByRole("dialog", { name: "Offene Zustellungen verwerfen?" }).count(),
    ).toBe(0);
    await uiPoll(() => tri(page, head)).toBe("none");
  });

  it("Dialog „Ziel hinzufügen“: Haken „alle“ ist voll; ohne Haken lässt sich nicht speichern, damit kein Ziel aus Versehen nichts bekommt", async () => {
    await account("Konto A");
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
    await page.getByRole("button", { name: /Anderes Ziel \(Webhook\)/ }).click();
    const dialog = page.getByRole("dialog");
    const all = dialog.getByRole("checkbox", { name: "Alle Konten, auch künftige" });
    await uiPoll(() => all.isChecked()).toBe(true);
    const save = dialog.getByRole("button", { name: "Speichern" });
    expect(await save.isEnabled()).toBe(true);
    await all.click();
    await uiPoll(() => save.isDisabled()).toBe(true);
    // Einzelnes Konto angehakt: wieder speicherbar
    await dialog.getByRole("checkbox", { name: "Konto A" }).click();
    await uiPoll(() => save.isEnabled()).toBe(true);
  });

  it("Handy: beide Dialoge speichern wie am Computer, damit die Auswahl auch am Handy geht", async () => {
    const a = await account("Konto A");
    await account("Konto B");
    const hook = await target("Ziel");
    const page = await openAccountsOf("Ziel", { width: 375, height: 812 });
    await uiPoll(() => tri(page, ALL)).toBe("all");
    await page.getByRole("checkbox", { name: ALL, exact: true }).click();
    await uiPoll(() => selectionOf(hook.id)).toEqual([]);
    await uiPoll(() => tri(page, ALL)).toBe("none");
    await page.getByRole("button", { name: "Schließen" }).click();
    // „Geht an“ am Konto A: das Kästchen für „Ziel“
    await page.evaluate(() => {
      location.hash = "#accounts";
    });
    await page.getByRole("button", { name: /Ziele von Konto A ändern/ }).click();
    await page.getByRole("dialog").getByRole("checkbox", { name: "Ziel" }).click();
    await uiPoll(() => selectionOf(hook.id)).toEqual([a]);
    await uiPoll(() => tri(page, "Ziel")).toBe("all");
  });

  it("Ziel ohne Konto: Weitergabe zeigt „Kein Konto ausgewählt“; ein Konto ohne Ziel zeigt „kein Ziel“, damit beides auffällt", async () => {
    const a = await account("Konto A");
    await account("Konto B");
    await target("Leer", []);
    await target("NurA", [a]);
    const page = await open("forwarding");
    await uiPoll(() => page.getByText("Kein Konto ausgewählt", { exact: true }).count()).toBe(1);
    await uiPoll(() => page.getByText("Konten: Konto A").count()).toBe(1);
    await page.evaluate(() => {
      location.hash = "#accounts";
    });
    await uiPoll(() =>
      page.getByRole("button", { name: "Geht an: NurA – Ziele von Konto A ändern" }).count(),
    ).toBe(1);
    await uiPoll(() =>
      page.getByRole("button", { name: "Geht an: kein Ziel – Ziele von Konto B ändern" }).count(),
    ).toBe(1);
  });

  it("Vorlage: ohne Haken kein Anbinden, ein angehaktes Konto wird mitgespeichert, damit auch Vorlagen-Ziele nur ihre Konten bekommen", async () => {
    const a = await account("Konto A");
    await account("Konto B");
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
    await page.getByRole("button", { name: /^Haben/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Adresse von Haben").fill("https://haben.example");
    await dialog.getByLabel("API-Token").fill("hb_beispiel");
    const all = dialog.getByRole("checkbox", { name: "Alle Konten, auch künftige" });
    const save = dialog.getByRole("button", { name: "Anbinden" });
    await all.click();
    await uiPoll(() => save.isDisabled()).toBe(true);
    await dialog.getByRole("checkbox", { name: "Konto A" }).click();
    await save.click();
    await uiPoll(async () => (await app.service.listWebhooks()).length).toBe(1);
    expect((await app.service.listWebhooks())[0]).toMatchObject({
      template: "haben",
      accounts: [a],
    });
  });

  it("E-Mail: ohne Haken kein Speichern, mit „alle“ wieder speicherbar und als „alle Konten“ gespeichert, damit der Haken oben auch hier gilt", async () => {
    await account("Konto A");
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
    await page.getByRole("button", { name: /^E-Mail/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Kanzlei");
    await dialog.getByLabel("Empfänger").fill("belege@kanzlei.example");
    const all = dialog.getByRole("checkbox", { name: "Alle Konten, auch künftige" });
    const save = dialog.getByRole("button", { name: "Speichern" });
    await all.click();
    await uiPoll(() => save.isDisabled()).toBe(true);
    await all.click();
    await uiPoll(() => save.isEnabled()).toBe(true);
    await save.click();
    await uiPoll(async () => (await app.service.listWebhooks()).length).toBe(1);
    expect((await app.service.listWebhooks())[0]).toMatchObject({ kind: "email", accounts: "all" });
  });

  it('E-Mail-Dialog: der Nachrichtentext behält die Rechtschreibprüfung (spellcheck="true"), Empfänger und Absender nicht; sonst gäbe es beim Text keine Prüfung und bei den Adressen rote Wellen', async () => {
    await account("Konto A");
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
    await page.getByRole("button", { name: /^E-Mail/ }).click();
    const dialog = page.getByRole("dialog");
    expect(await dialog.getByLabel("Text", { exact: true }).getAttribute("spellcheck")).toBe(
      "true",
    );
    expect(await dialog.getByLabel("Empfänger").getAttribute("spellcheck")).toBe("false");
    expect(await dialog.getByLabel("Absender").getAttribute("spellcheck")).toBe("false");
  });

  it('Webhook-Dialog: Header und Parameter tragen spellcheck="false", sonst bekämen die Textfelder rote Wellen', async () => {
    await account("Konto A");
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
    await page.getByRole("button", { name: /Anderes Ziel \(Webhook\)/ }).click();
    const dialog = page.getByRole("dialog");
    expect(await dialog.getByLabel("Header", { exact: true }).getAttribute("spellcheck")).toBe(
      "false",
    );
    expect(await dialog.getByLabel("Parameter", { exact: true }).getAttribute("spellcheck")).toBe(
      "false",
    );
  });

  it("Ziel bearbeiten zeigt die Auswahl nur an, und „ändern“ führt zu den Haken des Ziels, damit sie nicht nebenbei beim Speichern geändert wird", async () => {
    const a = await account("Konto A");
    await account("Konto B");
    await target("NurA", [a]);
    const page = await open("forwarding");
    await page.getByRole("button", { name: "NurA bearbeiten" }).click();
    const dialog = page.getByRole("dialog");
    await uiPoll(() => dialog.locator("p", { hasText: "Konto A" }).textContent()).toMatch(
      /^Konto A\s+ändern$/,
    );
    expect(await dialog.getByRole("checkbox", { name: "Konto A" }).count()).toBe(0);
    expect(await dialog.getByRole("checkbox", { name: "Alle Konten, auch künftige" }).count()).toBe(
      0,
    );
    await dialog.getByRole("button", { name: "ändern" }).click();
    await page.getByRole("dialog", { name: "Konten für „NurA“" }).waitFor();
    await uiPoll(() => tri(page, ALL)).toBe("some");
    expect(await tri(page, "Konto A")).toBe("all");
    expect(await tri(page, "Konto B")).toBe("none");
  });

  it("solange ein Klick gespeichert wird, sind die übrigen Haken gesperrt, damit schnelle Klicks nicht durcheinandergehen", async () => {
    await account("Konto A");
    await account("Konto B");
    const hook = await target("Ziel");
    const page = await openAccountsOf("Ziel");
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    let puts = 0;
    await page.route("**/api/v1/webhooks/*/accounts/*", async (route) => {
      puts++;
      await held;
      await route.continue();
    });
    const cellA = page.getByRole("checkbox", { name: "Konto A", exact: true });
    const cellB = page.getByRole("checkbox", { name: "Konto B", exact: true });
    await uiPoll(() => cellA.isEnabled()).toBe(true);
    await cellA.click();
    await uiPoll(() => cellB.isDisabled()).toBe(true);
    expect(await page.getByRole("checkbox", { name: ALL, exact: true }).isDisabled()).toBe(true);
    expect(puts).toBe(1);
    release();
    await uiPoll(() => cellB.isEnabled()).toBe(true);
    expect(await selectionOf(hook.id)).toHaveLength(1);
  });

  it("schlägt das Verwerfen fehl, bleibt die Rückfrage offen und zeigt den Fehler; nach Abbrechen lädt die Liste neu, damit niemand glaubt, es sei erledigt", async () => {
    const a = await account("Konto A");
    const b = await account("Konto B");
    const hook = await target("Ziel", [a, b]);
    seedDeliveries(hook.id, a, ["pending"]);
    const page = await openAccountsOf("Ziel");
    await page.getByRole("checkbox", { name: "Konto A", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Offene Zustellungen verwerfen?" });
    await uiPoll(() => dialog.count()).toBe(1);
    // Während die Rückfrage offen ist, löscht jemand das Ziel: das Verwerfen scheitert mit 404
    app.service.deleteWebhook(hook.id);
    await dialog.getByRole("button", { name: "Verwerfen" }).click();
    await uiPoll(() => dialog.getByRole("alert").textContent()).toContain("Ziel nicht gefunden");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await uiPoll(() => page.getByRole("checkbox", { name: ALL, exact: true }).count()).toBe(0);
  });
});
