/**
 * Anmeldeweg am Konto über Dienst und API (#143, #144): Rezepte nennen ihre Wege, das Konto merkt sich die Wahl, und
 * ein Code-Weg nimmt auch eine Quelle ohne Passwort. Das Programm der Quelle ist ein Skript im Testordner.
 */
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type BrowserRecipe,
  type Credentials,
  defineBrowserRecipe,
} from "../src/recipe/contract.ts";
import { createApp } from "../src/server/app.ts";
import { parseCredentialSourceTemplate } from "../src/server/credential-sources.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";

describe("Anmeldeweg am Konto", () => {
  let service: Service;
  let calls: Credentials[];
  /** Das Rezept im Dienst; ein Test ändert seine Wege, wie es eine neue Fassung täte */
  let recipe: BrowserRecipe;
  let close: () => void;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const t = await testDir("login-methods-service");
    cleanup = t.cleanup;
    calls = [];
    recipe = defineBrowserRecipe({
      id: "wege-de",
      name: "Wege",
      version: "1.0.0",
      loginUrl: "https://abgeholt.invalid/login",
      loginMethods: { password: "auto", "email-code": "auto", google: "window" },
      isLoggedIn: async () => calls.length > 0,
      login: async (_ctx, credentials) => {
        calls.push(credentials);
      },
      listInvoices: async () => [],
      download: async () => ({ bytes: new Uint8Array() }),
    });
    const bin = join(t.dir, "bin");
    await mkdir(bin);
    // Ein Eintrag ohne Passwort, wie ihn Bitwarden bei einer Anmeldung nur mit Code liefert
    await writeFile(
      join(bin, "bw"),
      `#!${process.execPath}\nconsole.log(JSON.stringify({ login: { username: "quelle", password: null } }));\n`,
    );
    await chmod(join(bin, "bw"), 0o755);
    const db = openDb(join(t.dir, "test.db"));
    close = () => db.$client.close();
    service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["wege-de", { recipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      credentialSources: [
        parseCredentialSourceTemplate(
          "bw",
          JSON.stringify({
            name: "Beispiel",
            command: ["bw", "get", "item", "{{ref}}"],
            fields: { username: "login.username", password: "login.password" },
          }),
          null,
        ),
      ],
      credentialSourceEnv: { PATH: `${bin}:/usr/bin:/bin`, HOME: t.dir },
    });
  });

  afterEach(async () => {
    await service.idle();
    close();
    await cleanup();
  });

  const fetchOnce = async (id: string) => {
    const run = await service.startRun(id, { since: "2026-01-01" });
    await service.idle();
    return service.getRun(run.id);
  };

  it("merkt sich die Wahl, meldet mit Code ohne Passwort an und behält gespeicherte Passwörter beim Wechsel", async () => {
    const account = await service.createAccount({
      recipeId: "wege-de",
      name: "Wege",
      secrets: { "login.username": "u", "login.password": "p" },
    });
    expect(account.loginMethod).toBeNull();
    const changed = await service.updateAccount(account.id, { loginMethod: "email-code" });
    expect(changed.loginMethod).toBe("email-code");
    expect(changed.secretNames).toContain("login.password");
    expect((await fetchOnce(account.id)).status).toBe("ok");
    expect(calls).toEqual([{ method: "email-code", username: "u", password: "" }]);
    // Eine Änderung ohne loginMethod lässt die Wahl stehen
    const renamed = await service.updateAccount(account.id, { name: "Neu" });
    expect(renamed.loginMethod).toBe("email-code");
  });

  it("nimmt für einen Code-Weg eine Quelle ohne Passwort, für das Passwort nicht", async () => {
    const source = {
      recipeId: "wege-de",
      name: "Quelle",
      credentialMode: "source" as const,
      credentialTemplate: "bw",
      credentialRef: "example.com",
    };
    const withPassword = await service.createAccount({ ...source, loginMethod: "password" });
    expect(await fetchOnce(withPassword.id)).toMatchObject({
      status: "login_required",
      errors: [{ step: "Anmelden" }],
    });
    const withCode = await service.createAccount({ ...source, loginMethod: "email-code" });
    expect((await fetchOnce(withCode.id)).status).toBe("ok");
    expect(calls).toEqual([{ method: "email-code", username: "quelle", password: "" }]);
  });

  it("bleibt speicherbar, wenn das Rezept nur noch Wege im Login-Fenster hat, die Quelle bleibt unberührt", async () => {
    const account = await service.createAccount({
      recipeId: "wege-de",
      name: "Quelle",
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
      loginMethod: "password",
    });
    recipe.loginMethods = { google: "window" };
    const changed = await service.updateAccount(account.id, { name: "Neu", loginMethod: "google" });
    expect(changed).toMatchObject({
      name: "Neu",
      loginMethod: "google",
      credentialMode: "source",
      credentialTemplate: "bw",
      credentialRef: "example.com",
    });
  });

  it("vergisst die Wahl mit null, etwa wenn das Rezept keine Wege mehr nennt", async () => {
    const account = await service.createAccount({
      recipeId: "wege-de",
      name: "Wege",
      loginMethod: "google",
    });
    recipe.loginMethods = undefined;
    recipe.login = undefined;
    const changed = await service.updateAccount(account.id, { loginMethod: null });
    expect(changed.loginMethod).toBeNull();
  });

  it("weist einen Weg ab, den das Rezept nicht anbietet", async () => {
    await expect(
      service.createAccount({ recipeId: "wege-de", name: "Wege", loginMethod: "apple" }),
    ).rejects.toMatchObject({ status: 400, messageCode: "login_method_not_offered" });
  });
});

describe("REST: Anmeldewege", () => {
  it("nennt die Wege je Rezept und weist unbekannte am Konto ab", async () => {
    const t = await testDir("login-methods-api");
    const app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
    try {
      const recipes = (await (
        await app.app.request("http://localhost/api/v1/recipes", { headers: { host: "localhost" } })
      ).json()) as { data: { id: string }[] };
      const find = (id: string) => recipes.data.find((r) => r.id === id);
      expect(find("github")).toMatchObject({
        autoLogin: true,
        loginMethods: [{ method: "password", mode: "auto" }],
        defaultLoginMethod: "password",
      });
      expect(find("claude")).toMatchObject({
        autoLogin: false,
        loginMethods: [],
        defaultLoginMethod: null,
      });
      const denied = await app.app.request("http://localhost/api/v1/accounts", {
        method: "POST",
        headers: { host: "localhost", "content-type": "application/json" },
        body: JSON.stringify({ recipeId: "github", name: "GitHub", loginMethod: "fax" }),
      });
      expect(denied.status).toBe(400);
    } finally {
      await app.close();
      await t.cleanup();
    }
  });
});
