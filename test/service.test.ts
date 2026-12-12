/**
 * Ablauf ohne Browser: API-Rezept im Speicher → Abruf → Datei im Datenordner → Datei-Webhook mit
 * der Einstellung für Haben aus docs/plan.md. Die gesendete Anfrage wird gegen das Upload-Schema
 * von Haben geprüft (apps/web/src/server/modules/api/belege-schemas.ts in Speicherstadt/haben).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { openDb } from "../src/server/db/index.ts";
import { mailboxAuthRefused } from "../src/server/mail.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, retryDelaysMs, type Service, ServiceError } from "../src/server/service.ts";
import { releasedAccount, testDir, until } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

const portal = [
  { id: "R-3", date: "2026-11-02", total: 1999, title: "November" },
  { id: "R-2", date: "2026-10-02", total: 1999, title: "Oktober" },
  { id: "R-1", date: "2025-01-02", total: 2499, title: "Alt" },
];
let downloads: string[] = [];

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.2.0",
  secrets: [{ name: "token", label: "API-Token" }],
  async listInvoices({ secrets, step }) {
    return step("Rechnungen abfragen", () => {
      if (secrets.token !== "t") throw new Error("HTTP 401");
      return portal;
    });
  },
  async download({ step }, invoice) {
    return step("PDF herunterladen", () => {
      downloads.push(invoice.id);
      return { bytes: pdf(invoice.id), filename: `${invoice.id}.pdf` };
    });
  },
});

/** Prüft eine Anfrage wie Haben: Token, multipart, nur bekannte Felder, Referenz-Regeln. */
async function habenAccepts(request: Request): Promise<string[]> {
  const problems: string[] = [];
  if (request.headers.get("authorization") !== "Bearer hb_test") problems.push("Token");
  if (!/^multipart\/form-data\b/i.test(request.headers.get("content-type") ?? ""))
    problems.push("multipart");
  const form = await request.formData();
  const allowed = new Set(["datei", "file", "dateiname", "note", "externalSource", "externalId"]);
  for (const key of form.keys()) if (!allowed.has(key)) problems.push(`unbekanntes Feld ${key}`);
  if (!(form.get("datei") instanceof File)) problems.push("datei fehlt");
  const source = String(form.get("externalSource") ?? "");
  const id = String(form.get("externalId") ?? "");
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(source) || source.length > 40) problems.push("externalSource");
  if (!id || id.length > 100) problems.push("externalId");
  if (String(form.get("dateiname") ?? "").length > 200) problems.push("dateiname");
  return problems;
}

describe("Abruf und Weitergabe", () => {
  let service: Service;
  let cleanup: () => Promise<void>;
  let close: () => void;
  let now: Date;
  let sent: { url: string; form: FormData; problems: string[] }[];
  let answer: () => number;

  beforeEach(async () => {
    const t = await testDir("service");
    cleanup = t.cleanup;
    downloads = [];
    sent = [];
    answer = () => 201;
    now = new Date("2026-12-01T10:00:00Z");
    const db = openDb(`${t.dir}/abgeholt.db`);
    close = () => db.$client.close();
    service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["beispiel", { recipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      now: () => now,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const problems = await habenAccepts(request.clone());
        sent.push({ url: request.url, form: await request.formData(), problems });
        return new Response("{}", { status: answer() });
      }) as typeof fetch,
    });
  });

  afterEach(async () => {
    await service.idle();
    close();
    await cleanup();
  });

  async function runAndWait(accountId: string, since?: string) {
    const run = await service.startRun(accountId, since ? { since } : {});
    await service.idle();
    return service.getRun(run.id);
  }

  it("holt neue Rechnungen ab dem Stichtag und lädt keine doppelt", async () => {
    const account = await service.createAccount({
      recipeId: "beispiel",
      name: "Privat",
      secrets: { token: "t" },
    });
    expect(account.secretNames).toEqual(["token"]);
    expect(JSON.stringify(account)).not.toContain('"t"');

    const first = await runAndWait(account.id);
    expect(first).toMatchObject({
      status: "ok",
      since: "2025-12-01",
      found: 3,
      downloaded: 2,
      skipped: 1,
    });
    expect(downloads).toEqual(["R-3", "R-2"]);

    const second = await runAndWait(account.id, "2025-01-01");
    expect(second).toMatchObject({ status: "ok", downloaded: 1, skipped: 2 });
    expect(downloads).toEqual(["R-3", "R-2", "R-1"]);

    const list = service.listInvoices({});
    expect(list.total).toBe(3);
    expect(list.data[0]).toMatchObject({
      invoiceId: "R-3",
      kind: "pdf",
      total: 1999,
      currency: "EUR",
    });
    const file = await service.getInvoiceFile(list.data[0]!.id);
    expect(new TextDecoder().decode(file.bytes)).toContain("R-3");
    expect(file.filename).toBe("beispiel_2026-11-02_R-3.pdf");
  });

  it("nach erfolgreichem Abruf beginnt der nächste 31 Tage davor", async () => {
    const account = await service.createAccount({
      recipeId: "beispiel",
      name: "Privat",
      secrets: { token: "t" },
    });
    await runAndWait(account.id);
    now = new Date("2027-01-15T10:00:00Z");
    expect((await runAndWait(account.id)).since).toBe("2026-10-31");
  });

  it("meldet Rezept, Version und Schritt, wenn ein Schritt bricht", async () => {
    const account = await service.createAccount({
      recipeId: "beispiel",
      name: "Falsch",
      secrets: { token: "x" },
    });
    const run = await runAndWait(account.id);
    expect(run).toMatchObject({ status: "failed", recipeId: "beispiel", recipeVersion: "1.2.0" });
    expect(run.errors).toEqual([{ step: "Rechnungen abfragen", message: "HTTP 401" }]);
  });

  it("fehlendes Geheimnis bricht vor dem Rezept ab", async () => {
    const account = await service.createAccount({ recipeId: "beispiel", name: "Leer" });
    const run = await runAndWait(account.id);
    expect(run.errors).toEqual([{ step: "Check account", message: "Secret missing: API-Token" }]);
  });

  it("gibt jede neue Rechnung so an Haben weiter, wie Haben sie annimmt", async () => {
    const hook = await service.createWebhook({
      name: "Haben",
      url: "https://haben.example/api/v1/belege",
      headers: { Authorization: "Bearer hb_test" },
      fileField: "datei",
      params: {
        externalSource: "abgeholt",
        externalId: "{{recipe}}:{{invoice_id}}",
        dateiname: "{{recipe}} {{date}} {{invoice_id}}",
      },
    });
    expect(hook).toMatchObject({ kind: "webhook", headerNames: ["Authorization"] });
    expect(JSON.stringify(hook)).not.toContain("hb_test");

    const account = await releasedAccount(service, {
      recipeId: "beispiel",
      name: "Privat",
      secrets: { token: "t" },
    });
    await runAndWait(account.id);

    expect(sent.map((s) => s.problems)).toEqual([[], []]);
    expect(sent.map((s) => s.form.get("externalId")).sort()).toEqual([
      "beispiel:R-2",
      "beispiel:R-3",
    ]);
    const r3 = sent.find((s) => s.form.get("externalId") === "beispiel:R-3")!;
    expect(r3.form.get("dateiname")).toBe("beispiel 2026-11-02 R-3");
    expect(r3.form.get("externalSource")).toBe("abgeholt");
    expect((r3.form.get("datei") as File).type).toBe("application/pdf");
    expect(service.listDeliveries({}).map((d) => d.status)).toEqual(["sent", "sent"]);
    // Die Oberfläche zeigt den Namen des Kontos, nicht die Rezept-ID
    expect(service.listDeliveries({}).map((d) => d.accountName)).toEqual(["Privat", "Privat"]);
  });

  it("wiederholt bei 5xx mit wachsendem Abstand und gibt bei 4xx auf", async () => {
    await service.createWebhook({
      name: "Haben",
      url: "https://haben.example/api/v1/belege",
      headers: { Authorization: "Bearer hb_test" },
      fileField: "datei",
      params: { externalSource: "abgeholt", externalId: "{{recipe}}:{{invoice_id}}" },
    });
    answer = () => 503;
    const account = await releasedAccount(service, {
      recipeId: "beispiel",
      name: "Privat",
      secrets: { token: "t" },
    });
    await runAndWait(account.id, "2026-11-01");
    let [delivery] = service.listDeliveries({});
    expect(delivery).toMatchObject({ status: "pending", attempts: 1, responseStatus: 503 });
    expect(delivery!.nextAttemptAt).toBe(new Date(now.getTime() + retryDelaysMs[0]!).toISOString());

    // Noch nicht fällig: kein Versuch
    await service.processDueDeliveries();
    expect(sent).toHaveLength(1);

    now = new Date(now.getTime() + retryDelaysMs[0]!);
    answer = () => 201;
    await service.processDueDeliveries();
    [delivery] = service.listDeliveries({});
    expect(delivery).toMatchObject({
      status: "sent",
      attempts: 2,
      responseStatus: 201,
      lastError: null,
    });

    // 401 (Token abgelaufen): endgültig, bis jemand es von Hand erneut versucht
    const run = await service.startRun(account.id, { since: "2025-01-01" });
    answer = () => 401;
    await service.idle();
    await until(
      () => service.listDeliveries({ status: "failed" }),
      (d) => d.length === 2,
    );
    expect(service.getRun(run.id).status).toBe("ok");
    const failed = service.listDeliveries({ status: "failed" })[0]!;
    answer = () => 200;
    expect(await service.retryDelivery(failed.id)).toMatchObject({
      status: "sent",
      responseStatus: 200,
    });
  });

  it("fragt den Nutzer nach einem Code und wartet auf die Antwort", async () => {
    const t = await testDir("ask");
    const db = openDb(`${t.dir}/abgeholt.db`);
    const askRecipe = defineApiRecipe({
      id: "frage",
      name: "Frage",
      version: "1.0.0",
      async listInvoices({ ask, step }) {
        const code = await step("Code eingeben", () => ask.code("SMS-Code"));
        return code === "4711" ? [{ id: "R-9", date: "2026-11-30" }] : [];
      },
      async download() {
        return { bytes: pdf("R-9") };
      },
    });
    const svc = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["frage", { recipe: askRecipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
    });
    const account = await svc.createAccount({ recipeId: "frage", name: "A" });
    const run = await svc.startRun(account.id);
    const waiting = await until(
      () => svc.getRun(run.id),
      (r) => r.status === "waiting",
    );
    expect(waiting.prompt).toMatchObject({ kind: "code", label: "SMS-Code" });
    expect(() => svc.answerPrompt(run.id, { promptId: "falsch", code: "1" })).toThrow(
      "nicht mehr offen",
    );
    svc.answerPrompt(run.id, { promptId: waiting.prompt!.id, code: " 4711 " });
    await svc.idle();
    expect(svc.getRun(run.id)).toMatchObject({ status: "ok", downloaded: 1, prompt: null });
    db.$client.close();
    await t.cleanup();
  });

  it("ohne Antwort scheitert der Schritt nach der Wartezeit", async () => {
    const t = await testDir("ask-timeout");
    const db = openDb(`${t.dir}/abgeholt.db`);
    const askRecipe = defineApiRecipe({
      id: "frage",
      name: "Frage",
      version: "1.0.0",
      async listInvoices({ ask, step }) {
        await step("Code eingeben", () => ask.code("SMS-Code"));
        return [];
      },
      async download() {
        return { bytes: pdf("x") };
      },
    });
    const svc = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["frage", { recipe: askRecipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      askTimeoutMs: 50,
    });
    const account = await svc.createAccount({ recipeId: "frage", name: "A" });
    const run = await svc.startRun(account.id);
    await svc.idle();
    expect(svc.getRun(run.id).errors).toEqual([
      {
        step: "Code eingeben",
        message: "Input needed: no answer to “SMS-Code” within 10 minutes",
      },
    ]);
    db.$client.close();
    await t.cleanup();
  });

  it("liest einen Einmalcode aus dem Postfach, ohne Postfach fragt es im Dialog", async () => {
    const t = await testDir("mail");
    const db = openDb(`${t.dir}/abgeholt.db`);
    const mailRecipe = defineApiRecipe({
      id: "mailcode",
      name: "Mailcode",
      version: "1.0.0",
      async listInvoices({ mail, step }) {
        const code = await step("Code aus der Mail", () =>
          mail.code({ from: "portal.example", label: "Code aus der E-Mail" }),
        );
        return [{ id: `R-${code}`, date: "2026-11-30" }];
      },
      async download() {
        return { bytes: pdf("x") };
      },
    });
    const usersRead: string[] = [];
    const svc = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["mailcode", { recipe: mailRecipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      now: () => now,
      mailSource: (settings) => async () => {
        usersRead.push(settings.user);
        return [
          {
            from: "Werbung <news@shop.example>",
            subject: "Sale",
            date: now,
            text: "Nur 999999 Stück",
          },
          {
            from: "Portal <noreply@portal.example>",
            subject: "Ihr Code",
            date: now,
            text: "Code: 731942",
          },
        ];
      },
    });
    const account = await svc.createAccount({ recipeId: "mailcode", name: "A" });

    // Ohne Postfach: Dialog
    const first = await svc.startRun(account.id);
    const waiting = await until(
      () => svc.getRun(first.id),
      (r) => r.status === "waiting",
    );
    expect(waiting.prompt?.label).toBe("Code aus der E-Mail");
    svc.answerPrompt(first.id, { promptId: waiting.prompt!.id, code: "1111" });
    await svc.idle();
    expect(svc.listInvoices({}).data.map((i) => i.invoiceId)).toEqual(["R-1111"]);

    // Mit Postfach: liest den Code selbst, Passwort bleibt verborgen
    const saved = await svc.saveMailSettings({
      host: "imap.example",
      port: 993,
      user: "ich@example",
      password: "geheim",
    });
    expect(saved).toEqual({
      host: "imap.example",
      port: 993,
      user: "ich@example",
      folder: "INBOX",
      hasPassword: true,
    });
    const second = await svc.startRun(account.id, { since: "2026-01-01" });
    await svc.idle();
    expect(svc.getRun(second.id).status).toBe("ok");
    expect(usersRead).toEqual(["ich@example"]);
    expect(
      svc
        .listInvoices({})
        .data.map((i) => i.invoiceId)
        .sort(),
    ).toEqual(["R-1111", "R-731942"]);
    expect(svc.getRun(second.id).log).toContain("✉ Code read from the mailbox");

    // Leeres Passwort behält das gespeicherte
    expect(
      await svc.saveMailSettings({ host: "imap.example", port: 143, user: "ich@example" }),
    ).toMatchObject({
      port: 143,
      hasPassword: true,
    });
    db.$client.close();
    await t.cleanup();
  });

  it("ruft alle Konten nacheinander ab und zählt, was Handeln braucht", async () => {
    await service.createAccount({ recipeId: "beispiel", name: "Gut", secrets: { token: "t" } });
    await service.createAccount({ recipeId: "beispiel", name: "Falsch", secrets: { token: "x" } });
    expect(service.startAllRuns()).toEqual({ queued: 2 });
    expect(() => service.startAllRuns()).toThrow("läuft schon");
    expect(service.overview().fetchingAll).toBe(true);
    await service.idle();
    const runs = service.listRuns();
    expect(runs.map((r) => r.status).sort()).toEqual(["failed", "ok"]);
    // nacheinander: der zweite Abruf begann erst, als der erste fertig war
    const [later, earlier] = runs;
    expect(later!.startedAt >= earlier!.finishedAt!).toBe(true);
    expect(service.overview()).toEqual({
      accountsNeedingAttention: 1,
      failedDeliveries: 0,
      fetchingAll: false,
    });
  });

  it("nimmt Zugangsdaten nur für Rezepte mit Login an", async () => {
    const account = await service.createAccount({
      recipeId: "beispiel",
      name: "Privat",
      secrets: { token: "t", "login.username": "u", "login.password": "p" },
    });
    expect(account.secretNames).toEqual(["token"]);
  });

  it("Postfach-Test: abgelehnte Anmeldung mit eigenem Code, ohne Postfach mit Code", async () => {
    await expect(service.testMail()).rejects.toMatchObject({
      messageCode: "mailbox_missing",
      message: "Kein Postfach hinterlegt",
    });
    const t = await testDir("mail-test");
    const db = openDb(`${t.dir}/a.db`);
    const svc = createService({
      db,
      dataDir: t.dir,
      recipes: new Map(),
      cipher: await loadCipher(t.dir),
      testMailbox: () => Promise.reject(mailboxAuthRefused()),
    });
    await svc.saveMailSettings({ host: "imap.example", port: 993, user: "u", password: "p" });
    const refused = await svc.testMail().catch((error) => error);
    expect(refused).toBeInstanceOf(ServiceError);
    expect(refused).toMatchObject({
      status: 400,
      messageCode: "mailbox_auth_refused",
      message: "Anmeldung am Postfach abgelehnt",
      params: {},
      detail: undefined,
    });
    db.$client.close();
    await t.cleanup();
  });

  it("weist unbekannte Platzhalter und ungültige URLs zurück", async () => {
    await expect(
      service.createWebhook({ name: "x", url: "https://a/{{doc_id}}", params: {} }),
    ).rejects.toThrow("{{doc_id}}");
    await expect(service.createWebhook({ name: "x", url: "ftp://a" })).rejects.toThrow("http");
  });

  it("schickt vorhandene Rechnungen an ein neues Ziel", async () => {
    const account = await service.createAccount({
      recipeId: "beispiel",
      name: "Privat",
      secrets: { token: "t" },
    });
    await runAndWait(account.id);
    const hook = await service.createWebhook({
      name: "Haben",
      url: "https://haben.example/api/v1/belege",
      headers: { Authorization: "Bearer hb_test" },
      fileField: "datei",
      params: { externalSource: "abgeholt", externalId: "{{recipe}}:{{invoice_id}}" },
    });
    expect(service.sendExisting(hook.id)).toEqual({ queued: 2 });
    await service.idle();
    await until(
      () => service.listDeliveries({ status: "sent" }),
      (d) => d.length === 2,
    );
    expect(service.sendExisting(hook.id)).toEqual({ queued: 0 });
  });

  it("leere Werte beim Ändern behalten gespeicherte Geheimnisse und Header", async () => {
    const account = await service.createAccount({
      recipeId: "beispiel",
      name: "Privat",
      secrets: { token: "t" },
    });
    await service.updateAccount(account.id, { name: "Neu", secrets: { token: "" } });
    expect((await runAndWait(account.id)).status).toBe("ok");

    const hook = await service.createWebhook({
      name: "Haben",
      url: "https://haben.example/api/v1/belege",
      headers: { Authorization: "Bearer hb_test" },
      fileField: "datei",
      params: { externalSource: "abgeholt", externalId: "{{recipe}}:{{invoice_id}}" },
    });
    await service.updateWebhook(hook.id, { headers: { Authorization: "" } });
    service.sendExisting(hook.id);
    await service.idle();
    await until(
      () => service.listDeliveries({ status: "sent" }),
      (d) => d.length === 2,
    );
  });
});
