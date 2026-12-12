/**
 * Konten je Ziel (#64) in der Oberfläche: die Haken in der Kontenliste (dreistufiger Haken oben, Haken je Konto,
 * Rückfrage mit Anzahl, Sperre gegen schnelle Klicks), die Dialoge „Ziel hinzufügen“ (Webhook, Vorlage, E-Mail) und
 * „Ziel bearbeiten“ und die Anzeige „Kein Konto ausgewählt“ auf der Seite Weitergabe. Die ersten sechs Tests stammen
 * aus der Prüfung (TDD-Review). Echte Oberfläche (im Test gebaut), echter Server,
 * Chromium von Playwright. Alle Ziele erfunden (.example).
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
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
  }, 120_000);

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
    const context = await browser.newContext({ locale: "de-DE", viewport });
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
    const page = await open("accounts");
    const head = "Alle Konten an „Ziel“";
    await expect.poll(() => tri(page, head)).toBe("all");

    // voll → leer
    await page.getByRole("checkbox", { name: head, exact: true }).click();
    await expect.poll(() => selectionOf(hook.id)).toEqual([]);
    await expect.poll(() => tri(page, head)).toBe("none");
    // leer → voll
    await page.getByRole("checkbox", { name: head, exact: true }).click();
    await expect.poll(() => selectionOf(hook.id)).toBe("all");
    await expect.poll(() => tri(page, head)).toBe("all");

    // Ein Konto aus voll abwählen → Strich, die übrigen bleiben
    await page.getByRole("checkbox", { name: "„Konto B“ an „Ziel“", exact: true }).click();
    await expect.poll(() => selectionOf(hook.id)).toEqual([a, c].sort());
    await expect.poll(() => tri(page, head)).toBe("some");
    expect(await tri(page, "„Konto A“ an „Ziel“")).toBe("all");
    expect(await tri(page, "„Konto B“ an „Ziel“")).toBe("none");

    // Strich → voll
    await page.getByRole("checkbox", { name: head, exact: true }).click();
    await expect.poll(() => selectionOf(hook.id)).toBe("all");

    // Wieder Strich, dann alle einzeln angehakt → voll
    await page.getByRole("checkbox", { name: "„Konto B“ an „Ziel“", exact: true }).click();
    await expect.poll(() => tri(page, head)).toBe("some");
    await page.getByRole("checkbox", { name: "„Konto B“ an „Ziel“", exact: true }).click();
    await expect.poll(() => selectionOf(hook.id)).toBe("all");
    await expect.poll(() => tri(page, head)).toBe("all");
    expect(b).toBeTruthy();
  });

  it("Abwählen mit offenen Zustellungen fragt mit der Anzahl; Abbrechen ändert nichts, Verwerfen entfernt nur die offenen, damit nichts ohne Bestätigung wegfällt", async () => {
    const a = await account("Konto A");
    const b = await account("Konto B");
    const hook = await target("Ziel", [a, b]);
    seedDeliveries(hook.id, a, ["pending", "failed", "sent"]);
    const page = await open("accounts");
    const cell = page.getByRole("checkbox", { name: "„Konto A“ an „Ziel“", exact: true });
    await expect.poll(() => tri(page, "„Konto A“ an „Ziel“")).toBe("all");

    await cell.click();
    const dialog = page.getByRole("dialog");
    await expect.poll(() => dialog.textContent()).toContain("2 Zustellungen an „Ziel“ warten");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect.poll(() => dialog.count()).toBe(0);
    expect(await selectionOf(hook.id)).toEqual([a, b].sort());
    expect(deliveryStatuses(hook.id)).toEqual(["failed", "pending", "sent"]);
    expect(await tri(page, "„Konto A“ an „Ziel“")).toBe("all");

    await cell.click();
    await page.getByRole("dialog").getByRole("button", { name: "Verwerfen" }).click();
    await expect.poll(() => selectionOf(hook.id)).toEqual([b]);
    expect(deliveryStatuses(hook.id)).toEqual(["sent"]);
    await expect.poll(() => tri(page, "„Konto A“ an „Ziel“")).toBe("none");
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
    const page = await open("accounts");
    const head = "Alle Konten an „Ziel“";
    await expect.poll(() => tri(page, head)).toBe("all");
    await page.getByRole("checkbox", { name: head, exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect.poll(() => dialog.textContent()).toContain("3 Zustellungen");
    expect(await dialog.textContent()).toContain(
      "Eine der Zustellungen, die verworfen würden, gehört zu einer Rechnung ohne Konto",
    );
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    expect(await selectionOf(hook.id)).toBe("all");
    expect(deliveryStatuses(hook.id)).toEqual(["failed", "pending", "pending", "sent"]);

    await page.getByRole("checkbox", { name: head, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Verwerfen" }).click();
    await expect.poll(() => selectionOf(hook.id)).toEqual([]);
    expect(deliveryStatuses(hook.id)).toEqual(["sent"]);
    await expect.poll(() => page.getByRole("dialog").count()).toBe(0);
    await expect.poll(() => tri(page, head)).toBe("none");
  });

  it("Dialog „Ziel hinzufügen“: Haken „alle“ ist voll; ohne Haken lässt sich nicht speichern, damit kein Ziel aus Versehen nichts bekommt", async () => {
    await account("Konto A");
    const page = await open("forwarding");
    await page.getByRole("button", { name: "Ziel hinzufügen" }).click();
    await page.getByRole("button", { name: /Anderes Ziel \(Webhook\)/ }).click();
    const dialog = page.getByRole("dialog");
    const all = dialog.getByRole("checkbox", { name: "Alle Konten, auch künftige" });
    await expect.poll(() => all.isChecked()).toBe(true);
    const save = dialog.getByRole("button", { name: "Speichern" });
    expect(await save.isEnabled()).toBe(true);
    await all.click();
    await expect.poll(() => save.isDisabled()).toBe(true);
    // Einzelnes Konto angehakt: wieder speicherbar
    await dialog.getByRole("checkbox", { name: "Konto A" }).click();
    await expect.poll(() => save.isEnabled()).toBe(true);
  });

  it("Handy: „Alle Konten an dieses Ziel“ mit drei Zuständen und „Geht an“ je Konto speichern wie am Computer, damit die Auswahl auch am Handy geht", async () => {
    const a = await account("Konto A");
    await account("Konto B");
    const hook = await target("Ziel");
    const page = await open("accounts", { width: 375, height: 812 });
    const head = "Alle Konten an „Ziel“";
    await expect.poll(() => tri(page, head)).toBe("all");
    await page.getByRole("checkbox", { name: head, exact: true }).click();
    await expect.poll(() => selectionOf(hook.id)).toEqual([]);
    await expect.poll(() => tri(page, head)).toBe("none");
    // „Geht an“ unter Konto A: das Kästchen für „Ziel“
    const rowA = page.getByRole("listitem").filter({ hasText: "Konto A" });
    await rowA.getByRole("checkbox", { name: /Ziel/ }).click();
    await expect.poll(() => selectionOf(hook.id)).toEqual([a]);
    await expect.poll(() => rowA.getByRole("checkbox", { name: /Ziel/ }).isChecked()).toBe(true);
    await expect.poll(() => tri(page, head)).toBe("some");
  });

  it("Ziel ohne Konto: Weitergabe zeigt „Kein Konto ausgewählt“, die Fußzeile der Kontenliste „kein Konto“, damit ein stilles Ziel auffällt", async () => {
    const a = await account("Konto A");
    await target("Leer", []);
    await target("NurA", [a]);
    const page = await open("forwarding");
    await expect
      .poll(() => page.getByText("Kein Konto ausgewählt", { exact: true }).count())
      .toBe(1);
    await expect.poll(() => page.getByText("Konten: Konto A").count()).toBe(1);
    await page.evaluate(() => {
      location.hash = "#accounts";
    });
    await expect.poll(() => page.getByText("Ziel bekommt").count()).toBe(1);
    await expect
      .poll(() => page.getByText("kein Konto", { exact: true }).filter({ visible: true }).count())
      .toBe(1);
    await expect
      .poll(() => page.getByText("1 Konto", { exact: true }).filter({ visible: true }).count())
      .toBe(1);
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
    await expect.poll(() => save.isDisabled()).toBe(true);
    await dialog.getByRole("checkbox", { name: "Konto A" }).click();
    await save.click();
    await expect.poll(async () => (await app.service.listWebhooks()).length).toBe(1);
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
    await expect.poll(() => save.isDisabled()).toBe(true);
    await all.click();
    await expect.poll(() => save.isEnabled()).toBe(true);
    await save.click();
    await expect.poll(async () => (await app.service.listWebhooks()).length).toBe(1);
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

  it("Ziel bearbeiten zeigt die Auswahl nur an, mit Verweis in die Kontenliste, damit sie an einer Stelle geändert wird", async () => {
    const a = await account("Konto A");
    await account("Konto B");
    await target("NurA", [a]);
    const page = await open("forwarding");
    await page.getByRole("button", { name: "NurA bearbeiten" }).click();
    const dialog = page.getByRole("dialog");
    await expect
      .poll(() => dialog.locator("p", { hasText: "Konto A" }).textContent())
      .toMatch(/^Konto A\s+in Konten ändern$/);
    expect(await dialog.getByRole("checkbox", { name: "Konto A" }).count()).toBe(0);
    expect(await dialog.getByRole("checkbox", { name: "Alle Konten, auch künftige" }).count()).toBe(
      0,
    );
    await dialog.getByRole("link", { name: "in Konten ändern" }).click();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("#accounts");
  });

  it("solange ein Klick gespeichert wird, sind die übrigen Haken gesperrt, damit schnelle Klicks nicht durcheinandergehen", async () => {
    await account("Konto A");
    await account("Konto B");
    const hook = await target("Ziel");
    const page = await open("accounts");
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
    const cellA = page.getByRole("checkbox", { name: "„Konto A“ an „Ziel“", exact: true });
    const cellB = page.getByRole("checkbox", { name: "„Konto B“ an „Ziel“", exact: true });
    await expect.poll(() => cellA.isEnabled()).toBe(true);
    await cellA.click();
    await expect.poll(() => cellB.isDisabled()).toBe(true);
    expect(
      await page.getByRole("checkbox", { name: "Alle Konten an „Ziel“", exact: true }).isDisabled(),
    ).toBe(true);
    expect(puts).toBe(1);
    release();
    await expect.poll(() => cellB.isEnabled()).toBe(true);
    expect(await selectionOf(hook.id)).toHaveLength(1);
  });

  it("schlägt das Verwerfen fehl, bleibt die Rückfrage offen und zeigt den Fehler; nach Abbrechen lädt die Liste neu, damit niemand glaubt, es sei erledigt", async () => {
    const a = await account("Konto A");
    const b = await account("Konto B");
    const hook = await target("Ziel", [a, b]);
    seedDeliveries(hook.id, a, ["pending"]);
    const page = await open("accounts");
    await page.getByRole("checkbox", { name: "„Konto A“ an „Ziel“", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect.poll(() => dialog.count()).toBe(1);
    // Während die Rückfrage offen ist, löscht jemand das Ziel: das Verwerfen scheitert mit 404
    app.service.deleteWebhook(hook.id);
    await dialog.getByRole("button", { name: "Verwerfen" }).click();
    await expect
      .poll(() => dialog.getByRole("alert").textContent())
      .toContain("Ziel nicht gefunden");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect
      .poll(() =>
        page.getByRole("checkbox", { name: "Alle Konten an „Ziel“", exact: true }).count(),
      )
      .toBe(0);
  });

  it("die Legende zeigt die Kästchen wie die echten Haken, nicht ausgegraut, damit sie erklärt, was man sieht", async () => {
    await account("Konto A");
    await target("Ziel");
    const page = await open("accounts");
    const legend = page.locator("ul[inert]");
    await expect.poll(() => legend.locator("input").count()).toBe(3);
    const disabled = await legend
      .locator("input")
      .evaluateAll((list) => list.map((el) => (el as HTMLInputElement).disabled));
    expect(disabled).toEqual([false, false, false]);
  });
});
