/**
 * Eigenes Versandkonto mit Microsoft, ohne Postfach für Einmalcodes (#170): Gerätecode wie beim Postfach, aber nur
 * SMTP.Send und offline_access; Tokens nur verschlüsselt und nie über API oder Protokoll; unabhängig vom Postfach.
 * Nachgebauter Endpunkt von Microsoft, erfundene Werte. Quellen:
 * learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code und
 * learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/server/api.ts";
import { openDb } from "../src/server/db/index.ts";
import { settings } from "../src/server/db/schema.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService } from "../src/server/service.ts";
import { type SmtpSettings, sendMail } from "../src/server/smtp.ts";
import { testDir, until } from "./helpers.ts";
import { startSmtpServer } from "./smtp-server.ts";

const CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const SMTP_SCOPE = "https://outlook.office.com/SMTP.Send offline_access";
const USER = "versand@outlook.com";
const TOKENS = ["at-1-Geheim", "rt-1-Geheim", "at-2-Geheim", "rt-2-Geheim", "dc-Geheim-0815"];
const PATH = "/settings/smtp/microsoft";

type Reply = Record<string, unknown>;

function fakeMicrosoft() {
  const calls: { url: string; body: URLSearchParams }[] = [];
  const tokenReplies: Reply[] = [];
  /** Hält die nächste Antwort auf token an, bis der Test sie freigibt */
  const gate = { wait: null as Promise<void> | null };
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: new URLSearchParams(String(init?.body ?? "")) });
    const reply = (value: Reply) =>
      new Response(JSON.stringify(value), {
        status: value.error ? 400 : 200,
        headers: { "content-type": "application/json" },
      });
    if (url.endsWith("/devicecode")) {
      return reply({
        device_code: "dc-Geheim-0815",
        user_code: "ABCD-1234",
        verification_uri: "https://microsoft.com/devicelogin",
        expires_in: 900,
        interval: 0,
      });
    }
    const next = tokenReplies.shift() ?? { error: "authorization_pending" };
    if (next.access_token && gate.wait) await gate.wait;
    return reply(next);
  }) as typeof globalThis.fetch;
  return { fetch: fakeFetch, calls, tokenReplies, gate };
}

const granted = (access: string, refresh: string, expiresIn = 3600): Reply => ({
  token_type: "Bearer",
  expires_in: expiresIn,
  access_token: access,
  refresh_token: refresh,
});
const REVOKED = { error: "invalid_grant", error_codes: [70000] };

const consoleOutput: string[] = [];
for (const level of ["log", "info", "warn", "error", "debug"] as const) {
  vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
    consoleOutput.push(args.map(String).join(" "));
  });
}

const expectNoSecret = (text: string) => {
  for (const secret of TOKENS) expect(text).not.toContain(secret);
};

async function setup() {
  const t = await testDir("smtp-microsoft");
  const db = openDb(`${t.dir}/abgeholt.db`);
  const ms = fakeMicrosoft();
  const smtpLogins: SmtpSettings[] = [];
  const service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map(),
    cipher: await loadCipher(t.dir),
    now: () => new Date("2026-12-05T10:00:00Z"),
    fetch: ms.fetch,
    sendMail: async (s) => {
      smtpLogins.push(s);
      return { ok: true };
    },
  });
  const api = createApi(service);
  const responses: string[] = [];
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await api.request(`http://localhost${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    responses.push(text);
    return { status: response.status, json: text ? JSON.parse(text) : null };
  };
  const finished = (path = PATH) =>
    until(
      async () => (await call("GET", path)).json,
      (s) => s.status !== "pending",
    );
  const connect = async (user = USER) => {
    const started = await call("POST", PATH, { user, clientId: CLIENT_ID });
    expect(started.status).toBe(200);
    return finished();
  };
  return {
    t,
    db,
    ms,
    service,
    call,
    connect,
    finished,
    responses,
    smtpLogins,
    async close() {
      await service.idle();
      db.$client.close();
      await t.cleanup();
    },
  };
}

describe("Versandkonto mit Microsoft ohne Postfach", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
    return () => s.close();
  });

  it("verbindet nur mit SMTP.Send und offline_access und sendet mit dem Token", async () => {
    s.ms.tokenReplies.push(granted("at-1-Geheim", "rt-1-Geheim"));
    expect(await s.connect()).toMatchObject({ status: "connected", user: USER });
    expect(s.ms.calls[0]!.body.get("scope")).toBe(SMTP_SCOPE);
    expect(s.ms.calls.map((c) => c.body.toString()).join()).not.toContain("IMAP");

    expect((await s.call("GET", "/settings/smtp")).json.data).toEqual({
      source: "own",
      host: "smtp-mail.outlook.com",
      port: 587,
      user: USER,
      hasPassword: false,
      serverFromMailbox: false,
      microsoft: { clientId: CLIENT_ID, tenant: "common", needsReconnect: false },
    });
    expect((await s.call("GET", "/settings/mail")).json.data).toBeNull();
    expect((await s.call("POST", "/settings/smtp/test")).json).toEqual({ to: USER });
    expect(s.smtpLogins).toEqual([
      {
        host: "smtp-mail.outlook.com",
        port: 587,
        user: USER,
        password: "",
        accessToken: "at-1-Geheim",
        ownConnection: true,
      },
    ]);

    const rows = s.db.select().from(settings).all();
    expectNoSecret(JSON.stringify(rows));
    s.db.$client.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    expectNoSecret((await readFile(join(s.t.dir, "abgeholt.db"))).toString("latin1"));
    for (const response of s.responses) expectNoSecret(response);
    expectNoSecret(consoleOutput.join("\n"));
  });

  it("Microsoft 365 sendet über smtp.office365.com", async () => {
    s.ms.tokenReplies.push(granted("at-1-Geheim", "rt-1-Geheim"));
    await s.connect("versand@firma.example");
    expect((await s.call("GET", "/settings/smtp")).json.data).toMatchObject({
      host: "smtp.office365.com",
      port: 587,
    });
  });

  it("Postfach und Versand verbinden gleichzeitig verschiedene Konten; Entfernen trifft nur eines", async () => {
    await s.call("POST", PATH, { user: USER, clientId: CLIENT_ID });
    await s.call("POST", "/settings/mail/microsoft", {
      user: "codes@outlook.com",
      clientId: CLIENT_ID,
    });
    s.ms.tokenReplies.push(
      granted("at-1-Geheim", "rt-1-Geheim"),
      granted("at-2-Geheim", "rt-2-Geheim"),
    );
    expect((await s.finished()).status).toBe("connected");
    expect((await s.finished("/settings/mail/microsoft")).status).toBe("connected");
    expect((await s.call("GET", "/settings/smtp")).json.data.user).toBe(USER);
    expect((await s.call("GET", "/settings/mail")).json.data.user).toBe("codes@outlook.com");
    await s.call("DELETE", "/settings/mail");
    expect((await s.call("GET", "/settings/smtp")).json.data.microsoft).toBeTruthy();
    await s.call("POST", "/settings/smtp/test");
    expect(s.smtpLogins[0]).toMatchObject({ user: USER });
  });

  it("erneuert mit dem Scope nur für SMTP; ein neuer Refresh-Token ersetzt den alten", async () => {
    s.ms.tokenReplies.push(granted("at-1-Geheim", "rt-1-Geheim", 0));
    await s.connect();
    s.ms.tokenReplies.push(granted("at-2-Geheim", "rt-2-Geheim", 0));
    await s.call("POST", "/settings/smtp/test");
    expect(Object.fromEntries(s.ms.calls.at(-1)!.body)).toEqual({
      grant_type: "refresh_token",
      client_id: CLIENT_ID,
      refresh_token: "rt-1-Geheim",
      scope: SMTP_SCOPE,
    });
    s.ms.tokenReplies.push(granted("at-1-Geheim", "rt-1-Geheim"));
    await s.call("POST", "/settings/smtp/test");
    expect(s.ms.calls.at(-1)!.body.get("refresh_token")).toBe("rt-2-Geheim");
  });

  // Etwa bedingter Zugriff oder Zwei-Faktor-Pflicht der Firma: invalid_grant schon beim Warten auf die Bestätigung
  it("lehnt Microsoft schon das Verbinden mit invalid_grant ab, nennt die Meldung das Versandkonto", async () => {
    s.ms.tokenReplies.push({ error: "invalid_grant", error_codes: [50076] });
    const status = await s.connect();
    expect(status).toMatchObject({ status: "failed", messageCode: "microsoft_smtp_reconnect" });
    expect(status.message).not.toContain("Postfach erneut");
  });

  it("abgelaufene Verbindung: eigene Meldung, merkt „erneut verbinden“", async () => {
    s.ms.tokenReplies.push(granted("at-1-Geheim", "rt-1-Geheim", 0));
    await s.connect();
    s.ms.tokenReplies.push(REVOKED);
    const failed = await s.call("POST", "/settings/smtp/test");
    expect(failed.status).toBe(400);
    expect(failed.json.error.messageCode).toBe("microsoft_smtp_reconnect");
    expect(failed.json.error.message).toContain("Weitergabe");
    expectNoSecret(JSON.stringify(failed.json));
    expect((await s.call("GET", "/settings/smtp")).json.data.microsoft.needsReconnect).toBe(true);
  });

  it.each([
    ["Abbrechen", "DELETE", PATH, undefined],
    ["Zugang entfernen", "DELETE", "/settings/smtp", undefined],
    [
      "Speichern mit Passwort",
      "PUT",
      "/settings/smtp",
      { source: "own", host: "smtp.example.org", port: 465, user: "a@example.org", password: "pw" },
    ],
  ])(
    "„%s“ während des Verbindens: die späte Bestätigung schreibt nichts",
    async (_, method, path, body) => {
      let release = () => {};
      s.ms.gate.wait = new Promise((r) => (release = r));
      s.ms.tokenReplies.push(granted("at-1-Geheim", "rt-1-Geheim"));
      await s.call("POST", PATH, { user: USER, clientId: CLIENT_ID });
      await until(
        async () => s.ms.calls.length,
        (n) => n >= 2,
      );
      await s.call(method, path, body);
      release();
      await new Promise((r) => setTimeout(r, 50));
      const data = (await s.call("GET", "/settings/smtp")).json.data;
      expect(data?.microsoft).toBeUndefined();
    },
  );

  it("Entfernen während einer Erneuerung: der Zugang kommt nicht wieder", async () => {
    s.ms.tokenReplies.push(granted("at-1-Geheim", "rt-1-Geheim", 0));
    await s.connect();
    let release = () => {};
    s.ms.gate.wait = new Promise((r) => (release = r));
    s.ms.tokenReplies.push(granted("at-2-Geheim", "rt-2-Geheim"));
    const test = s.call("POST", "/settings/smtp/test");
    await until(
      async () => s.ms.calls.length,
      (n) => n >= 3,
    );
    await s.call("DELETE", "/settings/smtp");
    release();
    await test;
    expect((await s.call("GET", "/settings/smtp")).json.data).toBeNull();
  });

  it("lehnt Microsoft die Anmeldung beim Senden ab, nennt die Meldung das Versandkonto", async () => {
    const server = await startSmtpServer();
    server.replies.auth = "535 5.7.139 Authentication unsuccessful";
    const result = await sendMail(
      {
        host: "127.0.0.1",
        port: server.port,
        user: USER,
        password: "",
        accessToken: "at-1-Geheim",
        ownConnection: true,
      },
      { from: USER, to: USER, subject: "x", text: "x" },
      { plain: true },
    );
    await server.close();
    expect(result).toMatchObject({ ok: false, messageCode: "microsoft_smtp_own_refused" });
    expectNoSecret(JSON.stringify(result));
  });
});
