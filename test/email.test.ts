/**
 * Ziel „E-Mail“ der Weitergabe (#63): Versand über einen lokalen SMTP-Testserver (smtp-server.ts) mit dem echten
 * nodemailer, Wiederholung nach SMTP-Antwortcode (RFC 5321, Abschnitt 4.2.1: 4xx vorübergehend, 5xx dauerhaft),
 * dasselbe Einreihen und dieselbe Tabelle wie beim Webhook, Zugang verschlüsselt und nie in API oder Fehlertext.
 */
import { readFile } from "node:fs/promises";
import PostalMime from "postal-mime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, retryDelaysMs, type Service } from "../src/server/service.ts";
import { sendMail } from "../src/server/smtp.ts";
import { releasedAccount, testDir } from "./helpers.ts";
import { type SmtpTestServer, startSmtpServer } from "./smtp-server.ts";

const PASSWORD = "Pw-smtp-9f3k";
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [],
  async listInvoices() {
    return [
      { id: "R-2", date: "2026-11-02", total: 1999, title: "November" },
      { id: "R-1", date: "2026-10-02", total: 1999, title: "Oktober" },
    ];
  },
  async download(_ctx, invoice) {
    return { bytes: pdf(invoice.id), filename: `${invoice.id}.pdf` };
  },
});

describe("Ziel E-Mail", () => {
  let service: Service;
  let smtp: SmtpTestServer;
  let dbFile: string;
  let cleanup: () => Promise<void>;
  let close: () => void;
  let now: Date;
  let posted: string[];

  beforeEach(async () => {
    const t = await testDir("email");
    cleanup = t.cleanup;
    smtp = await startSmtpServer();
    now = new Date("2026-12-01T10:00:00Z");
    posted = [];
    dbFile = `${t.dir}/abgeholt.db`;
    const db = openDb(dbFile);
    close = () => db.$client.close();
    service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["beispiel", { recipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      now: () => now,
      fetch: (async (input: RequestInfo | URL) => {
        posted.push(String(input));
        return new Response("{}", { status: 201 });
      }) as typeof fetch,
      // Der echte Versand, nur ohne TLS an den Testserver
      sendMail: (settings, mail) => sendMail(settings, mail, { plain: true }),
    });
  });

  afterEach(async () => {
    await service.idle();
    close();
    await smtp.close();
    await cleanup();
  });

  const saveOwnSmtp = () =>
    service.saveSmtpSettings({
      source: "own",
      host: "127.0.0.1",
      port: smtp.port,
      user: "abgeholt@example.org",
      password: PASSWORD,
    });

  async function fetchInvoices() {
    const account = await releasedAccount(service, { recipeId: "beispiel", name: "Privat" });
    await service.startRun(account.id, { since: "2026-01-01" });
    await service.idle();
    await service.processDueDeliveries();
  }

  it("schickt jede neue Rechnung als Anhang einer Mail, Platzhalter ersetzt", async () => {
    await saveOwnSmtp();
    await service.createWebhook({
      kind: "email",
      name: "Steuerberatung",
      to: "belege@kanzlei.example",
      subject: "Rechnung {{invoice_id}} von {{recipe_name}}",
      text: "{{account}}, {{date}}: {{title}}",
    });
    await fetchInvoices();

    expect(service.listDeliveries({}).map((d) => [d.status, d.responseStatus])).toEqual([
      ["sent", 250],
      ["sent", 250],
    ]);
    expect(smtp.logins).toEqual([
      { user: "abgeholt@example.org", password: PASSWORD },
      { user: "abgeholt@example.org", password: PASSWORD },
    ]);
    const mails = await Promise.all(
      smtp.mails.map(async (m) => ({ envelope: m, parsed: await PostalMime.parse(m.raw) })),
    );
    const r2 = mails.find((m) => m.parsed.subject === "Rechnung R-2 von Beispiel")!;
    expect(r2.envelope).toMatchObject({
      from: "abgeholt@example.org",
      to: ["belege@kanzlei.example"],
    });
    expect(r2.parsed.text?.trim()).toBe("Privat, 2026-11-02: November");
    expect(r2.parsed.attachments).toHaveLength(1);
    const attachment = r2.parsed.attachments[0]!;
    expect(attachment.filename).toBe("beispiel_2026-11-02_R-2.pdf");
    expect(attachment.mimeType).toBe("application/pdf");
    const bytes =
      typeof attachment.content === "string"
        ? attachment.content
        : new TextDecoder().decode(attachment.content);
    expect(bytes).toContain("R-2");
  });

  it("Webhook und E-Mail laufen durch dasselbe Einreihen und dieselbe Tabelle", async () => {
    await saveOwnSmtp();
    const hook = await service.createWebhook({ name: "Hook", url: "https://ziel.example/upload" });
    const mail = await service.createWebhook({
      kind: "email",
      name: "Mail",
      to: "a@b.example",
      subject: "x",
    });
    await fetchInvoices();
    const list = service.listDeliveries({});
    expect(list.filter((d) => d.webhookId === hook.id).map((d) => d.status)).toEqual([
      "sent",
      "sent",
    ]);
    expect(list.filter((d) => d.webhookId === mail.id).map((d) => d.status)).toEqual([
      "sent",
      "sent",
    ]);
    expect(posted).toHaveLength(2);
    expect(smtp.mails).toHaveLength(2);
  });

  it("wiederholt 4xx mit wachsendem Abstand und gibt bei 5xx mit der Antwort auf", async () => {
    await saveOwnSmtp();
    await service.createWebhook({ kind: "email", name: "M", to: "a@b.example", subject: "x" });
    smtp.replies.rcpt = "451 4.3.0 Try again later";
    const account = await releasedAccount(service, { recipeId: "beispiel", name: "Privat" });
    await service.startRun(account.id, { since: "2026-11-01" });
    await service.idle();
    await service.processDueDeliveries();
    let [delivery] = service.listDeliveries({});
    expect(delivery).toMatchObject({
      status: "pending",
      attempts: 1,
      responseStatus: 451,
      lastError: "SMTP 451 4.3.0 Try again later",
    });
    expect(delivery!.nextAttemptAt).toBe(new Date(now.getTime() + retryDelaysMs[0]!).toISOString());

    now = new Date(now.getTime() + retryDelaysMs[0]!);
    smtp.replies.rcpt = "550 5.1.1 No such user";
    await service.processDueDeliveries();
    [delivery] = service.listDeliveries({});
    expect(delivery).toMatchObject({
      status: "failed",
      attempts: 2,
      responseStatus: 550,
      lastError: "SMTP 550 5.1.1 No such user",
    });
    expect(smtp.mails).toHaveLength(0);
  });

  it("ohne Zugang wartet die Zustellung, statt zu scheitern", async () => {
    await service.createWebhook({ kind: "email", name: "M", to: "a@b.example", subject: "x" });
    await fetchInvoices();
    expect(service.listDeliveries({})[0]).toMatchObject({
      status: "pending",
      responseStatus: null,
      lastError: "Versand per E-Mail ist nicht eingerichtet",
    });
  });

  it("Passwort nur verschlüsselt, nie in Antworten oder Fehlertexten", async () => {
    const saved = await saveOwnSmtp();
    expect(saved).toEqual({
      source: "own",
      host: "127.0.0.1",
      port: smtp.port,
      user: "abgeholt@example.org",
      hasPassword: true,
      serverFromMailbox: false,
    });
    await service.createWebhook({ kind: "email", name: "M", to: "a@b.example", subject: "x" });
    smtp.replies.auth = "535 5.7.8 Authentication credentials invalid";
    await fetchInvoices();
    const failed = service.listDeliveries({})[0]!;
    expect(failed).toMatchObject({ status: "failed", responseStatus: 535 });
    expect(failed.lastError).toBe(
      "Benutzername oder Passwort wurden abgelehnt. Prüf den Zugang in den Einstellungen (SMTP 535 5.7.8 Authentication credentials invalid)",
    );
    await expect(service.testSmtp()).rejects.toThrow("535 5.7.8");
    await expect(service.testSmtp()).rejects.not.toThrow(PASSWORD);

    const everything = JSON.stringify([
      await service.getSmtpSettings(),
      await service.listWebhooks(),
      service.listDeliveries({}),
    ]);
    expect(everything).not.toContain(PASSWORD);
    // Auch die Datei der Datenbank enthält das Passwort nicht im Klartext
    expect((await readFile(dbFile)).includes(PASSWORD)).toBe(false);
  });

  it("nimmt Benutzer und Passwort des Postfachs, ohne sie zu kopieren", async () => {
    await expect(
      service.saveSmtpSettings({ source: "mailbox", host: "127.0.0.1", port: smtp.port }),
    ).rejects.toThrow("Postfach");
    await service.saveMailSettings({
      host: "imap.example",
      port: 993,
      user: "ich@example.org",
      password: "alt",
    });
    expect(
      await service.saveSmtpSettings({
        source: "mailbox",
        host: "127.0.0.1",
        port: smtp.port,
        password: "alt",
      }),
    ).toMatchObject({ source: "mailbox", user: "ich@example.org", hasPassword: true });

    expect(await service.testSmtp()).toEqual({ to: "ich@example.org" });
    // Ein neues Passwort nur am Postfach gilt auch für den Versand
    await service.saveMailSettings({
      host: "imap.example",
      port: 993,
      user: "ich@example.org",
      password: "neu",
    });
    await service.testSmtp();
    expect(smtp.logins.map((l) => l.password)).toEqual(["alt", "neu"]);
    expect(smtp.mails.map((m) => [m.from, m.to])).toEqual([
      ["ich@example.org", ["ich@example.org"]],
      ["ich@example.org", ["ich@example.org"]],
    ]);

    service.deleteMailSettings();
    await expect(service.testSmtp()).rejects.toThrow("Postfach");
  });

  it("schickt mit dem abweichenden Absender des Ziels", async () => {
    await saveOwnSmtp();
    await service.createWebhook({
      kind: "email",
      name: "M",
      to: "a@b.example",
      subject: "x",
      from: "rechnungen@example.org",
    });
    await fetchInvoices();
    expect(smtp.mails.map((m) => m.from)).toEqual([
      "rechnungen@example.org",
      "rechnungen@example.org",
    ]);
  });

  it("Standard-Absender des Zugangs gilt für alle E-Mail-Ziele; der des Ziels geht vor (#131)", async () => {
    await service.saveSmtpSettings({
      source: "own",
      host: "127.0.0.1",
      port: smtp.port,
      user: "abgeholt@example.org",
      password: PASSWORD,
      from: "belege@example.org",
    });
    expect((await service.getSmtpSettings())?.from).toBe("belege@example.org");
    await service.createWebhook({
      kind: "email",
      name: "Ohne",
      to: "a@kanzlei.example",
      subject: "A",
    });
    await service.createWebhook({
      kind: "email",
      name: "Mit",
      to: "b@kanzlei.example",
      subject: "B",
      from: "eigen@example.org",
    });
    await fetchInvoices();
    const senders = Object.fromEntries(smtp.mails.map((m) => [m.to[0], m.from]));
    expect(senders).toEqual({
      "a@kanzlei.example": "belege@example.org",
      "b@kanzlei.example": "eigen@example.org",
    });
    // Die Testmail geht vom Standard-Absender an die Adresse des Zugangs
    smtp.mails.length = 0;
    expect(await service.testSmtp()).toEqual({ to: "abgeholt@example.org" });
    expect(smtp.mails.map((m) => m.from)).toEqual(["belege@example.org"]);
  });

  it("der Standard-Absender gilt auch beim Zugang des Postfachs und lässt sich leeren; eine Nicht-Adresse wird abgelehnt (#131)", async () => {
    await service.saveMailSettings({
      host: "imap.example",
      port: 993,
      user: "ich@example.org",
      password: "alt",
    });
    const server = { host: "127.0.0.1", port: smtp.port, password: "alt" };
    const input = { source: "mailbox" as const, ...server };
    await service.saveSmtpSettings({ ...input, from: " belege@example.org " });
    await service.testSmtp();
    expect(smtp.mails.map((m) => m.from)).toEqual(["belege@example.org"]);
    // Die Oberfläche füllt das Feld daraus; ohne ihn würde das nächste Speichern ihn löschen
    expect((await service.getSmtpSettings())?.from).toBe("belege@example.org");
    await expect(service.saveSmtpSettings({ ...input, from: "keine Adresse" })).rejects.toThrow(
      "Absender",
    );
    await service.saveSmtpSettings(input);
    expect((await service.getSmtpSettings())?.from).toBeUndefined();
  });

  it("prüft je Art, welche Felder Pflicht sind und welche nicht passen", async () => {
    const email = (fields: Record<string, unknown>) =>
      service.createWebhook({ kind: "email", name: "M", ...fields } as never);
    await expect(email({ to: "kein-adresse", subject: "x" })).rejects.toThrow("Empfänger");
    await expect(email({ to: "a@b.example", subject: " " })).rejects.toThrow("Betreff");
    await expect(email({ to: "a@b.example", subject: "{{doc_id}}" })).rejects.toThrow("{{doc_id}}");
    await expect(email({ to: "a@b.example", subject: "x", from: "x y" })).rejects.toThrow(
      "Absender",
    );
    await expect(email({ to: "a@b.example", subject: "x", url: "https://a" })).rejects.toThrow(
      "url",
    );
    const target = await email({ to: "a@b.example", subject: "x" });
    await expect(service.updateWebhook(target.id, { fileField: "datei" })).rejects.toThrow(
      "fileField",
    );
    const hook = await service.createWebhook({ name: "H", url: "https://a.example" });
    await expect(service.updateWebhook(hook.id, { subject: "x" })).rejects.toThrow("subject");
    expect(await service.updateWebhook(target.id, { to: "c@d.example", from: "" })).toMatchObject({
      kind: "email",
      to: "c@d.example",
      from: "",
    });
  });

  it("ein ausgeschaltetes Ziel bekommt nichts, bis es wieder an ist", async () => {
    await saveOwnSmtp();
    const target = await service.createWebhook({
      kind: "email",
      name: "M",
      to: "a@b.example",
      subject: "x",
      enabled: false,
    });
    // Neue Rechnungen werden für ein ausgeschaltetes Ziel gar nicht eingereiht
    await fetchInvoices();
    expect(service.listDeliveries({})).toEqual([]);
    // „Vorhandene senden“ reiht ein, gesendet wird aber erst nach dem Einschalten
    expect(service.sendExisting(target.id)).toEqual({ queued: 2 });
    await service.processDueDeliveries();
    expect(service.listDeliveries({}).map((d) => d.status)).toEqual(["pending", "pending"]);
    expect(smtp.mails).toHaveLength(0);
    await service.updateWebhook(target.id, { enabled: true });
    await service.processDueDeliveries();
    expect(service.listDeliveries({}).map((d) => d.status)).toEqual(["sent", "sent"]);
  });

  it("zählt vor „Vorhandene senden“, wie viele Mails es würden", async () => {
    await fetchInvoices();
    const target = await service.createWebhook({
      kind: "email",
      name: "M",
      to: "a@b.example",
      subject: "x",
    });
    expect(service.countExisting(target.id)).toEqual({ count: 2 });
    expect(service.sendExisting(target.id)).toEqual({ queued: 2 });
    expect(service.countExisting(target.id)).toEqual({ count: 0 });
  });
});

describe("Versand ohne Verschlüsselung", () => {
  it("meldet verständlich, wenn der Server kein STARTTLS anbietet, ohne Zugangsdaten", async () => {
    // Der Testserver kündigt kein STARTTLS an; außer an Port 465 verlangt der Versand STARTTLS
    const server = await startSmtpServer();
    try {
      const result = await sendMail(
        { host: "127.0.0.1", port: server.port, user: "abgeholt@example.org", password: PASSWORD },
        { from: "abgeholt@example.org", to: "a@b.example", subject: "x", text: "y" },
      );
      expect(result).toMatchObject({ ok: false, code: 502 });
      const error = result.ok ? "" : result.error;
      expect(error).toContain("keine verschlüsselte Verbindung");
      expect(error).toContain("465");
      expect(error).not.toContain(PASSWORD);
      expect(server.logins).toEqual([]);
    } finally {
      await server.close();
    }
  });
});

describe("App-Passwort verlangt", () => {
  it("stellt der rohen Antwort 534 5.7.9 einen verständlichen Satz voran, ohne Zugangsdaten", async () => {
    // So antwortet Gmail auf das normale Passwort (mehrzeilige Antwort, RFC 5321 Abschnitt 4.2.1)
    const server = await startSmtpServer();
    server.replies.auth =
      "534-5.7.9 Application-specific password required. For more information, go to\r\n534 5.7.9  https://support.google.com/mail/?p=InvalidSecondFactor x1-20020a";
    try {
      const result = await sendMail(
        { host: "127.0.0.1", port: server.port, user: "abgeholt@example.org", password: PASSWORD },
        { from: "abgeholt@example.org", to: "a@b.example", subject: "x", text: "y" },
        { plain: true },
      );
      expect(result).toMatchObject({ ok: false, code: 534 });
      const error = result.ok ? "" : result.error;
      expect(error).toMatch(
        /^Der Anbieter verlangt ein App-Passwort statt deines normalen Passworts\./,
      );
      expect(error).toContain("5.7.9 Application-specific password required");
      expect(error).not.toContain(PASSWORD);
    } finally {
      await server.close();
    }
  });
});

describe("Anmeldung abgelehnt", () => {
  it("stellt 535 einen verständlichen Satz voran, auch ohne erweiterten Code, ohne Zugangsdaten", async () => {
    // So antwortet ein Hetzner-Server (Exim) auf ein falsches Passwort; RFC 4954 Abschnitt 6 nennt 535 5.7.8
    const server = await startSmtpServer();
    server.replies.auth = "535 Incorrect authentication data";
    try {
      const result = await sendMail(
        { host: "127.0.0.1", port: server.port, user: "abgeholt@example.org", password: PASSWORD },
        { from: "abgeholt@example.org", to: "a@b.example", subject: "x", text: "y" },
        { plain: true },
      );
      expect(result).toMatchObject({ ok: false, code: 535 });
      const error = result.ok ? "" : result.error;
      expect(error).toMatch(/^Benutzername oder Passwort wurden abgelehnt\./);
      expect(error).toContain("SMTP 535 Incorrect authentication data");
      expect(error).not.toContain(PASSWORD);
      expect(error).not.toContain("abgeholt@example.org");
    } finally {
      await server.close();
    }
  });
});

describe("Zugang wie das Postfach: Server aus der Vorlage des Postfachs", () => {
  it("nimmt den SMTP-Server der Vorlage, auch wenn noch ein anderer gespeichert ist", async () => {
    const t = await testDir("email-vorlage");
    const db = openDb(`${t.dir}/abgeholt.db`);
    const sent: { host: string; port: number; user: string; password: string }[] = [];
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map(),
      cipher: await loadCipher(t.dir),
      sendMail: async (settings) => {
        sent.push(settings);
        return { ok: true };
      },
    });
    try {
      // Vom vorigen Versuch steht noch ein eigener Zugang mit einem anderen Server
      await service.saveSmtpSettings({
        source: "own",
        host: "mail.anderer-server.example",
        port: 587,
        user: "alt@anderer-server.example",
        password: "alt-geheim-1",
      });
      await service.saveMailSettings({
        host: "imap.gmail.com",
        port: 993,
        user: "ich@gmail.example",
        password: PASSWORD,
      });
      const switched = await service.saveSmtpSettings({
        source: "mailbox",
        host: "mail.anderer-server.example",
        port: 587,
      });
      expect(switched).toEqual({
        source: "mailbox",
        host: "smtp.gmail.com",
        port: 465,
        user: "ich@gmail.example",
        hasPassword: true,
        serverFromMailbox: true,
      });
      await service.testSmtp();
      expect(sent).toEqual([
        { host: "smtp.gmail.com", port: 465, user: "ich@gmail.example", password: PASSWORD },
      ]);
      expect(JSON.stringify(await service.getSmtpSettings())).not.toContain(PASSWORD);

      // Postfach ohne Vorlage: Server zum Senden ist Pflicht und gilt dann so
      await service.saveMailSettings({
        host: "imap.eigener-server.example",
        port: 993,
        user: "ich@eigener-server.example",
        // Ein anderer Server verlangt das Passwort neu
        password: PASSWORD,
      });
      // Der gespeicherte Server galt für das Postfach bei Gmail, nicht für dieses (#93)
      expect(await service.getSmtpSettings()).toMatchObject({
        host: "",
        serverFromMailbox: false,
      });
      await expect(service.saveSmtpSettings({ source: "mailbox" })).rejects.toThrow(
        "Server zum Senden fehlt",
      );
      await service.saveSmtpSettings({
        source: "mailbox",
        host: "smtp.eigener-server.example",
        port: 587,
        password: PASSWORD,
      });
      await service.testSmtp();
      expect(sent.at(-1)).toEqual({
        host: "smtp.eigener-server.example",
        port: 587,
        user: "ich@eigener-server.example",
        password: PASSWORD,
      });
      // Gespeicherter Server ohne Port nach Wechsel auf Postfach ohne Vorlage: Fehler statt Port 0
      await service.saveMailSettings({
        host: "imap.gmail.com",
        port: 993,
        user: "ich@gmail.example",
        password: PASSWORD,
      });
      await service.saveSmtpSettings({
        source: "mailbox",
        host: "smtp.eigener-server.example",
      });
      await service.saveMailSettings({
        host: "imap.eigener-server.example",
        port: 993,
        user: "ich@eigener-server.example",
        password: PASSWORD,
      });
      await expect(service.testSmtp()).rejects.toThrow("Server zum Senden fehlt");

      // Eigener Zugang lehnt reine Leerzeichen in Server und Benutzer ab
      await expect(
        service.saveSmtpSettings({
          source: "own",
          host: "   ",
          port: 587,
          user: "ich@eigener-server.example",
          password: PASSWORD,
        }),
      ).rejects.toThrow("Server fehlt");
      await expect(
        service.saveSmtpSettings({
          source: "own",
          host: "smtp.eigener-server.example",
          port: 587,
          user: "   ",
          password: PASSWORD,
        }),
      ).rejects.toThrow("Benutzer fehlt");
    } finally {
      db.$client.close();
      await t.cleanup();
    }
  });
});
