/**
 * Anmeldewege (#143, #144): welche ein Rezept anbietet, welchen ein Konto geht und wann der automatische Login
 * startet. Die Abrufe laufen mit echtem Chromium, ohne Portal.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type BrowserRecipe,
  type Credentials,
  defineApiRecipe,
  defineBrowserRecipe,
} from "../src/recipe/contract.ts";
import { type ExecuteOptions, executeRecipe } from "../src/recipe/execute.ts";
import { loadRecipes } from "../src/recipe/loader.ts";
import {
  accountLoginMethod,
  defaultLoginMethod,
  offeredLoginMethods,
} from "../src/recipe/login-methods.ts";
import { inLoginFlow } from "../src/recipe/login-window.ts";
import { testDir } from "./helpers.ts";

const TOTP_SECRET = "JBSWY3DPEHPK3PXP";

/** Rezept, das nach `login` angemeldet ist und sich merkt, was es bekam */
function portal(loginMethods?: BrowserRecipe["loginMethods"], withLogin = true) {
  const calls: (Credentials & { hasTotp: boolean })[] = [];
  const recipe = defineBrowserRecipe({
    id: "wege-de",
    name: "Wege",
    version: "1.0.0",
    loginUrl: "https://abgeholt.invalid/login",
    loginMethods,
    isLoggedIn: async () => calls.length > 0,
    login: withLogin
      ? async (ctx, credentials) => {
          calls.push({ ...credentials, hasTotp: ctx.hasTotp });
        }
      : undefined,
    listInvoices: async () => [],
    download: async () => ({ bytes: new Uint8Array() }),
  });
  return { recipe, calls };
}

const execute = (recipe: BrowserRecipe, options: Partial<ExecuteOptions>) =>
  executeRecipe({
    recipe,
    secrets: {},
    since: "2026-01-01",
    isKnown: () => false,
    onInvoice: async () => {},
    ...options,
  });

const all = {
  google: "window",
  "email-code": "auto",
  password: "auto",
  passkey: "window",
} as const;

describe("Angebotene Wege", () => {
  it("folgen der Angabe des Rezepts, in dessen Reihenfolge", () => {
    expect(offeredLoginMethods(portal(all).recipe)).toEqual([
      { method: "google", mode: "window" },
      { method: "email-code", mode: "auto" },
      { method: "password", mode: "auto" },
      { method: "passkey", mode: "window" },
    ]);
  });

  it("sind ohne Angabe das Passwort, wenn das Rezept login hat, sonst keine", () => {
    expect(offeredLoginMethods(portal().recipe)).toEqual([{ method: "password", mode: "auto" }]);
    expect(offeredLoginMethods(portal(undefined, false).recipe)).toEqual([]);
    const api = defineApiRecipe({
      id: "api",
      name: "API",
      version: "1.0.0",
      listInvoices: async () => [],
      download: async () => ({ bytes: new Uint8Array() }),
    });
    expect(offeredLoginMethods(api)).toEqual([]);
  });

  it("ohne Wahl am Konto gilt das automatische Passwort, sonst der erste automatische Weg, sonst der erste", () => {
    const chosen = (methods: BrowserRecipe["loginMethods"]) =>
      defaultLoginMethod(offeredLoginMethods(portal(methods).recipe))?.method;
    expect(chosen(all)).toBe("password");
    expect(chosen({ password: "window", google: "window", "sms-code": "auto" })).toBe("sms-code");
    expect(chosen({ google: "window", apple: "window" })).toBe("google");
  });

  it("ein gewählter Weg, den es nicht mehr gibt, wird nicht still durch einen anderen ersetzt", () => {
    expect(accountLoginMethod(portal(all).recipe, "apple")).toEqual({
      mode: "gone",
      method: "apple",
    });
  });
});

describe("Automatischer Login", () => {
  it("startet mit Code per E-Mail ohne Passwort", async () => {
    const { recipe, calls } = portal(all);
    const result = await execute(recipe, {
      loginMethod: "email-code",
      credentials: { username: "ich@example.com", password: "" },
    });
    expect(result.status).toBe("ok");
    expect(calls).toEqual([
      { method: "email-code", username: "ich@example.com", password: "", hasTotp: false },
    ]);
  });

  it("gibt einem Code-Weg kein Passwort und kein TOTP, das vom früheren Weg noch am Konto liegt", async () => {
    const { recipe, calls } = portal(all);
    await execute(recipe, {
      loginMethod: "email-code",
      credentials: { username: "u", password: "alt", totpSecret: TOTP_SECRET },
    });
    expect(calls).toEqual([{ method: "email-code", username: "u", password: "", hasTotp: false }]);
  });

  it("zeigt TOTP auf einem Code-Weg auch isLoggedIn und listInvoices nicht", async () => {
    const seen: boolean[] = [];
    const { recipe } = portal(all);
    const watching: BrowserRecipe = {
      ...recipe,
      isLoggedIn: async (ctx) => {
        seen.push(ctx.hasTotp);
        return true;
      },
      listInvoices: async (ctx) => {
        seen.push(ctx.hasTotp);
        return [];
      },
    };
    const credentials = { username: "u", password: "p", totpSecret: TOTP_SECRET };
    await execute(watching, { loginMethod: "email-code", credentials });
    await execute(watching, { loginMethod: "google", credentials });
    expect(seen).toEqual([false, false, false, false]);
  });

  it("übergibt beim Passwort den Weg, das Passwort und TOTP, auch ohne Wahl am Konto", async () => {
    const { recipe, calls } = portal(all);
    await execute(recipe, {
      credentials: { username: "u", password: "p", totpSecret: TOTP_SECRET },
    });
    expect(calls).toEqual([{ method: "password", username: "u", password: "p", hasTotp: true }]);
  });

  it("startet ohne Angabe des Rezepts nur mit Benutzer und Passwort, wie bisher", async () => {
    const without = portal();
    const missing = await execute(without.recipe, { credentials: { username: "u", password: "" } });
    expect(missing).toMatchObject({ status: "login_required", errors: [] });
    expect(without.calls).toEqual([]);

    const complete = portal();
    await execute(complete.recipe, { credentials: { username: "u", password: "p" } });
    expect(complete.calls).toHaveLength(1);
  });

  it("startet bei einer Fremd-Anmeldung nie, auch wenn Zugangsdaten am Konto liegen", async () => {
    const { recipe, calls } = portal(all);
    const result = await execute(recipe, {
      loginMethod: "google",
      credentials: { username: "u", password: "p" },
    });
    expect(result).toMatchObject({ status: "login_required", errors: [] });
    expect(calls).toEqual([]);
  });

  it("endet mit „Anmeldung nötig“ und einem Hinweis, wenn das Rezept den gewählten Weg nicht mehr anbietet", async () => {
    const { recipe, calls } = portal({ password: "auto" });
    const result = await execute(recipe, {
      loginMethod: "email-code",
      credentials: { username: "u", password: "p" },
    });
    expect(result.status).toBe("login_required");
    expect(result.errors[0]).toMatchObject({
      step: "Anmelden",
      message: expect.stringContaining("„email-code“ nicht mehr an"),
    });
    expect(calls).toEqual([]);
  });
});

describe("Laden", () => {
  it("weist unbekannte Wege, automatische Fremd-Anmeldungen und „auto“ ohne login ab", async () => {
    const { dir, cleanup } = await testDir("login-methods");
    const recipe = (id: string, extra: string, kind = "browser") => `export default {
      id: "${id}", name: "${id}", version: "1.0.0", kind: "${kind}", loginUrl: "https://example.com",
      async isLoggedIn() { return false; }, async listInvoices() { return []; },
      async download() { return { bytes: new Uint8Array() }; }, ${extra}
    };`;
    const files = {
      gut: recipe(
        "gut",
        'loginMethods: { "sms-code": "auto", google: "window" }, async login() {},',
      ),
      fenster: recipe("fenster", 'loginMethods: { google: "window" },'),
      fremd: recipe("fremd", 'loginMethods: { google: "auto" }, async login() {},'),
      unbekannt: recipe("unbekannt", 'loginMethods: { fax: "window" },'),
      leer: recipe("leer", "loginMethods: {},"),
      modus: recipe("modus", "loginMethods: { password: undefined }, async login() {},"),
      ohne: recipe("ohne", 'loginMethods: { password: "auto" },'),
      api: recipe("api", 'loginMethods: { google: "window" },', "api"),
    };
    try {
      for (const [name, source] of Object.entries(files)) {
        await mkdir(join(dir, "global", name), { recursive: true });
        await writeFile(join(dir, "global", name, "recipe.ts"), source);
      }
      const { recipes, errors } = await loadRecipes(dir);
      expect([...recipes.keys()].sort()).toEqual(["fenster", "gut"]);
      const message = (id: string) => errors.find((e) => e.id === id)?.message;
      expect(message("fremd")).toContain("loginMethods.google");
      expect(message("unbekannt")).toContain("fax");
      expect(message("leer")).toContain("mindestens ein Anmeldeweg");
      expect(message("modus")).toContain("auto oder window");
      expect(message("ohne")).toContain("braucht login()");
      expect(message("api")).toContain("nur in Browser-Rezepten");
    } finally {
      await cleanup();
    }
  });
});

describe("Login-Fenster bei einer Fremd-Anmeldung", () => {
  it("prüft auf den Seiten des Anbieters nicht, sonst lädt das Fenster mitten in der Anmeldung die Login-Seite neu", () => {
    const { recipe } = portal({ microsoft: "window" });
    expect(inLoginFlow(recipe, "https://login.live.com/ppsecure/post.srf")).toBe(true);
    expect(inLoginFlow(recipe, "https://portal.example/rechnungen")).toBe(false);
  });

  it("prüft dort weiter, wenn das Rezept den Anbieter nicht nennt", () => {
    expect(inLoginFlow(portal().recipe, "https://login.live.com/ppsecure/post.srf")).toBe(false);
  });

  it("lädt eine Seite mit neuen Nutzungsbedingungen nicht weg, eine Seite mit „terms“ im Wort schon", () => {
    const { recipe } = portal();
    expect(inLoginFlow(recipe, "https://id.example/consent")).toBe(true);
    expect(inLoginFlow(recipe, "https://id.example/en/terms")).toBe(true);
    expect(inLoginFlow(recipe, "https://portal.example/termslist")).toBe(false);
  });
});
