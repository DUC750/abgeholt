/** Erfundene Portale für die Rezept-Tests: Jede Anfrage beantwortet `Portal`, nichts geht ins Netz. */
import type { Browser, BrowserContext, Page } from "playwright";
import { baseContext, browserContext } from "../src/recipe/execute.ts";

/** HTML als Text, `{ status, body }` für Fehler, jedes andere Objekt als JSON */
export type Portal = (url: URL) => unknown;

export type AnyRecipe = {
  listInvoices: (ctx: never, options: { since: string }) => Promise<unknown>;
};

interface Tab {
  page: Page;
  context: BrowserContext;
}

interface Listed {
  id: string;
  date: string;
  data?: unknown;
}

export function fakeContext(
  recipe: AnyRecipe,
  { page, context }: Tab,
  log?: (line: string) => void,
) {
  const base = baseContext(recipe as never, { secrets: {}, log });
  const ctx = browserContext(base, page, context);
  return {
    listInvoices: (options: { since: string }) =>
      recipe.listInvoices(ctx as never, options) as Promise<Listed[]>,
  };
}

function response(answer: unknown) {
  if (typeof answer === "string")
    return { contentType: "text/html; charset=utf-8", body: `<!doctype html>${answer}` };
  const raw = answer as { status?: number; body?: string };
  if (typeof raw?.body === "string") return raw as { status: number; body: string };
  return { contentType: "application/json", body: JSON.stringify(answer) };
}

export async function startBrowser<T>(
  browser: Browser,
  portal: Portal,
  run: (tab: Tab) => Promise<T>,
): Promise<T> {
  const context = await browser.newContext();
  try {
    await context.route("**/*", (route) =>
      route.fulfill(response(portal(new URL(route.request().url())))),
    );
    return await run({ page: await context.newPage(), context });
  } finally {
    await context.close();
  }
}
