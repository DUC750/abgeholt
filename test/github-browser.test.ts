/**
 * Rezept github im echten Chromium gegen erfundene Seiten von github.com: Zahlungshistorie des
 * persönlichen Kontos und einer Organisation. Alle Werte sind erfunden.
 */
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe from "../recipes/global/github/recipe.ts";
import { RecipeStepError } from "../src/recipe/contract.ts";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

const ORG = "beispiel-org";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const history = (items: string) => `<!doctype html><h1>Payment history</h1><ul>${items}</ul>`;

/** Eine Zeile der Zahlungshistorie mit dem Link „Download receipt“ */
const row = (receipt: string) =>
  `<li><time>2026-11-01</time> <span class="amount">$4.00</span>
    <a href="${receipt}">Download receipt</a></li>`;

async function openFake(orgHistory: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await context.route("https://github.com/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const body =
      path === "/account/billing/history"
        ? history("")
        : path === "/settings/organizations"
          ? `<!doctype html><a href="/organizations/${ORG}/billing/plans">Compare plans</a>`
          : path === `/organizations/${ORG}/billing/history`
            ? orgHistory
            : "<!doctype html>Not found";
    return route.fulfill({ contentType: "text/html", body });
  });
  return { page, context };
}

function ctxFor(page: Page, context: BrowserContext, log: (line: string) => void) {
  return browserContext(baseContext(recipe, { secrets: {}, log }), page, context);
}

describe("Rezept github im Browser: Organisationen", () => {
  it("lässt den Abruf scheitern, wenn die Zahlungshistorie einer Organisation nicht lesbar ist", async () => {
    // Die Zeile hat „Download receipt“, aber einen unbekannten Link: Lesen scheitert
    const { page, context } = await openFake(history(row(`/organizations/${ORG}/billing/x`)));
    try {
      const error = await recipe
        .listInvoices(
          ctxFor(page, context, () => {}),
          { since: "2020-01-01" },
        )
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(error).toBeInstanceOf(RecipeStepError);
      expect((error as Error).message).toMatch(/receipt link/);
    } finally {
      await context.close();
    }
  });

  it("schreibt den Namen der Organisation nicht ins Protokoll", async () => {
    const { page, context } = await openFake(
      history(row(`/organizations/${ORG}/billing/receipt/ch_Test123`)),
    );
    const lines: string[] = [];
    try {
      const list = await recipe.listInvoices(
        ctxFor(page, context, (l) => lines.push(l)),
        {
          since: "2020-01-01",
        },
      );
      expect(list.map((i) => i.id)).toEqual(["ch_Test123"]);
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.filter((l) => l.includes(ORG))).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
