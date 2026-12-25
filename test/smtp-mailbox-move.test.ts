/**
 * Zugang zum Senden „wie das Postfach“ bei einem Postfach ohne Anbieter-Vorlage (#93): Der von Hand eingetragene
 * Sendeserver gilt nur, solange das Postfach auf dem IMAP-Server liegt, für den er eingetragen wurde. Zieht das
 * Postfach um, geht nichts an den alten Server, auch keine Testmail; wartende Zustellungen gehen raus, sobald der neue
 * Server eingetragen ist. Alle Server sind erfunden (.test, RFC 2606).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { openDb } from "../src/server/db/index.ts";
import { settings } from "../src/server/db/schema.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
import { createService, retryDelaysMs, type Service } from "../src/server/service.ts";
import type { SmtpSettings } from "../src/server/smtp.ts";
import { errorText } from "../src/ui/errors.ts";
import { releasedAccount, testDir } from "./helpers.ts";

const PASSWORD = "Pw-postfach-7q2m";

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [],
  async listInvoices() {
    return [{ id: "R-1", date: "2026-11-02", total: 1999, title: "November" }];
  },
  async download(_ctx, invoice) {
    return {
      bytes: new TextEncoder().encode(`%PDF-1.4\n% ${invoice.id}\n%%EOF\n`),
      filename: `${invoice.id}.pdf`,
    };
  },
});

const mailboxOn = (host: string, user = "ich@beispiel.test", password = PASSWORD) => ({
  host,
  port: 993,
  user,
  password,
});

describe("Sendeserver gilt nur für den IMAP-Server des Postfachs", () => {
  let service: Service;
  let db: ReturnType<typeof openDb>;
  let cipher: Cipher;
  let cleanup: () => Promise<void>;
  let now: Date;
  let sent: SmtpSettings[];

  beforeEach(async () => {
    const t = await testDir("smtp-umzug");
    cleanup = t.cleanup;
    now = new Date("2026-12-01T10:00:00Z");
    sent = [];
    db = openDb(`${t.dir}/abgeholt.db`);
    cipher = await loadCipher(t.dir);
    service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["beispiel", { recipe, readme: null }]]),
      cipher,
      now: () => now,
      sendMail: async (smtp) => {
        sent.push(smtp);
        return { ok: true };
      },
    });
  });

  afterEach(async () => {
    await service.idle();
    db.$client.close();
    await cleanup();
  });

  const serverA = { host: "smtp.beispiel-a.test", port: 587 };
  const serverB = { host: "smtp.beispiel-b.test", port: 465 };

  async function setUpOnA() {
    await service.saveMailSettings(mailboxOn("imap.beispiel-a.test"));
    await service.saveSmtpSettings({ source: "mailbox", ...serverA, password: PASSWORD });
  }

  it("nach dem Umzug des Postfachs geht nichts an den alten Sendeserver, auch keine Testmail", async () => {
    await setUpOnA();
    await service.testSmtp();
    expect(sent.map((s) => s.host)).toEqual(["smtp.beispiel-a.test"]);

    await service.saveMailSettings(mailboxOn("imap.beispiel-b.test"));
    const error = await service.testSmtp().catch((e: unknown) => e);
    // Die Meldung nennt den Ort eindeutig, auch aus der Liste der Zustellungen heraus
    expect(error).toMatchObject({
      messageCode: "smtp_server_missing",
      message: "Server zum Senden fehlt: Trag ihn unter Einstellungen › Weitergabe ein",
    });
    expect(errorText(error as Error, "de")).toBe(
      "Server zum Senden fehlt: Trag ihn unter Einstellungen › Weitergabe ein",
    );
    expect(errorText(error as Error, "en")).toBe(
      "Server for sending missing: enter it under Settings › Forwarding",
    );
    // Die Einstellungen zeigen den alten Server nicht mehr als gültig
    expect(await service.getSmtpSettings()).toEqual({
      source: "mailbox",
      host: "",
      port: 0,
      user: "ich@beispiel.test",
      hasPassword: true,
      serverFromMailbox: false,
    });
    expect(sent).toHaveLength(1);
  });

  it("eine wartende Zustellung geht raus, sobald der neue Sendeserver eingetragen ist", async () => {
    await setUpOnA();
    await service.saveMailSettings(mailboxOn("imap.beispiel-b.test"));
    await service.createWebhook({ kind: "email", name: "M", to: "a@b.test", subject: "x" });
    const account = await releasedAccount(service, { recipeId: "beispiel", name: "Privat" });
    await service.startRun(account.id, { since: "2026-01-01" });
    await service.idle();
    await service.processDueDeliveries();
    const [waiting] = service.listDeliveries({});
    expect(waiting).toMatchObject({ status: "pending", responseStatus: null });
    expect(waiting?.lastError).toContain("Server zum Senden fehlt");
    expect(sent).toEqual([]);

    await service.saveSmtpSettings({ source: "mailbox", ...serverB, password: PASSWORD });
    now = new Date(now.getTime() + retryDelaysMs[0]!);
    await service.processDueDeliveries();
    expect(service.listDeliveries({})[0]).toMatchObject({ status: "sent" });
    expect(sent).toEqual([{ ...serverB, user: "ich@beispiel.test", password: PASSWORD }]);
  });

  it("neues Passwort oder neuer Benutzer auf demselben IMAP-Server ändert nichts", async () => {
    await setUpOnA();
    await service.saveMailSettings(mailboxOn("imap.beispiel-a.test", "ich@beispiel.test", "neu-1"));
    await service.testSmtp();
    await service.saveMailSettings(mailboxOn("imap.beispiel-a.test", "du@beispiel.test", "neu-2"));
    await service.testSmtp();
    // Groß- und Kleinschreibung im Namen des Servers ist derselbe Server
    await service.saveMailSettings(mailboxOn("IMAP.Beispiel-A.test", "du@beispiel.test", "neu-2"));
    await service.testSmtp();
    expect(sent).toEqual([
      { ...serverA, user: "ich@beispiel.test", password: "neu-1" },
      { ...serverA, user: "du@beispiel.test", password: "neu-2" },
      { ...serverA, user: "du@beispiel.test", password: "neu-2" },
    ]);
    expect(await service.getSmtpSettings()).toMatchObject({ ...serverA, serverFromMailbox: false });
  });

  it("ein Zugang ohne gemerkten Postfach-Server zählt wie ein Umzug, auch nach dem ersten Lesen", async () => {
    await service.saveMailSettings(mailboxOn("imap.beispiel-a.test"));
    // So hat ihn der Stand seit #91 gespeichert: Server zum Senden, aber kein IMAP-Server dazu
    const valueCiphertext = await cipher.encrypt({
      source: "mailbox",
      host: serverA.host,
      port: "587",
    });
    db.insert(settings)
      .values({ key: "smtp", valueCiphertext, updatedAt: now.toISOString() })
      .run();

    expect(await service.getSmtpSettings()).toMatchObject({ host: "", port: 0 });
    await expect(service.testSmtp()).rejects.toThrow("Server zum Senden fehlt");
    await expect(service.testSmtp()).rejects.toThrow("Server zum Senden fehlt");
    expect(sent).toEqual([]);

    await service.saveSmtpSettings({ source: "mailbox", ...serverA, password: PASSWORD });
    await service.testSmtp();
    expect(sent.map((s) => s.host)).toEqual([serverA.host]);
  });

  it("mit Anbieter-Vorlage folgt der Server weiter dem Postfach", async () => {
    await service.saveMailSettings(mailboxOn("imap.gmail.com"));
    await service.saveSmtpSettings({ source: "mailbox" });
    await service.saveMailSettings(mailboxOn("imap.gmx.net"));
    await service.testSmtp();
    expect(sent).toEqual([
      { host: "mail.gmx.net", port: 587, user: "ich@beispiel.test", password: PASSWORD },
    ]);
    expect(await service.getSmtpSettings()).toMatchObject({
      host: "mail.gmx.net",
      serverFromMailbox: true,
    });
  });

  it("der eigene Zugang zum Senden bleibt beim Umzug des Postfachs unverändert", async () => {
    await service.saveMailSettings(mailboxOn("imap.beispiel-a.test"));
    await service.saveSmtpSettings({
      source: "own",
      ...serverA,
      user: "versand@beispiel.test",
      password: "eigen-3x",
    });
    await service.saveMailSettings(mailboxOn("imap.beispiel-b.test"));
    await service.testSmtp();
    expect(sent).toEqual([{ ...serverA, user: "versand@beispiel.test", password: "eigen-3x" }]);
    expect(await service.getSmtpSettings()).toMatchObject({ source: "own", ...serverA });
  });
});
