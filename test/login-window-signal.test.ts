/**
 * Abbruch-Signal im Login-Fenster (#133): `isLoggedIn` bekommt ein `ctx.signal`, das bei „Abbrechen“ (das `signal`
 * von `interactiveLogin`) und am Ende der Frist abbricht. Das Login-Fenster startet sonst einen Browser mit Fenster;
 * hier hängt es an einem headless Chromium über CDP, ohne Portal.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineBrowserRecipe } from "../src/recipe/contract.ts";
import { interactiveLogin } from "../src/recipe/login-window.ts";

/** So lange wartet die Prüfung höchstens, wenn niemand sie abbricht: dann schließt der Browser trotzdem */
const FALLBACK_MS = 10_000;

let browser: Browser;
let cdpEndpoint: string;
let checking: (() => void) | null = null;

beforeAll(async () => {
  const cdpPort = 20000 + Math.floor(Math.random() * 20000);
  browser = await chromium.launch({ args: [`--remote-debugging-port=${cdpPort}`] });
  cdpEndpoint = `http://127.0.0.1:${cdpPort}`;
});
afterAll(() => browser.close());

/** Ein Rezept, dessen Prüfung erst zurückkehrt, wenn ctx.signal abbricht */
const recipe = defineBrowserRecipe({
  id: "langsam-de",
  name: "Langsam",
  version: "1.0.0",
  // Kein Login-Ablauf im Pfad: das Fenster prüft gleich nach dem ersten Warten
  loginUrl: "about:blank",
  isLoggedIn({ signal }) {
    checking?.();
    return new Promise<boolean>((resolve) => {
      const fallback = setTimeout(() => resolve(false), FALLBACK_MS);
      signal.addEventListener("abort", () => {
        clearTimeout(fallback);
        resolve(false);
      });
    });
  },
  async listInvoices() {
    return [];
  },
  async download() {
    throw new Error("nicht gebraucht");
  },
});

/** Wartet, bis das Fenster die Prüfung aufruft */
const checkStarted = () =>
  new Promise<void>((resolve) => {
    checking = () => {
      checking = null;
      resolve();
    };
  });

describe("Abbruch-Signal im Login-Fenster", () => {
  it("„Abbrechen“ während der Prüfung: das Fenster endet sofort mit „abgebrochen“, sonst wartet es, bis die Prüfung von selbst zurückkehrt", async () => {
    const cancel = new AbortController();
    const started = checkStarted();
    const result = interactiveLogin({
      recipe,
      session: null,
      browser: { cdpEndpoint },
      signal: cancel.signal,
    });
    await started;
    const cancelledAt = Date.now();
    cancel.abort();
    expect(await result).toMatchObject({ status: "cancelled", messageCode: "login_cancelled" });
    expect(Date.now() - cancelledAt).toBeLessThan(3000);
  });

  it("Frist abgelaufen während der Prüfung: das Fenster endet zur Frist mit „Zeit abgelaufen“, sonst erst, wenn die Prüfung von selbst zurückkehrt", async () => {
    const started = checkStarted();
    const begin = Date.now();
    const result = interactiveLogin({
      recipe,
      session: null,
      browser: { cdpEndpoint },
      timeoutMs: 3000,
    });
    await started;
    expect(await result).toMatchObject({ status: "timeout", messageCode: "login_timeout" });
    expect(Date.now() - begin).toBeLessThan(6000);
  });

  it.each([-1000, Number.NaN])(
    "ungültige Frist %s: „Zeit abgelaufen“ wie vor dem Signal, sonst wirft das Frist-Signal und das Fenster endet mit „fehlgeschlagen“",
    async (timeoutMs) => {
      const result = await interactiveLogin({
        recipe,
        session: null,
        browser: { cdpEndpoint },
        timeoutMs,
      });
      expect(result).toMatchObject({ status: "timeout", messageCode: "login_timeout" });
    },
  );

  it("Frist Infinity: das Fenster wartet ohne Frist wie vor dem Signal und endet mit „Abbrechen“, sonst wirft das Frist-Signal und das Fenster endet mit „fehlgeschlagen“", async () => {
    const cancel = new AbortController();
    const started = checkStarted();
    const result = interactiveLogin({
      recipe,
      session: null,
      browser: { cdpEndpoint },
      timeoutMs: Number.POSITIVE_INFINITY,
      signal: cancel.signal,
    });
    await started;
    cancel.abort();
    expect(await result).toMatchObject({ status: "cancelled", messageCode: "login_cancelled" });
  });
});
