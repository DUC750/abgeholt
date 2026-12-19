/**
 * Angriffstests (#65) gegen REST, Dienst und Datenbank: Verweis nur vom Nutzer, Vorlage nur aus dem Repo,
 * strenges Schema, keine Zugangsdaten in Antworten, Datenbank, Abruffehlern oder Meldungen, Umstellungen zwischen
 * gespeichert und Quelle.
 */
import { Database } from "bun:sqlite";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineBrowserRecipe } from "../src/recipe/contract.ts";
import { createApp } from "../src/server/app.ts";
import { parseCredentialSourceTemplate } from "../src/server/credential-sources.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";

const SECRETS = [
  "SECRET-USER-X",
  "SECRET-PASS-X",
  "SECRET-TOTP-X",
  "SECRET-STORED-PASS",
  "SECRET-STORE-USER",
];

function expectNoSecrets(value: unknown) {
  const text = [String(value), JSON.stringify(value)].join("\n");
  for (const secret of SECRETS) expect(text).not.toContain(secret);
}

let app: Awaited<ReturnType<typeof createApp>>;
let dataDir: string;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  const t = await testDir("security-186-api");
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

async function call(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await app.app.request(`http://localhost/api/v1${path}`, {
    method,
    headers: {
      host: "localhost",
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
}

const source = {
  recipeId: "github",
  name: "Quelle",
  credentialMode: "source",
  credentialTemplate: "bw",
  credentialRef: "example.com",
};

async function secretsInDb(accountId: string) {
  const db = new Database(join(dataDir, "abgeholt.db"), { strict: true });
  try {
    const row = db.query("SELECT secrets_ciphertext FROM accounts WHERE id = ?").get(accountId) as {
      secrets_ciphertext: string | null;
    };
    const cipher = await loadCipher(dataDir);
    return await cipher.decrypt(row.secrets_ciphertext);
  } finally {
    db.close();
  }
}

describe("REST und Dienst: Verweis, Vorlage, Schema", () => {
  it("nimmt ohne Verweis keinen Verweis aus den hosts des Rezepts und keine unbekannte Vorlage", async () => {
    const recipes = await call("GET", "/recipes");
    const github = recipes.json.data.find((r: { id: string }) => r.id === "github");
    expect(github.hosts).toContain("github.com");
    const before = (await call("GET", "/accounts")).json.data.length;

    for (const body of [
      {
        recipeId: "github",
        name: "Ohne Verweis",
        credentialMode: "source",
        credentialTemplate: "bw",
      },
      { ...source, credentialRef: undefined },
      { ...source, credentialRef: "" },
      { ...source, credentialRef: "github.com\n" },
      { ...source, credentialRef: "-github.com" },
      { ...source, credentialRef: "döm.example" },
    ]) {
      const denied = await call("POST", "/accounts", body);
      expect(denied.status, JSON.stringify(body)).toBe(400);
      expect(denied.json.error.messageCode).toBe("credential_ref_invalid");
    }
    for (const body of [
      {
        recipeId: "github",
        name: "Ohne Vorlage",
        credentialMode: "source",
        credentialRef: "example.com",
      },
      { ...source, credentialTemplate: "gibtsnicht" },
      { ...source, credentialTemplate: "sh" },
    ]) {
      const denied = await call("POST", "/accounts", body);
      expect(denied.status, JSON.stringify(body)).toBe(400);
      expect(denied.json.error.messageCode).toBe("credential_template_unknown");
      expectNoSecrets(denied);
    }
    expect((await call("GET", "/accounts")).json.data).toHaveLength(before);
  });

  it("weist Befehle und unbekannte Felder bei Anlegen und Ändern ab", async () => {
    const before = (await call("GET", "/accounts")).json.data.length;
    for (const extra of [
      { command: ["sh", "-c", "id"] },
      { credentialCommand: ["bw"] },
      { shell: true },
      { script: "x" },
      { credentialMode: "shell" },
      { credentialTemplate: { command: "sh" } },
      { credentialRef: 123 },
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

    const created = await call("POST", "/accounts", source);
    expect(created.status).toBe(201);
    const id = created.json.id;
    for (const extra of [
      { command: ["sh", "-c", "id"] },
      { credentialCommand: ["bw"] },
      { credentialTemplate: { id: "bw" } },
      { credentialRef: 123 },
      { credentialMode: "shell" },
    ]) {
      const denied = await call("PATCH", `/accounts/${id}`, { ...extra });
      expect(denied.status, JSON.stringify(extra)).toBe(400);
      expect(denied.json.error.code).toBe("validation_failed");
    }
    const after = await call("GET", `/accounts/${id}`);
    expect(after.json).toMatchObject(source);
  });

  it("gibt in Vorlagen und Kontoantworten weder Befehl noch Zugangsdaten aus und hält den Host-Schutz ein", async () => {
    const listed = await call("GET", "/credential-sources");
    expect(listed.status).toBe(200);
    for (const template of listed.json.data) {
      expect(Object.keys(template).sort()).toEqual(["description", "id", "name", "readme"]);
      expect(template).not.toHaveProperty("command");
      expect(template).not.toHaveProperty("env");
      expect(template).not.toHaveProperty("fields");
    }
    const spec = (await call("GET", "/openapi.json")).json;
    for (const name of ["AccountCreate", "AccountUpdate"]) {
      const schema = JSON.stringify(spec.components.schemas[name]);
      expect(schema).not.toContain('"command"');
      expect(schema).not.toContain("credentialCommand");
      expect(schema).toContain("credentialRef");
    }
    const foreignHost = await app.app.request("http://evil.example/api/v1/credential-sources", {
      headers: { host: "evil.example" },
    });
    expect(foreignHost.status).toBe(403);
    const foreignOrigin = await call("GET", "/credential-sources", undefined, {
      origin: "http://evil.example",
    });
    expect(foreignOrigin.status).toBe(403);
  });

  it("speichert bei einer Quelle keine login.*-Geheimnisse, auch wenn sie mitgeschickt werden", async () => {
    const created = await call("POST", "/accounts", {
      ...source,
      name: "Mit Geheimnis",
      secrets: {
        "login.username": "SECRET-USER-X",
        "login.password": "SECRET-PASS-X",
        "login.totp": "SECRET-TOTP-X",
      },
    });
    expect(created.status).toBe(201);
    expect(created.json.secretNames).toEqual([]);
    expectNoSecrets(created);
    expect(await secretsInDb(created.json.id)).toEqual({});

    const detail = await call("GET", `/accounts/${created.json.id}`);
    expect(detail.json.secretNames).toEqual([]);
    expectNoSecrets(detail);

    const patched = await call("PATCH", `/accounts/${created.json.id}`, {
      credentialMode: "source",
      secrets: { "login.username": "SECRET-USER-X", "login.password": "SECRET-PASS-X" },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.secretNames).toEqual([]);
    expectNoSecrets(patched);
    expect(await secretsInDb(created.json.id)).toEqual({});
  });

  it("löscht beim Umstellen stored→source die login.*-Werte aus dem Chiffrat und lässt sie bei source→stored nicht wieder auferstehen", async () => {
    const created = await call("POST", "/accounts", {
      recipeId: "github",
      name: "Umstellung",
      secrets: {
        "login.username": "SECRET-STORE-USER",
        "login.password": "SECRET-STORED-PASS",
        "login.totp": "JBSWY3DPEHPK3PXP",
      },
    });
    expect(created.status).toBe(201);
    expect(created.json.secretNames.sort()).toEqual([
      "login.password",
      "login.totp",
      "login.username",
    ]);
    expect(Object.keys(await secretsInDb(created.json.id)).sort()).toEqual([
      "login.password",
      "login.totp",
      "login.username",
    ]);

    const toSource = await call("PATCH", `/accounts/${created.json.id}`, {
      credentialMode: "source",
      credentialTemplate: "agent-access",
      credentialRef: "example.com",
      secrets: { "login.username": "SECRET-USER-X", "login.password": "SECRET-PASS-X" },
    });
    expect(toSource.status).toBe(200);
    expect(toSource.json).toMatchObject({
      credentialMode: "source",
      credentialTemplate: "agent-access",
      credentialRef: "example.com",
      secretNames: [],
    });
    expectNoSecrets(toSource);
    expect(await secretsInDb(created.json.id)).toEqual({});

    const backToStored = await call("PATCH", `/accounts/${created.json.id}`, {
      credentialMode: "stored",
    });
    expect(backToStored.status).toBe(200);
    expect(backToStored.json).toMatchObject({
      credentialMode: "stored",
      credentialTemplate: null,
      credentialRef: null,
      secretNames: [],
    });
    expectNoSecrets(backToStored);
    expect(await secretsInDb(created.json.id)).toEqual({});

    // Erst neu eingegebene Zugangsdaten landen wieder gespeichert
    const newStored = await call("PATCH", `/accounts/${created.json.id}`, {
      secrets: { "login.username": "neu@example.invalid", "login.password": "neu-pass" },
    });
    expect(newStored.status).toBe(200);
    expect(newStored.json.secretNames.sort()).toEqual(["login.password", "login.username"]);
  });

  it("führt die Quelle nur beim Abruf aus und überträgt keine Werte in Antworten, Protokoll oder Datenbank", async () => {
    const t = await testDir("security-186-dienst");
    let closeDb = () => {};
    let service: Service | undefined;
    try {
      const bin = join(t.dir, "bin");
      await mkdir(bin, { recursive: true });
      const argsFile = join(t.dir, "args.json");
      const program = join(bin, "bw");
      await writeFile(
        program,
        `#!${process.execPath}\nawait Bun.write(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));\nconsole.log(JSON.stringify({ login: { username: "SECRET-USER-X", password: "SECRET-PASS-X", totp: "SECRET-TOTP-X" } }));\n`,
        { mode: 0o755 },
      );
      await chmod(program, 0o755);
      const calls: { username: string; password: string }[] = [];
      const notifications: string[] = [];
      const seenSecrets: string[] = [];
      const recipe = defineBrowserRecipe({
        id: "quelle-sec-de",
        name: "Quelle Sec",
        version: "1.0.0",
        loginUrl: "https://example.invalid/login",
        hosts: ["github.com"],
        async isLoggedIn() {
          return false;
        },
        async login(ctx, credentials) {
          calls.push({ username: credentials.username, password: credentials.password });
          seenSecrets.push(JSON.stringify(ctx.secrets));
          if (ctx.hasTotp) ctx.totp();
        },
        async listInvoices() {
          return [];
        },
        async download() {
          throw new Error("nicht gebraucht");
        },
      });
      const db = openDb(join(t.dir, "abgeholt.db"));
      closeDb = () => db.$client.close();
      const template = parseCredentialSourceTemplate(
        "bw",
        JSON.stringify({
          name: "Beispiel",
          command: ["bw", "get", "item", "{{ref}}"],
          fields: {
            username: "login.username",
            password: "login.password",
            totp: "login.totp",
          },
        }),
        null,
      );
      service = createService({
        db,
        dataDir: t.dir,
        recipes: new Map([["quelle-sec-de", { recipe, readme: null }]]),
        cipher: await loadCipher(t.dir),
        credentialSources: [template],
        credentialSourceEnv: {
          PATH: `${bin}:/usr/bin:/bin`,
          HOME: "/tmp/abgeholt-test-home",
          SECRET_ENV: "darf-nicht-raus",
        },
        credentialSourceTimeoutMs: 2000,
        credentialSourceMaxOutputBytes: 100_000,
        notify: (_title, text) => notifications.push(text),
      });
      const account = await service.createAccount({
        recipeId: "quelle-sec-de",
        name: "Quelle",
        credentialMode: "source",
        credentialTemplate: "bw",
        credentialRef: "Eintrag:123",
      });
      const run = await service.startRun(account.id, { since: "2026-01-01" });
      await service.idle();
      // Der ungültige TOTP-Wert aus der Quelle scheitert mit fester Meldung, nicht mit dem Wert
      expect(calls).toEqual([{ username: "SECRET-USER-X", password: "SECRET-PASS-X" }]);
      // Nur der gespeicherte Verweis geht an das Programm, nicht die hosts des Rezepts
      expect(JSON.parse(await readFile(argsFile, "utf8"))).toEqual(["get", "item", "Eintrag:123"]);
      expect(await readFile(argsFile, "utf8")).not.toContain("github.com");
      // Die Zugangsdaten laufen nur über credentials, nicht über die Rezept-Geheimnisse
      expect(seenSecrets).toEqual(["{}"]);
      const finished = service.getRun(run.id);
      expect(finished.status).toBe("login_required");
      expect(finished.errors).toHaveLength(1);
      expectNoSecrets(finished);
      expectNoSecrets(notifications);
      const detail = await service.getAccount(account.id);
      expectNoSecrets(detail);
      expect(detail.secretNames).toEqual([]);
      const dump = JSON.stringify(
        db.$client
          .query(
            "SELECT (SELECT json_group_array(json_object('id', id, 'secrets_ciphertext', secrets_ciphertext, 'credential_mode', credential_mode, 'credential_template', credential_template, 'credential_ref', credential_ref)) FROM accounts) AS accounts, (SELECT json_group_array(json_object('id', id, 'status', status, 'log', log, 'errors', errors)) FROM runs) AS runs",
          )
          .get(),
      );
      expectNoSecrets(dump);
    } finally {
      await service?.idle();
      closeDb();
      await t.cleanup();
    }
  });
});
