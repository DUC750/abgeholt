/**
 * Gespeicherte Fehler mit Code (Issue #80, Schritte b und c): Zustellungen speichern neben `lastError` Code, Werte und
 * rohe Antwort des Ziels; die Testmail meldet 534, 535 und STARTTLS mit eigenem Code; das Login-Fenster trägt seinen
 * Code am Konto. Der deutsche Text bleibt dabei, wie er war.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe, defineBrowserRecipe } from "../src/recipe/contract.ts";
import type { interactiveLogin } from "../src/recipe/login-window.ts";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { sendMail } from "../src/server/smtp.ts";
import { releasedAccount, testDir } from "./helpers.ts";
import { type SmtpTestServer, startSmtpServer } from "./smtp-server.ts";

const PASSWORD = "Pw-smtp-7c2q";
const USER = "abgeholt-test@example.invalid";
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [],
  async listInvoices() {
    return [{ id: "R-1", date: "2026-11-02", total: 1999, title: "November" }];
  },
  async download(_ctx, invoice) {
    return { bytes: pdf(invoice.id), filename: `${invoice.id}.pdf` };
  },
});

const portal = defineBrowserRecipe({
  id: "portal",
  name: "Portal",
  version: "1.0.0",
  loginUrl: "https://portal.example/login",
  async isLoggedIn() {
    return false;
  },
  async listInvoices() {
    return [];
  },
  async download() {
    throw new Error("nicht gebraucht");
  },
});

describe("Zustellungen speichern Code, Werte und rohe Antwort", () => {
  let service: Service;
  let smtp: SmtpTestServer;
  let cleanup: () => Promise<void>;
  let close: () => void;
  let answer: () => Promise<Response>;

  beforeEach(async () => {
    const t = await testDir("stored-error-codes");
    cleanup = t.cleanup;
    smtp = await startSmtpServer();
    answer = async () => new Response("{}", { status: 201 });
    const db = openDb(`${t.dir}/abgeholt.db`);
    close = () => db.$client.close();
    service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["beispiel", { recipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      fetch: (() => answer()) as unknown as typeof fetch,
      sendMail: (settings, mail) => sendMail(settings, mail, { plain: true }),
    });
  });

  afterEach(async () => {
    await service.idle();
    close();
    await smtp.close();
    await cleanup();
  });

  async function fetchInvoices() {
    const account = await releasedAccount(service, { recipeId: "beispiel", name: "Privat" });
    await service.startRun(account.id, { since: "2026-01-01" });
    await service.idle();
    await service.processDueDeliveries();
  }

  const saveOwnSmtp = () =>
    service.saveSmtpSettings({
      source: "own",
      host: "127.0.0.1",
      port: smtp.port,
      user: USER,
      password: PASSWORD,
    });

  it("E-Mail mit falschem Passwort: Code und Antwort an der Zustellung und an der Rechnung", async () => {
    await saveOwnSmtp();
    await service.createWebhook({ kind: "email", name: "M", to: "a@b.example", subject: "x" });
    smtp.replies.auth = "535 5.7.8 Authentication credentials invalid";
    await fetchInvoices();
    const [delivery] = service.listDeliveries({});
    expect(delivery).toMatchObject({
      status: "failed",
      lastError:
        "Benutzername oder Passwort wurden abgelehnt. Prüf den Zugang in den Einstellungen (SMTP 535 5.7.8 Authentication credentials invalid)",
      lastErrorCode: "smtp_auth_refused",
      lastErrorParams: {},
      lastErrorDetail: "535 5.7.8 Authentication credentials invalid",
    });
    const invoice = service.getInvoice(delivery!.invoiceId);
    expect(invoice.deliveries[0]).toMatchObject({
      lastErrorCode: "smtp_auth_refused",
      lastErrorParams: {},
      lastErrorDetail: "535 5.7.8 Authentication credentials invalid",
    });
    expect(JSON.stringify(service.listDeliveries({}))).not.toContain(PASSWORD);
  });

  it("ohne SMTP-Zugang: der Code aus Schritt a", async () => {
    await service.createWebhook({ kind: "email", name: "M", to: "a@b.example", subject: "x" });
    await fetchInvoices();
    expect(service.listDeliveries({})[0]).toMatchObject({
      status: "pending",
      lastError: "Versand per E-Mail ist nicht eingerichtet",
      lastErrorCode: "smtp_not_configured",
      lastErrorParams: {},
      lastErrorDetail: null,
    });
  });

  it("Webhook nicht erreichbar: Code, die Meldung des Netzes roh dahinter", async () => {
    await service.createWebhook({ name: "Hook", url: "https://ziel.example/upload" });
    answer = async () => {
      throw new TypeError("fetch failed");
    };
    await fetchInvoices();
    expect(service.listDeliveries({})[0]).toMatchObject({
      status: "pending",
      lastError: "fetch failed",
      lastErrorCode: "delivery_webhook_unreachable",
      lastErrorParams: {},
      lastErrorDetail: "fetch failed",
    });
  });

  it("Webhook antwortet mit Fehler: Status als Wert, die Antwort roh dahinter", async () => {
    await service.createWebhook({ name: "Hook", url: "https://ziel.example/upload" });
    answer = async () => new Response("Kein Endpunkt", { status: 404 });
    await fetchInvoices();
    expect(service.listDeliveries({})[0]).toMatchObject({
      status: "failed",
      lastError: "HTTP 404: Kein Endpunkt",
      lastErrorCode: "delivery_webhook_status",
      lastErrorParams: { status: 404 },
      lastErrorDetail: "Kein Endpunkt",
    });
  });

  it("Webhook antwortet mit Fehler ohne Text: keine rohe Antwort", async () => {
    await service.createWebhook({ name: "Hook", url: "https://ziel.example/upload" });
    answer = async () => new Response("", { status: 503 });
    await fetchInvoices();
    expect(service.listDeliveries({})[0]).toMatchObject({
      lastError: "HTTP 503",
      lastErrorCode: "delivery_webhook_status",
      lastErrorParams: { status: 503 },
      lastErrorDetail: null,
    });
  });

  it("nach dem Erfolg sind Code, Werte und Antwort wieder leer", async () => {
    await service.createWebhook({ name: "Hook", url: "https://ziel.example/upload" });
    answer = async () => new Response("", { status: 503 });
    await fetchInvoices();
    answer = async () => new Response("{}", { status: 201 });
    const [delivery] = service.listDeliveries({});
    await service.retryDelivery(delivery!.id);
    expect(service.listDeliveries({})[0]).toMatchObject({
      status: "sent",
      lastError: null,
      lastErrorCode: null,
      lastErrorParams: null,
      lastErrorDetail: null,
    });
  });

  it("Testmail: 535 mit eigenem Code, der deutsche Satz bleibt die message", async () => {
    await saveOwnSmtp();
    smtp.replies.auth = "535 Incorrect authentication data";
    const error = await service.testSmtp().catch((e: unknown) => e);
    expect(error).toMatchObject({
      status: 400,
      messageCode: "smtp_auth_refused",
      message:
        "Benutzername oder Passwort wurden abgelehnt. Prüf den Zugang in den Einstellungen (SMTP 535 Incorrect authentication data)",
      params: {},
      detail: "535 Incorrect authentication data",
    });
  });

  it("Testmail: 534 mit eigenem Code", async () => {
    await saveOwnSmtp();
    smtp.replies.auth = "534 5.7.9 Application-specific password required";
    await expect(service.testSmtp()).rejects.toMatchObject({
      messageCode: "smtp_app_password_required",
      detail: "534 5.7.9 Application-specific password required",
    });
  });

  it("Testmail: andere Fehler behalten den Code aus Schritt a", async () => {
    await saveOwnSmtp();
    smtp.replies.rcpt = "550 5.1.1 No such user";
    await expect(service.testSmtp()).rejects.toMatchObject({
      messageCode: "smtp_test_failed",
      message: "SMTP 550 5.1.1 No such user",
      detail: "SMTP 550 5.1.1 No such user",
    });
  });
});

describe("Login-Fenster: Code am Konto", () => {
  let service: Service;
  let cleanup: () => Promise<void>;
  let close: () => void;
  let login: typeof interactiveLogin;

  beforeEach(async () => {
    const t = await testDir("stored-error-codes-login");
    cleanup = t.cleanup;
    const db = openDb(`${t.dir}/abgeholt.db`);
    close = () => db.$client.close();
    service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["portal", { recipe: portal, readme: null }]]),
      cipher: await loadCipher(t.dir),
      interactiveLogin: (options) => login(options),
    });
  });

  afterEach(async () => {
    await service.idle();
    close();
    await cleanup();
  });

  async function loginState() {
    const account = await releasedAccount(service, { recipeId: "portal", name: "Portal" });
    await service.startLogin(account.id);
    for (let i = 0; i < 50 && (await service.getAccount(account.id)).login?.status === "open"; i++)
      await new Promise((r) => setTimeout(r, 10));
    return (await service.getAccount(account.id)).login;
  }

  it("Fenster vor der Anmeldung geschlossen: Code am Konto, der deutsche Text bleibt", async () => {
    login = async () => ({
      status: "cancelled",
      messageCode: "login_window_closed",
      message: "Fenster geschlossen, bevor die Anmeldung fertig war",
    });
    expect(await loginState()).toEqual({
      status: "cancelled",
      message: "Fenster geschlossen, bevor die Anmeldung fertig war",
      messageCode: "login_window_closed",
      params: {},
      detail: null,
    });
  });

  it("keine Anmeldung in 10 Minuten", async () => {
    login = async () => ({
      status: "timeout",
      messageCode: "login_timeout",
      message: "Keine Anmeldung in 10 Minuten",
    });
    expect(await loginState()).toMatchObject({ status: "timeout", messageCode: "login_timeout" });
  });

  it("ein anderer Fehler: allgemeiner Code, die Meldung roh dahinter", async () => {
    login = async () => ({
      status: "failed",
      messageCode: "login_failed",
      message: "browserType.launch: Executable doesn't exist",
      detail: "browserType.launch: Executable doesn't exist",
    });
    expect(await loginState()).toEqual({
      status: "failed",
      message: "browserType.launch: Executable doesn't exist",
      messageCode: "login_failed",
      params: {},
      detail: "browserType.launch: Executable doesn't exist",
    });
  });

  it("wirft das Login-Fenster, gilt das als allgemeiner Fehler mit der Meldung dahinter", async () => {
    login = async () => {
      throw new Error("Kein Bildschirm");
    };
    expect(await loginState()).toEqual({
      status: "failed",
      message: "Kein Bildschirm",
      messageCode: "login_failed",
      params: {},
      detail: "Kein Bildschirm",
    });
  });

  it("nach erfolgreicher Anmeldung kein Code", async () => {
    login = async () => ({ status: "ok", session: { cookies: [], origins: [] } });
    expect(await loginState()).toEqual({
      status: "ok",
      message: null,
      messageCode: null,
      params: {},
      detail: null,
    });
  });
});

describe("OpenAPI nennt die neuen Felder", () => {
  it("an der Zustellung und am Stand des Login-Fensters", async () => {
    const t = await testDir("stored-error-codes-api");
    const app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
    try {
      const response = await app.app.request("http://localhost/api/v1/openapi.json", {
        headers: { host: "localhost" },
      });
      const spec = (await response.json()) as {
        components: { schemas: Record<string, { properties: Record<string, unknown> }> };
      };
      const { Delivery, Invoice, Account } = spec.components.schemas;
      for (const field of ["lastErrorCode", "lastErrorParams", "lastErrorDetail"])
        expect(Object.keys(Delivery!.properties)).toContain(field);
      const invoiceDelivery = (
        Invoice!.properties.deliveries as { items: { properties: Record<string, unknown> } }
      ).items.properties;
      expect(Object.keys(invoiceDelivery)).toContain("lastErrorCode");
      const login = Account!.properties.login as {
        anyOf?: { properties?: Record<string, unknown> }[];
        properties?: Record<string, unknown>;
      };
      const loginFields = Object.keys(
        login.properties ?? login.anyOf?.find((s) => s.properties)?.properties ?? {},
      );
      expect(loginFields).toEqual(
        expect.arrayContaining(["status", "message", "messageCode", "params", "detail"]),
      );
    } finally {
      await app.close();
      await t.cleanup();
    }
  });
});
