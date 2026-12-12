/**
 * Fehlt der Browser, zeigt das Anmeldefenster einen eigenen Code mit Text in beiden Sprachen (Issue #131). Ohne ihn
 * stand hinter „Sign-in failed“ der deutsche Grund aus browser.ts, auch auf Englisch.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defineBrowserRecipe } from "../src/recipe/contract.ts";
import { executeRecipe } from "../src/recipe/execute.ts";
import { interactiveLogin } from "../src/recipe/login-window.ts";
import { storedErrorText } from "../src/ui/errors.ts";

const portal = defineBrowserRecipe({
  id: "portal",
  name: "Portal",
  version: "1.0.0",
  loginUrl: "https://portal.example/login",
  async isLoggedIn() {
    return false;
  },
  async listInvoices() {
    return [];
  },
  async download() {
    throw new Error("nicht gebraucht");
  },
});

const DE =
  "Kein Browser gefunden: Google Chrome, Microsoft Edge, Brave oder Chromium installieren (nicht als Flatpak oder Snap), oder den Pfad in ABGEHOLT_BROWSER angeben bzw. prüfen";
const EN =
  "No browser found: install Google Chrome, Microsoft Edge, Brave or Chromium (not as a Flatpak or Snap), or set or check the path in ABGEHOLT_BROWSER";
const missingBrowser = { executablePath: "/nicht/vorhanden/browser" };

describe("Fehlender Browser", () => {
  it("Anmeldefenster: eigener Code login_browser_missing, auf Englisch ganz englisch, auf Deutsch ganz deutsch; sonst stünde ein deutscher Grund hinter „Sign-in failed“", async () => {
    const result = await interactiveLogin({
      recipe: portal,
      session: null,
      browser: missingBrowser,
    });
    if (result.status === "ok") throw new Error("Anmeldung darf ohne Browser nicht gelingen");
    expect(result.messageCode).toBe("login_browser_missing");
    const stored = {
      message: result.message,
      messageCode: result.messageCode,
      detail: result.detail,
    };
    expect(storedErrorText(stored, "en")).toBe(EN);
    expect(storedErrorText(stored, "de")).toBe(DE);
  });

  it("Abruf: Schritt und Meldung in der Sprache des Rezepts, sonst bliebe die Meldung immer deutsch", async () => {
    const run = (id: string) =>
      executeRecipe({
        recipe: { ...portal, id },
        secrets: {},
        browser: missingBrowser,
        since: "2026-01-01",
        isKnown: () => false,
        onInvoice: async () => {},
      });
    expect(await run("portal-de")).toMatchObject({
      status: "failed",
      errors: [{ step: "Browser starten", message: DE }],
    });
    expect(await run("portal")).toMatchObject({
      status: "failed",
      errors: [{ step: "Start browser", message: EN }],
    });
  });

  it("Abruf: ein anderer Startfehler behält seinen eigenen Text, sonst würde jeder als „kein Browser“ gemeldet", async () => {
    const dir = await mkdtemp(join(tmpdir(), "abgeholt-browser-"));
    try {
      const notExecutable = join(dir, "browser");
      await writeFile(notExecutable, "kein Programm", { mode: 0o644 });
      const result = await executeRecipe({
        recipe: portal,
        secrets: {},
        browser: { executablePath: notExecutable },
        since: "2026-01-01",
        isKnown: () => false,
        onInvoice: async () => {},
      });
      if (result.status !== "failed") throw new Error("Abruf darf nicht gelingen");
      expect(result.errors[0]?.step).toBe("Start browser");
      expect(result.errors[0]?.message).toBeTruthy();
      expect(result.errors[0]?.message).not.toContain("No browser found");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
