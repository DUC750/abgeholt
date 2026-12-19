/**
 * REST für Zugangsdaten-Quellen (#65): Vorlagen auflisten, Konto mit Vorlage und Verweis anlegen/ändern, Eingänge
 * prüfen, kein Befehl über die API, keine Zugangsdaten in Antwort oder Datenbank, Umstellung auf eine Quelle entfernt
 * gespeicherte login.*-Werte.
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let dataDir: string;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  const t = await testDir("credential-sources-api");
  dataDir = t.dir;
  cleanup = t.cleanup;
  app = await createApp({
    dataDir: t.dir,
    recipesDir: "recipes",
    credentialSourcesDir: "credential-sources",
    deliveryIntervalMs: 0,
  });
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

async function call(method: string, path: string, body?: unknown) {
  const response = await app.app.request(`http://localhost/api/v1${path}`, {
    method,
    headers: { host: "localhost", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
}

const source = {
  recipeId: "github",
  name: "GitHub",
  credentialMode: "source",
  credentialTemplate: "bw",
  credentialRef: "example.com",
};

describe("REST: Zugangsdaten-Quellen", () => {
  it("listet Vorlagen ohne Befehl und ohne Felder", async () => {
    const listed = await call("GET", "/credential-sources");
    expect(listed.status).toBe(200);
    expect(listed.json.data.map((t: { id: string; name: string }) => [t.id, t.name])).toEqual([
      ["agent-access", "Agent Access"],
      ["bw", "Bitwarden CLI"],
    ]);
    for (const template of listed.json.data) {
      expect(Object.keys(template).sort()).toEqual(["description", "id", "name", "readme"]);
    }
  });

  it("legt ein Konto mit Quelle an und gibt nur Vorlage und Verweis zurück, nie Zugangsdaten", async () => {
    const created = await call("POST", "/accounts", {
      ...source,
      secrets: { "login.username": "u", "login.password": "s3cr3t-api" },
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
      secretNames: [],
    });
    expect(created.text).not.toContain("s3cr3t-api");
    const id = created.json.id;
    const read = await call("GET", `/accounts/${id}`);
    expect(read.json).toMatchObject(source);
    expect(read.json.secretNames).toEqual([]);

    const db = new Database(join(dataDir, "abgeholt.db"), { strict: true });
    const row = db
      .query(
        "SELECT credential_mode, credential_template, credential_ref, secrets_ciphertext FROM accounts WHERE id = ?",
      )
      .get(id) as Record<string, unknown>;
    db.close();
    expect(row).toMatchObject({
      credential_mode: "source",
      credential_template: "bw",
      credential_ref: "example.com",
    });
    expect(JSON.stringify(row)).not.toContain("login.username");
    expect(JSON.stringify(row)).not.toContain("s3cr3t-api");
  });

  it("lehnt Befehle in der API ab: unbekannte Felder geben 400, ohne ein Konto anzulegen", async () => {
    const before = (await call("GET", "/accounts")).json.data.length;
    for (const extra of [
      { command: ["sh", "-c", "echo neu"] },
      { credentialCommand: ["sh"] },
      {
        credentialMode: "source",
        credentialTemplate: "bw",
        credentialRef: "example.com",
        extra: 1,
      },
    ]) {
      const denied = await call("POST", "/accounts", {
        recipeId: "github",
        name: "Böse",
        ...extra,
      });
      expect(denied.status, JSON.stringify(extra)).toBe(400);
      expect(denied.json.error.code).toBe("validation_failed");
    }
    expect((await call("GET", "/accounts")).json.data).toHaveLength(before);
  });

  it("prüft Vorlage und Verweis bei Anlegen und Ändern", async () => {
    const noTemplate = await call("POST", "/accounts", {
      recipeId: "github",
      name: "Ohne",
      credentialMode: "source",
      credentialRef: "example.com",
    });
    expect(noTemplate).toMatchObject({
      status: 400,
      json: { error: { messageCode: "credential_template_unknown" } },
    });
    const unknownTemplate = await call("POST", "/accounts", {
      ...source,
      credentialTemplate: "gibtsnicht",
    });
    expect(unknownTemplate.json.error).toMatchObject({
      messageCode: "credential_template_unknown",
      params: { id: "gibtsnicht" },
    });
    for (const credentialRef of [
      "",
      "-dom",
      "--version",
      "dom mit leer",
      "dom/path",
      "dom;rm",
      "a".repeat(201),
    ]) {
      const denied = await call("POST", "/accounts", { ...source, credentialRef });
      expect(denied.status, JSON.stringify(credentialRef)).toBe(400);
    }
    const badRef = await call("POST", "/accounts", { ...source, credentialRef: "-dom" });
    expect(badRef.json.error.messageCode).toBe("credential_ref_invalid");
    const loginOnly = await call("POST", "/accounts", {
      ...source,
      recipeId: "cloudflare",
      name: "Token",
    });
    expect(loginOnly.status).toBe(400);
    expect(loginOnly.json.error.messageCode).toBe("credential_source_login_only");
  });

  it("stellt ein gespeichertes Konto auf eine Quelle um und entfernt hohe login.*-Geheimnisse", async () => {
    const created = await call("POST", "/accounts", {
      recipeId: "github",
      name: "GitHub gespeichert",
      secrets: { "login.username": "u@example.invalid", "login.password": "s3cr3t-stored" },
    });
    expect(created.status).toBe(201);
    expect(created.json.secretNames).toHaveLength(2);
    const patched = await call("PATCH", `/accounts/${created.json.id}`, {
      credentialMode: "source",
      credentialTemplate: "agent-access",
      credentialRef: "example.com",
    });
    expect(patched.status).toBe(200);
    expect(patched.json).toMatchObject({
      credentialMode: "source",
      credentialTemplate: "agent-access",
      credentialRef: "example.com",
      secretNames: [],
    });
    expect(patched.text).not.toContain("u@example.invalid");
    expect(patched.text).not.toContain("s3cr3t-stored");

    const storedAgain = await call("PATCH", `/accounts/${created.json.id}`, {
      credentialMode: "stored",
    });
    expect(storedAgain.json).toMatchObject({
      credentialMode: "stored",
      credentialTemplate: null,
      credentialRef: null,
    });
  });

  it("beschreibt die Quelle in OpenAPI, ohne einen freien Befehl anzubieten", async () => {
    const spec = (await call("GET", "/openapi.json")).json;
    expect(Object.keys(spec.paths)).toContain("/credential-sources");
    const create = JSON.stringify(spec.components.schemas.AccountCreate);
    expect(create).toContain("credentialMode");
    expect(create).toContain("credentialRef");
    expect(create).not.toContain('"command"');
    expect(JSON.stringify(spec.components.schemas.Account)).toContain("credentialTemplate");
  });
});
