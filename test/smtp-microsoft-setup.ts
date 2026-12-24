/**
 * Gemeinsamer Aufbau der Tests zum Versandkonto mit Microsoft: nachgebauter Endpunkt von Microsoft, echter Dienst und
 * echte API, Versand nur mitgeschrieben. Erfundene Werte.
 */
import { expect } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { createApi } from "../src/server/api.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService } from "../src/server/service.ts";
import type { OutgoingMail, SmtpSettings } from "../src/server/smtp.ts";
import { testDir, until } from "./helpers.ts";

export const CLIENT_ID = "11111111-2222-3333-4444-555555555555";
export const SMTP_SCOPE = "https://outlook.office.com/SMTP.Send offline_access";
export const USER = "versand@outlook.com";
const TOKENS = ["at-1-Geheim", "rt-1-Geheim", "at-2-Geheim", "rt-2-Geheim", "dc-Geheim-0815"];
export const PATH = "/settings/smtp/microsoft";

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

export const granted = (access: string, refresh: string, expiresIn = 3600): Reply => ({
  token_type: "Bearer",
  expires_in: expiresIn,
  access_token: access,
  refresh_token: refresh,
});
export const REVOKED = { error: "invalid_grant", error_codes: [70000] };

export const expectNoSecret = (text: string) => {
  for (const secret of TOKENS) expect(text).not.toContain(secret);
};

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [],
  async listInvoices() {
    return [{ id: "R-1", date: "2026-11-02", total: 1999, title: "November" }];
  },
  async download() {
    return { bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF\n"), filename: "R-1.pdf" };
  },
});

export async function setup() {
  const t = await testDir("smtp-microsoft");
  const db = openDb(`${t.dir}/abgeholt.db`);
  const ms = fakeMicrosoft();
  const smtpLogins: SmtpSettings[] = [];
  const mails: OutgoingMail[] = [];
  const service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
    now: () => new Date("2026-12-05T10:00:00Z"),
    fetch: ms.fetch,
    sendMail: async (s, mail) => {
      smtpLogins.push(s);
      mails.push(mail);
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
  const connect = async (user = USER, from?: string) => {
    const started = await call("POST", PATH, { user, clientId: CLIENT_ID, from });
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
    mails,
    async close() {
      await service.idle();
      db.$client.close();
      await t.cleanup();
    },
  };
}
