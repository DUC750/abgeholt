/**
 * Zugangsdaten zur Laufzeit: Programm ohne Shell starten, Argumente wörtlich, schmale Umgebung, Zeitlimit,
 * Ausgabegrenze, Fehler ohne Zugangsdaten; im Dienst landen die Felder nur beim Login, nie in DB, Protokoll oder
 * Antwort. Die Fake-Programme sind synthetische Skripte in einem Testordner.
 */
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineBrowserRecipe } from "../src/recipe/contract.ts";
import { parseCredentialSourceTemplate } from "../src/server/credential-sources.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import {
  DEFAULT_CREDENTIAL_TIMEOUT_MS,
  resolveCredentialSource,
} from "../src/server/service/credential-sources.ts";
import { createService, type Service } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";

/** Schreibt ein ausführbares Fake-Programm mit Bun als Interpreter und absoluten Pfaden im Skript. */
async function fakeBin(dir: string, name: string, body: string) {
  const folder = join(dir, "bin");
  await mkdir(folder, { recursive: true });
  const file = join(folder, name);
  await writeFile(file, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
  await chmod(file, 0o755);
  return folder;
}

const template = (command: string[], extra: Record<string, unknown> = {}) =>
  parseCredentialSourceTemplate(
    "bw",
    JSON.stringify({
      name: "Beispiel",
      command,
      fields: {
        username: "login.username",
        password: "login.password",
        totp: "login.totp",
      },
      ...extra,
    }),
    null,
  );

const envFor = (bin: string, extra: Record<string, string | undefined> = {}) => ({
  PATH: `${bin}:/usr/bin:/bin`,
  HOME: "/tmp/abgeholt-test-home",
  SECRET_FROM_ABGEHOLT: "darf-nicht-raus",
  ...extra,
});

describe("Zugangsdaten-Programm ohne Shell", () => {
  let dir: string;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const t = await testDir("credential-source-runtime");
    dir = t.dir;
    cleanup = t.cleanup;
  });

  afterEach(async () => {
    await cleanup();
  });

  it("übergibt den Verweis als eigenes Argument und interpretiert keine Shell-Zeichen", async () => {
    const argsFile = join(dir, "args.json");
    const marker = join(dir, "shell-gelaufen");
    const bin = await fakeBin(
      dir,
      "bw",
      `
        await Bun.write(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));
        console.log(JSON.stringify({ login: { username: "u", password: "p", totp: "t" } }));
      `,
    );
    const t = template(["bw", "get", "item", `$(touch ${marker})`, "{{ref}}"]);
    const resolved = await resolveCredentialSource(t, "example.com", { env: envFor(bin) });
    expect(resolved).toEqual({ username: "u", password: "p", totpSecret: "t" });
    expect(JSON.parse(await readFile(argsFile, "utf8"))).toEqual([
      "get",
      "item",
      `$(touch ${marker})`,
      "example.com",
    ]);
    expect(await Bun.file(marker).exists()).toBe(false);
  });

  it("gibt dem Programm nur PATH, HOME und die in der Vorlage genannten Variablen", async () => {
    const envFile = join(dir, "env.json");
    const bin = await fakeBin(
      dir,
      "bw",
      `
        await Bun.write(${JSON.stringify(envFile)}, JSON.stringify(Object.keys(process.env).sort()));
        console.log(JSON.stringify({ login: { username: "u", password: "p" } }));
      `,
    );
    const t = template(["bw", "get", "item", "{{ref}}"], { env: ["BW_SESSION"] });
    await resolveCredentialSource(t, "example.com", {
      env: envFor(bin, { BW_SESSION: "sitzung", ABGEHOLT_DATA: "/geheim" }),
    });
    expect(JSON.parse(await readFile(envFile, "utf8"))).toEqual(["BW_SESSION", "HOME", "PATH"]);
  });

  it("nutzt JSON-Pfade und das Erfolgsfeld der Vorlage", async () => {
    const bin = await fakeBin(
      dir,
      "aac",
      `
        console.log(JSON.stringify({
          success: true,
          credential: { username: "agent-user", password: "agent-password", totp: null },
        }));
      `,
    );
    const t = template(["aac", "connect", "--domain", "{{ref}}", "--output", "json"], {
      fields: {
        username: "credential.username",
        password: "credential.password",
        totp: "credential.totp",
      },
      success: "success",
    });
    expect(await resolveCredentialSource(t, "example.com", { env: envFor(bin) })).toEqual({
      username: "agent-user",
      password: "agent-password",
    });
  });

  it("weist ein falsches Erfolgsfeld und fehlende Felder ab, ohne Werte zu nennen", async () => {
    const bin = await fakeBin(
      dir,
      "bw",
      `console.log(JSON.stringify({ success: false, login: { username: "geheim-user", password: "geheim-pw" } }));`,
    );
    const t = template(["bw", "get", "item", "{{ref}}"], { success: "success" });
    const failed = await resolveCredentialSource(t, "example.com", { env: envFor(bin) }).catch(
      (error: unknown) => error,
    );
    expect(failed).toMatchObject({ messageCode: "credential_source_invalid_output" });
    expect(String(failed)).not.toContain("geheim-user");
    expect(String(failed)).not.toContain("geheim-pw");

    const binMissing = await fakeBin(
      dir,
      "bw",
      `console.log(JSON.stringify({ login: { username: "geheim-user" } }));`,
    );
    const missing = await resolveCredentialSource(
      template(["bw", "get", "item", "{{ref}}"]),
      "example.com",
      { env: envFor(binMissing) },
    ).catch((error: unknown) => error);
    expect(missing).toMatchObject({ messageCode: "credential_source_invalid_output" });
    expect(String(missing)).not.toContain("geheim-user");
  });

  it("beendet das Programm nach dem Zeitlimit", async () => {
    const bin = await fakeBin(
      dir,
      "bw",
      `
        console.log("start");
        await Bun.sleep(5000);
      `,
    );
    const started = performance.now();
    const error = await resolveCredentialSource(
      template(["bw", "get", "item", "{{ref}}"]),
      "example.com",
      { env: envFor(bin), timeoutMs: 100 },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      messageCode: "credential_source_timeout",
      message: "Zeitlimit der Zugangsdaten-Quelle überschritten",
    });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(DEFAULT_CREDENTIAL_TIMEOUT_MS).toBe(10_000);
  });

  it("nimmt das Zeitlimit der Vorlage statt des allgemeinen", async () => {
    const bin = await fakeBin(dir, "bw", `await Bun.sleep(5000);`);
    const started = performance.now();
    const error = await resolveCredentialSource(
      template(["bw", "get", "item", "{{ref}}"], { timeoutMs: 1000 }),
      "example.com",
      { env: envFor(bin) },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ messageCode: "credential_source_timeout" });
    expect(performance.now() - started).toBeLessThan(4000);
  });

  it("weist zu große Ausgabe ab", async () => {
    const bin = await fakeBin(dir, "bw", `process.stdout.write("x".repeat(5000));`);
    const error = await resolveCredentialSource(
      template(["bw", "get", "item", "{{ref}}"]),
      "example.com",
      { env: envFor(bin), maxOutputBytes: 200 },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      messageCode: "credential_source_output_limit",
      message: "Ausgabe der Zugangsdaten-Quelle ist zu groß",
    });
  });

  it("nennt in Fehlern keine Zugangsdaten aus Ausgabe oder Fehlerstrom", async () => {
    const bin = await fakeBin(
      dir,
      "bw",
      `
        console.log(JSON.stringify({ login: { username: "geheim-user", password: "geheim-pw" } }));
        console.error("geheim-pw im Fehlerstrom");
        process.exit(1);
      `,
    );
    const error = await resolveCredentialSource(
      template(["bw", "get", "item", "{{ref}}"]),
      "example.com",
      { env: envFor(bin) },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      messageCode: "credential_source_failed",
      message: "Zugangsdaten-Programm ist gescheitert",
    });
    expect(JSON.stringify(error)).not.toContain("geheim-user");
    expect(JSON.stringify(error)).not.toContain("geheim-pw");

    const invalidJson = await fakeBin(dir, "bw", `console.log("geheim-pw kaputt");`);
    const invalid = await resolveCredentialSource(
      template(["bw", "get", "item", "{{ref}}"]),
      "example.com",
      { env: envFor(invalidJson) },
    ).catch((caught: unknown) => caught);
    expect(invalid).toMatchObject({ messageCode: "credential_source_invalid_output" });
    expect(JSON.stringify(invalid)).not.toContain("geheim-pw");
  });

  it("prüft den Verweis auch beim Aufruf der Vorlage", async () => {
    const bin = await fakeBin(dir, "bw", `console.log("{}");`);
    for (const ref of ["-dom", "--version", "a".repeat(201)]) {
      await expect(
        resolveCredentialSource(template(["bw", "get", "item", "{{ref}}"]), ref, {
          env: envFor(bin),
        }),
      ).rejects.toMatchObject({ messageCode: "credential_ref_invalid" });
    }
  });
});

describe("Zugangsdaten aus einer Quelle im Dienst", () => {
  let service: Service;
  let cleanup: () => Promise<void>;
  let close: () => void;
  let db: ReturnType<typeof openDb>;
  let dir: string;
  let binDir: string;
  let calls: { username: string; password: string; hasTotp: boolean; code: string | null }[];

  const recipe = defineBrowserRecipe({
    id: "quelle-de",
    name: "Quelle",
    version: "1.0.0",
    loginUrl: "https://example.invalid/login",
    hosts: ["example.com"],
    async isLoggedIn({ page }) {
      return calls.length > 0 || (await page.title()) === "nie";
    },
    async login({ hasTotp, totp }, credentials) {
      calls.push({
        username: credentials.username,
        password: credentials.password,
        hasTotp,
        code: hasTotp ? totp() : null,
      });
    },
    async listInvoices() {
      return [];
    },
    async download() {
      throw new Error("nicht gebraucht");
    },
  });

  beforeEach(async () => {
    const t = await testDir("credential-source-service");
    cleanup = t.cleanup;
    dir = t.dir;
    calls = [];
    const bin = await fakeBin(
      t.dir,
      "bw",
      `
        const args = process.argv.slice(2);
        await Bun.write(${JSON.stringify(join(t.dir, "args.json"))}, JSON.stringify(args));
        await Bun.write(${JSON.stringify(join(t.dir, "env.json"))}, JSON.stringify(Object.keys(process.env).sort()));
        console.log(JSON.stringify({
          login: {
            username: "quelle-user@example.invalid",
            password: "s3cr3t-from-source",
            totp: "JBSWY3DPEHPK3PXP",
          },
        }));
      `,
    );
    binDir = bin;
    db = openDb(join(t.dir, "abgeholt.db"));
    close = () => db.$client.close();
    service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["quelle-de", { recipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      credentialSources: [template(["bw", "get", "item", "{{ref}}"], { env: ["BW_SESSION"] })],
      credentialSourceEnv: envFor(bin, { BW_SESSION: "sitzung" }),
      credentialSourceTimeoutMs: 2000,
      credentialSourceMaxOutputBytes: 100_000,
    });
  });

  afterEach(async () => {
    await service.idle();
    close();
    await cleanup();
  });

  it("reicht Benutzername, Passwort und TOTP nur an login() und speichert nur den Verweis", async () => {
    const account = await service.createAccount({
      recipeId: "quelle-de",
      name: "Quelle",
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
    });
    expect(account).toMatchObject({
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
      secretNames: [],
    });

    const run = await service.startRun(account.id, { since: "2026-01-01" });
    await service.idle();
    const finished = service.getRun(run.id);
    expect(finished).toMatchObject({ status: "ok", errors: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      username: "quelle-user@example.invalid",
      password: "s3cr3t-from-source",
      hasTotp: true,
    });
    expect(calls[0]?.code).toMatch(/^\d{6}$/);

    expect(JSON.parse(await readFile(join(dir, "args.json"), "utf8"))).toEqual([
      "get",
      "item",
      "example.com",
    ]);
    expect(JSON.parse(await readFile(join(dir, "env.json"), "utf8"))).toEqual([
      "BW_SESSION",
      "HOME",
      "PATH",
    ]);

    const accountDump = JSON.stringify(db.$client.query("SELECT * FROM accounts").all());
    const runDump = JSON.stringify(db.$client.query("SELECT * FROM runs").all());
    for (const dump of [
      JSON.stringify(finished),
      JSON.stringify(accountDump),
      JSON.stringify(runDump),
    ]) {
      expect(dump).not.toContain("quelle-user@example.invalid");
      expect(dump).not.toContain("s3cr3t-from-source");
      expect(dump).not.toContain("JBSWY3DPEHPK3PXP");
    }
  });

  it("lässt die Anmeldung scheitern, wenn die Quelle nicht liefert, und meldet keine Werte", async () => {
    const account = await service.createAccount({
      recipeId: "quelle-de",
      name: "Quelle",
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
    });
    await writeFile(
      join(binDir, "bw"),
      `#!${process.execPath}\nconsole.log("s3cr3t-in-fehlerausgabe kaputt");\n`,
      { mode: 0o755 },
    );
    await chmod(join(binDir, "bw"), 0o755);
    const run = await service.startRun(account.id, { since: "2026-01-01" });
    await service.idle();
    const failed = service.getRun(run.id);
    // Issue #65, Regel 3: der Schritt Anmelden scheitert, das Login-Fenster bleibt als Ausweg
    expect(failed.status).toBe("login_required");
    expect(failed.errors[0]).toMatchObject({ step: "Anmelden" });
    expect(failed.errors[0]?.message).toContain("kein gültiges JSON");
    expect(JSON.stringify(failed)).not.toContain("s3cr3t-in-fehlerausgabe");
  });
});

describe("Zugangsdaten-Quelle nur, wenn ein Login nötig ist", () => {
  let cleanup: () => Promise<void>;
  let close: () => void;

  afterEach(async () => {
    close();
    await cleanup();
  });

  // Beschluss in Issue #65: „Abgeholt startet das Programm direkt vor login()“. Ist die gespeicherte Sitzung noch
  // gültig, braucht der Abruf keine Zugangsdaten; ein gesperrter Tresor darf ihn dann nicht scheitern lassen.
  it("startet das Programm nicht und scheitert nicht, wenn die Sitzung noch gilt", async () => {
    const t = await testDir("credential-source-session");
    cleanup = t.cleanup;
    const marker = join(t.dir, "programm-gestartet");
    const bin = await fakeBin(
      t.dir,
      "bw",
      `
        await Bun.write(${JSON.stringify(marker)}, "ja");
        process.exit(1);
      `,
    );
    const recipe = defineBrowserRecipe({
      id: "sitzung-de",
      name: "Sitzung",
      version: "1.0.0",
      loginUrl: "https://example.invalid/login",
      hosts: ["example.com"],
      async isLoggedIn() {
        return true;
      },
      async login() {
        throw new Error("Login darf nicht nötig sein");
      },
      async listInvoices() {
        return [];
      },
      async download() {
        throw new Error("nicht gebraucht");
      },
    });
    const db = openDb(join(t.dir, "abgeholt.db"));
    close = () => db.$client.close();
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["sitzung-de", { recipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      credentialSources: [template(["bw", "get", "item", "{{ref}}"])],
      credentialSourceEnv: envFor(bin),
      credentialSourceTimeoutMs: 2000,
    });
    const account = await service.createAccount({
      recipeId: "sitzung-de",
      name: "Sitzung",
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
    });
    const run = await service.startRun(account.id, { since: "2026-01-01" });
    await service.idle();
    expect(service.getRun(run.id)).toMatchObject({ status: "ok", errors: [] });
    expect(existsSync(marker)).toBe(false);
  });

  // Beschluss in Issue #65, Regel 3: „Scheitert das Programm …, scheitert der Schritt ‚Anmelden‘ mit verständlicher
  // Meldung; das Login-Fenster bleibt als Ausweg.“ Wie ein gescheiterter login(): Anmeldung nötig, Schritt Anmelden.
  it("lässt bei nötigem Login den Schritt Anmelden scheitern und bietet das Login-Fenster an", async () => {
    const t = await testDir("credential-source-login");
    cleanup = t.cleanup;
    const bin = await fakeBin(t.dir, "bw", "process.exit(1);");
    const recipe = defineBrowserRecipe({
      id: "login-de",
      name: "Login",
      version: "1.0.0",
      loginUrl: "https://example.invalid/login",
      hosts: ["example.com"],
      async isLoggedIn() {
        return false;
      },
      async login() {
        throw new Error("ohne Zugangsdaten nicht erreichbar");
      },
      async listInvoices() {
        return [];
      },
      async download() {
        throw new Error("nicht gebraucht");
      },
    });
    const db = openDb(join(t.dir, "abgeholt.db"));
    close = () => db.$client.close();
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["login-de", { recipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      credentialSources: [template(["bw", "get", "item", "{{ref}}"])],
      credentialSourceEnv: envFor(bin),
      credentialSourceTimeoutMs: 2000,
    });
    const account = await service.createAccount({
      recipeId: "login-de",
      name: "Login",
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
    });
    const run = await service.startRun(account.id, { since: "2026-01-01" });
    await service.idle();
    expect(service.getRun(run.id)).toMatchObject({
      status: "login_required",
      errors: [{ step: "Anmelden", message: "Zugangsdaten-Programm ist gescheitert" }],
    });
  });
});
