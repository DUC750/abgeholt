/**
 * Rezept temu-de, abgelaufene Sitzung mitten im Abruf: Leitet Temu sichtbar auf die Anmeldung um, heißt es
 * „Anmeldung nötig“; zeigt es nur keine Bestellungen, bleibt es ein gewöhnlicher Fehler. Erfundene Seiten, nichts geht
 * ins Netz.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOrders } from "../recipes/de/temu/recipe.ts";
import { LoginRequiredError } from "../src/recipe/contract.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

/** Liest die Bestellungen einer Seite, deren Aufrufe `answer` beantwortet; liefert den Fehler */
async function failure(
  answer: (path: string) => { status?: number; body: string; location?: string },
) {
  const page = await browser.newPage();
  await page.route("**/*", (route) => {
    const { body } = answer(new URL(route.request().url()).pathname);
    return route.fulfill({ contentType: "text/html", body });
  });
  const error = await loadOrders(page, "2020-01-01", { firstWaitMs: 1_000 }).then(
    () => expect.unreachable("das Lesen sollte scheitern"),
    (e: Error) => e,
  );
  await page.close();
  return error;
}

describe("Rezept temu-de: Sitzung läuft mitten im Abruf ab", () => {
  it("meldet die Umleitung auf login.html als Anmeldung nötig, sonst steht das Konto auf fehlgeschlagen und niemand meldet sich an", async () => {
    const error = await failure((path) =>
      path === "/login.html"
        ? { body: "<h1>Anmelden</h1>" }
        : // Per Skript: Eine Umleitung mit Status 302 ginge an `route` vorbei ins Netz
          {
            body: `<script>location.replace("https://www.temu.com/login.html?from=orders")</script>`,
          },
    );
    expect(error).toBeInstanceOf(LoginRequiredError);
  });

  it("meldet „keine Bestellungen“ ohne Umleitung als gewöhnlichen Fehler, sonst hieße eine Prüfung durch Temu „Anmeldung nötig“", async () => {
    const error = await failure(() => ({ body: "<main>Deine Bestellungen</main>" }));
    expect(error).not.toBeInstanceOf(LoginRequiredError);
    expect(error.message).toContain("Temu zeigt keine Bestellungen");
  });
});
