/**
 * REST unter /api/v1: jeder Bereich einmal durch, mit Fehlerform und Host-Schutz. Die Abläufe dahinter prüft
 * service.test.ts; hier geht es um Routen, Schemas und Statuscodes.
 */
import { HTTPException } from "hono/http-exception";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/server/api.ts";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  const t = await testDir("api");
  cleanup = t.cleanup;
  app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

async function call(method: string, path: string, body?: unknown, host = "localhost") {
  const response = await app.app.request(`http://localhost/api/v1${path}`, {
    method,
    headers: { host, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
}

describe("REST", () => {
  it("Rezepte und OpenAPI", async () => {
    expect((await call("GET", "/recipes")).json.data.map((r: { id: string }) => r.id)).toContain(
      "cloudflare",
    );
    const recipes: { id: string; country: string | null }[] = (await call("GET", "/recipes")).json
      .data;
    expect(recipes.find((r) => r.id === "amazon-de")?.country).toBe("de");
    expect(recipes.find((r) => r.id === "cloudflare")?.country).toBeNull();
    const spec = await call("GET", "/openapi.json");
    expect(spec.json.openapi).toBe("3.1.0");
    expect(Object.keys(spec.json.paths)).toContain("/accounts/{id}/runs");
    expect(Object.keys(spec.json.paths["/accounts"].post.responses)).toContain("415");
  });

  it("Konten anlegen, lesen, ändern, löschen; Geheimnisse nur als Namen", async () => {
    const created = await call("POST", "/accounts", {
      recipeId: "cloudflare",
      name: "CF",
      secrets: { token: "geheim" },
    });
    expect(created.status).toBe(201);
    expect(JSON.stringify(created.json)).not.toContain("geheim");
    const id = created.json.id;
    expect((await call("GET", `/accounts/${id}`)).json.secretNames).toEqual(["token"]);
    expect((await call("PATCH", `/accounts/${id}`, { name: "CF2" })).json.name).toBe("CF2");
    expect((await call("GET", "/accounts")).json.data).toHaveLength(1);
    expect((await call("DELETE", `/accounts/${id}`)).status).toBe(204);
  });

  it("Startdatum beim Anlegen setzen und lesen, danach nicht änderbar", async () => {
    const created = await call("POST", "/accounts", {
      recipeId: "cloudflare",
      name: "CF",
      secrets: { token: "geheim" },
      startDate: "2026-11-10",
    });
    expect(created).toMatchObject({ status: 201, json: { startDate: "2026-11-10" } });
    const id = created.json.id;
    expect((await call("GET", `/accounts/${id}`)).json.startDate).toBe("2026-11-10");
    expect(
      (await call("PATCH", `/accounts/${id}`, { startDate: "2025-01-01" })).json.error.code,
    ).toBe("validation_failed");
    expect((await call("GET", `/accounts/${id}`)).json.startDate).toBe("2026-11-10");
    for (const startDate of ["2026-13-01", "10.11.2026", ""])
      expect(
        (await call("POST", "/accounts", { recipeId: "cloudflare", name: "X", startDate })).status,
      ).toBe(400);
    const without = await call("POST", "/accounts", { recipeId: "cloudflare", name: "Ohne" });
    expect(without.json.startDate).toBeNull();
    for (const a of [id, without.json.id])
      expect((await call("DELETE", `/accounts/${a}`)).status).toBe(204);
  });

  it("Abruf: since muss ein Datum sein, das es gibt", async () => {
    for (const since of ["2026-99-99", "2026-02-30", "30.11.2026"])
      expect((await call("POST", "/accounts/unbekannt/runs", { since })).status).toBe(400);
    expect((await call("POST", "/accounts/unbekannt/runs", { since: "2026-02-28" })).status).toBe(
      404,
    );
  });

  it("Fehler in einer Form", async () => {
    expect(await call("POST", "/accounts", { recipeId: "gibtsnicht", name: "x" })).toMatchObject({
      status: 400,
      json: { error: { code: "validation_failed" } },
    });
    expect(await call("GET", "/accounts/unbekannt")).toMatchObject({
      status: 404,
      json: { error: { code: "not_found" } },
    });
    expect((await call("POST", "/accounts", { recipeId: "cloudflare" })).status).toBe(400);
  });

  it("Fehler aus Abgeholt mit Code, Werten und roher Antwort neben der deutschen Meldung", async () => {
    expect(await call("GET", "/accounts/unbekannt")).toEqual({
      status: 404,
      json: {
        error: {
          code: "not_found",
          message: "Konto nicht gefunden",
          messageCode: "account_not_found",
          params: {},
        },
      },
    });
    expect(await call("POST", "/webhooks", { name: "F", url: "ftp://beispiel.de" })).toEqual({
      status: 400,
      json: {
        error: {
          code: "validation_failed",
          message: "URL muss mit http:// oder https:// beginnen",
          messageCode: "webhook_url_protocol",
          params: {},
        },
      },
    });
    expect((await call("POST", "/recipes/gibtsnicht/test", {})).json.error).toEqual({
      code: "validation_failed",
      message: "Kein Rezept „gibtsnicht“; zuerst recipe_save",
      messageCode: "recipe_not_saved",
      params: { id: "gibtsnicht" },
    });
    const mailTarget = await call("POST", "/webhooks", {
      kind: "email",
      name: "M",
      to: "a@example.invalid",
      subject: "Rechnung",
    });
    expect(
      (await call("PATCH", `/webhooks/${mailTarget.json.id}`, { url: "https://x" })).json.error,
    ).toEqual({
      code: "validation_failed",
      message: "Gilt nicht für ein E-Mail-Ziel: url",
      messageCode: "target_field_not_applicable",
      params: { kind: "email", fields: "url" },
    });
    expect((await call("DELETE", `/webhooks/${mailTarget.json.id}`)).status).toBe(204);
    expect((await call("DELETE", "/webhooks/unbekannt")).json.error).toEqual({
      code: "not_found",
      message: "Ziel nicht gefunden",
      messageCode: "target_not_found",
      params: {},
    });
    expect((await call("POST", "/settings/smtp/test")).json.error).toMatchObject({
      message: "Versand per E-Mail ist nicht eingerichtet",
      messageCode: "smtp_not_configured",
    });
    // Prüffehler der Eingabe (Zod) bleiben ohne Code
    expect(
      (await call("POST", "/accounts", { recipeId: "cloudflare" })).json.error,
    ).not.toHaveProperty("messageCode");
  });

  it("Postfach-Test: andere Fehler mit allgemeinem Code und der Meldung der Bibliothek dahinter", async () => {
    // Ein Port, an dem niemand lauscht: die Verbindung wird abgelehnt
    const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const port = server.port;
    server.stop(true);
    await call("PUT", "/settings/mail", { host: "127.0.0.1", port, user: "u", password: "p" });
    const tested = await call("POST", "/settings/mail/test");
    expect(tested.status).toBe(400);
    const { error } = tested.json;
    expect(error).toMatchObject({ code: "validation_failed", messageCode: "mailbox_test_failed" });
    expect(error.detail).toContain("ECONNREFUSED");
    // Die Meldung bleibt die der Bibliothek, wie bisher
    expect(error.message).toBe(error.detail);
    expect((await call("DELETE", "/settings/mail")).status).toBe(204);
  });

  it("Rechnungen, Abrufe und Zustellungen auflisten", async () => {
    expect((await call("GET", "/invoices")).json).toMatchObject({ data: [], total: 0 });
    expect((await call("GET", "/runs?limit=5")).status).toBe(200);
    expect((await call("GET", "/deliveries")).status).toBe(200);
  });

  it("Webhooks: Header nur als Namen, Platzhalter geprüft", async () => {
    const created = await call("POST", "/webhooks", {
      name: "H",
      url: "https://h.example/{{recipe}}",
      headers: { A: "b" },
    });
    expect(created.json.headerNames).toEqual(["A"]);
    expect(
      (await call("POST", "/webhooks", { name: "X", url: "https://h.example/{{unbekannt}}" }))
        .status,
    ).toBe(400);
    expect(
      (await call("PATCH", `/webhooks/${created.json.id}`, { enabled: false })).json.enabled,
    ).toBe(false);
    expect((await call("POST", `/webhooks/${created.json.id}/send-existing`)).json).toEqual({
      queued: 0,
    });
    expect((await call("GET", "/webhooks")).json.placeholders).toHaveProperty("invoice_id");
    expect((await call("DELETE", `/webhooks/${created.json.id}`)).status).toBe(204);
  });

  it("Postfach: ohne Passwort zurück, entfernen", async () => {
    expect((await call("GET", "/settings/mail")).json).toMatchObject({
      data: null,
      presets: { gmail: { port: 993 } },
    });
    const saved = await call("PUT", "/settings/mail", {
      host: "imap.example",
      port: 993,
      user: "u",
      password: "p",
    });
    expect(saved.json).toEqual({
      host: "imap.example",
      port: 993,
      user: "u",
      folder: "INBOX",
      hasPassword: true,
    });
    expect((await call("DELETE", "/settings/mail")).status).toBe(204);
  });

  it("Ziel E-Mail: anlegen, ändern, abschalten; Felder je Art", async () => {
    const created = await call("POST", "/webhooks", {
      kind: "email",
      name: "Kanzlei",
      to: "belege@kanzlei.example",
      subject: "Rechnung {{invoice_id}}",
    });
    expect(created).toMatchObject({
      status: 201,
      json: { kind: "email", to: "belege@kanzlei.example", text: "", from: "", enabled: true },
    });
    expect(created.json).not.toHaveProperty("url");
    const id = created.json.id;
    expect((await call("PATCH", `/webhooks/${id}`, { enabled: false })).json.enabled).toBe(false);
    expect((await call("PATCH", `/webhooks/${id}`, { url: "https://a.example" })).status).toBe(400);
    // Ohne Empfänger kein E-Mail-Ziel; ohne Art bleibt es ein Webhook (wie vor #63) und braucht die URL
    expect(
      (await call("POST", "/webhooks", { kind: "email", name: "x", subject: "s" })).status,
    ).toBe(400);
    expect((await call("POST", "/webhooks", { name: "x", to: "a@b.example" })).status).toBe(400);
    expect((await call("GET", `/webhooks/${id}/send-existing`)).json).toEqual({ count: 0 });
    expect((await call("DELETE", `/webhooks/${id}`)).status).toBe(204);
  });

  it("Zugang zum Senden: ohne Passwort zurück, Vorlagen mit SMTP-Server", async () => {
    expect((await call("GET", "/settings/mail")).json.presets.gmail.smtp).toEqual({
      host: "smtp.gmail.com",
      port: 465,
    });
    expect((await call("GET", "/settings/smtp")).json).toEqual({ data: null });
    const saved = await call("PUT", "/settings/smtp", {
      source: "own",
      host: "smtp.example",
      port: 587,
      user: "ich@example.org",
      password: "Sehr-geheim-42",
    });
    expect(saved.json).toEqual({
      source: "own",
      host: "smtp.example",
      port: 587,
      user: "ich@example.org",
      hasPassword: true,
      serverFromMailbox: false,
    });
    expect(JSON.stringify((await call("GET", "/settings/smtp")).json)).not.toContain(
      "Sehr-geheim-42",
    );
    // Zugang des Postfachs geht erst mit Postfach; fremde Felder lehnt das Schema ab
    expect(
      (await call("PUT", "/settings/smtp", { source: "mailbox", host: "smtp.example", port: 465 }))
        .status,
    ).toBe(400);
    expect(
      (
        await call("PUT", "/settings/smtp", {
          source: "mailbox",
          host: "smtp.example",
          port: 465,
          password: "x",
        })
      ).status,
    ).toBe(400);
    expect((await call("DELETE", "/settings/smtp")).status).toBe(204);
    expect((await call("POST", "/settings/smtp/test")).json.error.message).toContain(
      "nicht eingerichtet",
    );
  });

  it("Übersicht und alle abrufen (ohne Konten: nichts eingereiht)", async () => {
    expect((await call("GET", "/overview")).json).toEqual({
      accountsNeedingAttention: 0,
      failedDeliveries: 0,
      fetchingAll: false,
    });
    expect(await call("POST", "/runs/all")).toMatchObject({ status: 202, json: { queued: 0 } });
  });

  it("nur von localhost", async () => {
    expect((await call("GET", "/recipes", undefined, "evil.example")).status).toBe(403);
  });
});

describe("fehlerhafte Anfragen", () => {
  async function raw(headers: Record<string, string>, body?: string) {
    const response = await app.app.request("http://localhost/api/v1/accounts", {
      method: "POST",
      headers: { host: "localhost", ...headers },
      body,
    });
    return { status: response.status, json: await response.json() };
  }

  it("falscher Content-Type gibt 415 unsupported_media_type, nicht 500", async () => {
    const r = await raw({ "content-type": "text/plain" }, '{"recipeId":"cloudflare","name":"x"}');
    expect(r.status).toBe(415);
    expect(r.json.error.code).toBe("unsupported_media_type");
    expect(r.json.error.message).not.toBe("Interner Fehler");
  });

  it("fehlender Content-Type gibt 415, nicht 500", async () => {
    const r = await raw({}, '{"recipeId":"cloudflare","name":"x"}');
    expect(r.status).toBe(415);
    expect(r.json.error.code).toBe("unsupported_media_type");
  });

  it("kaputtes JSON gibt 400 invalid_json, nicht 500", async () => {
    const r = await raw({ "content-type": "application/json" }, "{kaputt");
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe("invalid_json");
  });

  it("leerer Body gibt 400 invalid_json, nicht 500", async () => {
    const r = await raw({ "content-type": "application/json" }, "");
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe("invalid_json");
  });

  it("andere Fehler bleiben 500 internal_error, ohne Text der Exception", async () => {
    const api = createApi(app.service);
    api.get("/zu-gross", () => {
      throw new HTTPException(413, { message: "intern-413" });
    });
    api.get("/kaputt", () => {
      throw new Error("intern-error");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const path of ["/zu-gross", "/kaputt"]) {
      const response = await api.request(`http://localhost${path}`);
      const text = await response.text();
      expect(response.status, path).toBe(500);
      expect(JSON.parse(text).error.code).toBe("internal_error");
      expect(text).not.toContain("intern-");
    }
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});
