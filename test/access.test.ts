/**
 * Zugang für KI-Assistenten (MCP unter /api/mcp) und Programme (REST mit Bearer-Token): ohne eingeschalteten Zugang
 * und gültiges Token nichts, Werkzeuge und Routen nur mit dem passenden Recht, jeder Aufruf im Protokoll.
 */
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import en from "../messages/en.json";
import { requiredScope } from "../src/server/access-guard.ts";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db/index.ts";
import { runs } from "../src/server/db/schema.ts";
import { rateLimited } from "../src/server/mcp/server.ts";
import { testDir } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;
let dataDir: string;

beforeAll(async () => {
  const t = await testDir("access");
  cleanup = t.cleanup;
  dataDir = t.dir;
  app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
  await app.service.createAccount({
    recipeId: "cloudflare",
    name: "Cloudflare",
    secrets: { token: "x" },
  });
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

/** Aus der Oberfläche (localhost, ohne Token) */
async function uiRequest(method: string, path: string, body?: unknown) {
  const response = await app.app.request(`http://localhost/api/v1${path}`, {
    method,
    headers: { host: "localhost", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
}

/** Mit Token, von einem anderen Rechner (Host nicht localhost) */
async function withToken(token: string, method: string, path: string, body?: unknown) {
  const response = await app.app.request(`http://rechner.lan${path}`, {
    method,
    headers: {
      host: "rechner.lan",
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, text: await response.text() };
}

/** Eine JSON-RPC-Nachricht an /api/mcp */
async function mcpCall(token: string, method: string, params: unknown = {}) {
  const response = await app.app.request("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      host: "localhost",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
}

const newToken = async (scopes: string[]) =>
  (await uiRequest("POST", "/settings/access/tokens", { name: `Test ${scopes.join("+")}`, scopes }))
    .json.token as string;

describe("Zugang mit API-Token", () => {
  it("ist ausgeschaltet, bis man ihn einschaltet; das Token steht nur einmal im Klartext", async () => {
    const created = await uiRequest("POST", "/settings/access/tokens", {
      name: "Claude Code",
      scopes: ["read"],
    });
    expect(created.status).toBe(201);
    expect(created.json.token).toMatch(/^abg_/);
    expect(JSON.stringify((await uiRequest("GET", "/settings/access")).json)).not.toContain(
      created.json.token,
    );

    expect((await withToken(created.json.token, "GET", "/api/v1/accounts")).status).toBe(401);
    await uiRequest("PUT", "/settings/access", { enabled: true });
    expect((await withToken(created.json.token, "GET", "/api/v1/accounts")).status).toBe(200);
    expect((await withToken("abg_falsch", "GET", "/api/v1/accounts")).status).toBe(401);
  });

  it("REST nur mit dem passenden Recht, nie die Einstellungen; alles im Protokoll", async () => {
    const readToken = await newToken(["read"]);
    const runToken = await newToken(["fetch"]);
    const account = (await uiRequest("GET", "/accounts")).json.data[0].id;

    expect((await withToken(readToken, "GET", "/api/v1/invoices")).status).toBe(200);
    expect((await withToken(readToken, "POST", "/api/v1/runs/all")).status).toBe(403);
    expect((await withToken(runToken, "GET", "/api/v1/invoices")).status).toBe(403);
    expect((await withToken(readToken, "GET", "/api/v1/settings/access")).status).toBe(403);
    expect((await withToken(readToken, "POST", "/api/v1/accounts", {})).status).toBe(403);
    expect(requiredScope("POST", `/api/v1/accounts/${account}/runs`)).toBe("fetch");
    expect(requiredScope("DELETE", `/api/v1/accounts/${account}`)).toBeNull();

    const calls = (await uiRequest("GET", "/settings/access")).json.calls;
    expect(calls[0]).toMatchObject({ action: "GET /api/v1/invoices", ok: true });
  });

  it("prozentkodierte Pfade führen nicht an der Rechteprüfung vorbei", async () => {
    // Hono routet den dekodierten Pfad; die Prüfung muss denselben sehen (GHSA-cjhc-v3hv-rm57)
    const readToken = await newToken(["read"]);
    expect((await withToken(readToken, "GET", "/api/v1/%73ettings/access")).status).toBe(403);
    expect((await withToken(readToken, "GET", "/api/v1/settings%2Faccess")).status).not.toBe(200);
    expect((await withToken(readToken, "GET", "/api/v1/%2573ettings/access")).status).not.toBe(200);
    expect(
      (await withToken(readToken, "GET", "/api/v1/recipes/cloudflare/%73ubmission")).status,
    ).toBe(403);
  });

  it("MCP: Werkzeuge je nach Recht, Aufrufe mit Antwort und Protokoll", async () => {
    const readToken = await newToken(["read"]);
    const bothToken = await newToken(["read", "fetch"]);

    expect((await mcpCall("abg_falsch", "tools/list")).status).toBe(401);
    const init = await mcpCall(readToken, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.json.result.serverInfo.name).toBe("abgeholt");
    expect(init.json.result.instructions).toContain("Start with the overview tool");

    const toolNames = async (token: string) =>
      (await mcpCall(token, "tools/list")).json.result.tools.map((t: { name: string }) => t.name);
    expect(await toolNames(readToken)).toEqual(["overview", "accounts", "invoices", "deliveries"]);
    expect(await toolNames(bothToken)).toContain("fetch");

    // Die Schnittstelle für Assistenten ist englisch, wie die Namen der Werkzeuge
    const developToken = await newToken(["read", "fetch", "develop"]);
    const tools = (await mcpCall(developToken, "tools/list")).json.result.tools;
    expect(tools).toHaveLength(16);
    expect(JSON.stringify(tools)).not.toMatch(/[äöüßÄÖÜ„]/);

    const overview = await mcpCall(readToken, "tools/call", { name: "overview", arguments: {} });
    const data = JSON.parse(overview.json.result.content[0].text);
    expect(data.accounts[0]).toMatchObject({ name: "Cloudflare", lastRun: "never" });

    const missing = await mcpCall(bothToken, "tools/call", {
      name: "enter_code",
      arguments: { account: "Cloudflare", code: "1" },
    });
    expect(missing.json.result.isError).toBe(true);
    expect(missing.json.result.content[0].text).toContain("is not waiting for a code");

    const calls = (await uiRequest("GET", "/settings/access")).json.calls;
    expect(calls[0]).toMatchObject({ action: "enter_code", ok: false });
    expect(calls[1]).toMatchObject({ action: "overview", ok: true });
  });

  it("widerrufene Tokens gelten nicht mehr", async () => {
    const created = (
      await uiRequest("POST", "/settings/access/tokens", { name: "Weg", scopes: ["read"] })
    ).json;
    expect((await withToken(created.token, "GET", "/api/v1/accounts")).status).toBe(200);
    expect((await uiRequest("DELETE", `/settings/access/tokens/${created.id}`)).status).toBe(204);
    expect((await withToken(created.token, "GET", "/api/v1/accounts")).status).toBe(401);
  });

  it("MCP: der nächste Schritt nennt den Knopf, wie er in der Oberfläche heißt", async () => {
    const accountId = (await app.service.listAccounts())[0]!.id;
    const db = openDb(join(dataDir, "abgeholt.db"));
    db.insert(runs)
      .values({
        id: "run-login",
        accountId,
        recipeId: "cloudflare",
        recipeVersion: "1",
        status: "login_required",
        since: "2026-01-01",
      })
      .run();
    db.$client.close();

    const readToken = await newToken(["read"]);
    const overview = await mcpCall(readToken, "tools/call", { name: "overview", arguments: {} });
    const data = JSON.parse(overview.json.result.content[0].text);
    expect(data.accounts[0].lastRun).toBe("login_required");
    expect(data.accounts[0].nextStep).toContain(`“${en.sign_in}”`);
  });

  it("begrenzt die Aufrufe je Token und Minute", () => {
    const now = 1_000_000;
    expect(rateLimited("t-limit", now, 120)).toBe(false);
    expect(rateLimited("t-limit", now + 1)).toBe(true);
    expect(rateLimited("t-limit", now + 60_001)).toBe(false);
  });

  it("Angriff: lehnt Browser-Aufrufe an /api/mcp mit Origin-Header vor Auth und Rate-Limit ab (DNS-Rebinding)", async () => {
    const readToken = await newToken(["read"]);
    for (const origin of ["https://evil.example", "http://localhost:4317", "null"]) {
      const response = await app.app.request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          host: "localhost",
          origin,
          authorization: `Bearer ${readToken}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      expect(response.status).toBe(403);
    }

    // Auch ohne gültiges Token sofort 403 (kein 401/403-Orakel)
    const noAuth = await app.app.request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        origin: "https://evil.example",
        authorization: "Bearer abg_falsch",
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(noAuth.status).toBe(403);

    // Ein 120er-Batch mit fremdem Origin verbraucht kein Rate-Limit des Tokens
    const batch = Array.from({ length: 120 }, (_, i) => ({
      jsonrpc: "2.0",
      id: i + 1,
      method: "tools/list",
      params: {},
    }));
    const evilBatch = await app.app.request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        origin: "https://evil.example",
        authorization: `Bearer ${readToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(batch),
    });
    expect(evilBatch.status).toBe(403);
    expect((await mcpCall(readToken, "tools/list")).status).toBe(200);
  });

  it("Angriff: bricht gestreamte Bodys über 4 MiB ohne Content-Length vor dem Parsen mit 413 ab", async () => {
    const readToken = await newToken(["read"]);
    let chunksRead = 0;
    const chunk = new Uint8Array(512 * 1024).fill(97);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksRead >= 16) {
          controller.close();
          return;
        }
        chunksRead++;
        controller.enqueue(chunk);
      },
    });
    const streamed = await app.app.request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        authorization: `Bearer ${readToken}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: stream,
    });
    expect(streamed.status).toBe(413);
    expect(chunksRead).toBeLessThanOrEqual(10);

    // Übergroßer 121er-Batch liefert 413 statt 429 und verbraucht kein Rate-Limit
    const item = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: { pad: "x".repeat(40_000) },
    });
    const oversizedBatch = `[${Array.from({ length: 121 }, () => item).join(",")}]`;
    const batchStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(oversizedBatch));
        controller.close();
      },
    });
    const tooLargeBatch = await app.app.request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        authorization: `Bearer ${readToken}`,
        "content-type": "application/json",
      },
      body: batchStream,
    });
    expect(tooLargeBatch.status).toBe(413);
    expect((await mcpCall(readToken, "tools/list")).status).toBe(200);
  });

  it("MCP: spricht Protokoll 2026-07-28 als JSON und lehnt GET/DELETE älterer Clients mit 405 ab", async () => {
    const readToken = await newToken(["read"]);
    const call = await app.app.request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        authorization: `Bearer ${readToken}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": "overview",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "overview",
          arguments: {},
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    expect(call.status).toBe(200);
    expect(call.headers.get("content-type")).toContain("application/json");
    const callJson = await call.json();
    expect(callJson.result.structuredContent.accounts[0].name).toBe("Cloudflare");

    for (const method of ["GET", "DELETE"]) {
      const legacy = await app.app.request("http://localhost/api/mcp", {
        method,
        headers: { host: "localhost", authorization: `Bearer ${readToken}` },
      });
      expect(legacy.status).toBe(405);
      expect(legacy.headers.get("allow")).toBe("POST");
    }
  });

  it("MCP: gibt toolError und ServiceError ans Modell weiter, aber maskiert interne Fehler", async () => {
    const bothToken = await newToken(["read", "fetch"]);

    const unknownAccount = await mcpCall(bothToken, "tools/call", {
      name: "invoices",
      arguments: { account: "Unbekannt" },
    });
    expect(unknownAccount.json.result.isError).toBe(true);
    expect(unknownAccount.json.result.content[0].text).toContain("No account");

    const unknownDelivery = await mcpCall(bothToken, "tools/call", {
      name: "resend",
      arguments: { delivery: "gibt-es-nicht" },
    });
    expect(unknownDelivery.json.result.isError).toBe(true);
    expect(unknownDelivery.json.result.content[0].text).toContain("Zustellung nicht gefunden");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const overviewSpy = vi.spyOn(app.service, "overview").mockImplementationOnce(() => {
      throw new Error("SQLITE_BUSY: /intern/geheim/abgeholt.db");
    });
    try {
      const internal = await mcpCall(bothToken, "tools/call", { name: "overview", arguments: {} });
      expect(internal.json.result.isError).toBe(true);
      expect(internal.json.result.content[0].text).toBe("Internal error");
      expect(internal.json.result.content[0].text).not.toContain("SQLITE_BUSY");
      expect(errSpy).toHaveBeenCalled();

      const calls = (await uiRequest("GET", "/settings/access")).json.calls;
      expect(calls[0]).toMatchObject({ action: "overview", ok: false });
    } finally {
      overviewSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
