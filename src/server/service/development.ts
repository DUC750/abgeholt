/**
 * Rezepte entwickeln mit einem Agenten (MCP, Recht „develop“): ein sichtbares Fenster je Rezept, in dem du dich
 * selbst anmeldest (Captcha, zweiter Faktor), während der Agent Seite und Netzwerk liest; dazu ein Testlauf, der
 * Rechnungen auflistet und eine zur Probe lädt, ohne etwas zu speichern. Die Sitzung des Fensters bleibt verschlüsselt
 * in settings unter „development:<id>“, damit Testläufe ohne neue Anmeldung gehen.
 * Teil von createService (../service.ts).
 */
import { eq } from "drizzle-orm";
import type { BrowserContext, Page, Response } from "playwright";
import { type OpenBrowser, openBrowser, type Session } from "../../recipe/browser.ts";
import type { InvoiceRef, Recipe } from "../../recipe/contract.ts";
import { type ExecuteResult, executeRecipe } from "../../recipe/execute.ts";
import { runTexts } from "../../recipe/run-texts.ts";
import { settings } from "../db/schema.ts";
import { unreadableAsNull } from "../secrets.ts";
import { accountRow, loadSession, saveSession } from "./accounts.ts";
import { type Ctx, ServiceError } from "./context.ts";
import { mailCodeFor } from "./run-prompts.ts";
import { readAccess } from "./runs.ts";
import { rememberTestRun } from "./submission.ts";

interface PortalRequest {
  method: string;
  url: string;
  status: number;
  /** Art der Anfrage bei Playwright: document, fetch, xhr, image … */
  type: string;
  contentType: string;
}

interface Portal {
  opened: OpenBrowser;
  context: BrowserContext;
  page: Page;
  requests: PortalRequest[];
  /** Antworten mit Daten (fetch, xhr, Dokument), neueste zuletzt, zum Nachlesen des Inhalts */
  responses: Map<string, Response>;
}

const portals = new WeakMap<Ctx, Map<string, Portal>>();
const openPortals = (c: Ctx) => {
  const existing = portals.get(c);
  if (existing) return existing;
  const created = new Map<string, Portal>();
  portals.set(c, created);
  return created;
};

const MAX_REQUESTS = 400;
const MAX_RESPONSES = 150;
const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} Zeichen gekürzt)` : text;

const settingsKey = (id: string) => `development:${id}`;

async function loadPortalSession(c: Ctx, id: string): Promise<Session | null> {
  const row = c.db
    .select()
    .from(settings)
    .where(eq(settings.key, settingsKey(id)))
    .get();
  if (!row) return null;
  const state = (await unreadableAsNull(c.cipher.decrypt(row.valueCiphertext)))?.state;
  return state ? (JSON.parse(state) as Session) : null;
}

async function savePortalSession(c: Ctx, id: string, session: Session) {
  const valueCiphertext = await c.cipher.encrypt({ state: JSON.stringify(session) });
  c.db
    .insert(settings)
    .values({ key: settingsKey(id), valueCiphertext, updatedAt: c.iso() })
    .onConflictDoUpdate({ target: settings.key, set: { valueCiphertext, updatedAt: c.iso() } })
    .run();
}

const checkId = (id: string) => {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id))
    throw new ServiceError(
      400,
      "recipe_id_invalid",
      "Kennung: Kleinbuchstaben, Ziffern und -, etwa stadtwerke-ulm-de",
    );
};

function portalOrThrow(c: Ctx, id: string): Portal {
  const portal = openPortals(c).get(id);
  if (!portal)
    throw new ServiceError(
      409,
      "portal_not_open",
      `Kein Fenster für „${id}“ offen; zuerst portal_open (oder es wurde geschlossen)`,
      { params: { id } },
    );
  return portal;
}

/** Öffnet das Portal sichtbar (oder geht im offenen Fenster zur Adresse); anmelden tut sich der Mensch selbst */
export async function openPortal(c: Ctx, id: string, url: string) {
  checkId(id);
  if (!/^https:\/\//.test(url))
    throw new ServiceError(400, "portal_url_not_https", "Adresse muss mit https:// beginnen");
  const existing = openPortals(c).get(id);
  if (existing && !existing.page.isClosed()) {
    await existing.page.goto(url).catch(() => {});
    return pageSummary(existing);
  }
  const opened = await openBrowser(c.options.browser ?? {}, { headless: false, recipeId: id });
  const context = await opened.newContext(await loadPortalSession(c, id));
  const page = await context.newPage();
  const portal: Portal = { opened, context, page, requests: [], responses: new Map() };
  context.on("response", (r) => {
    const type = r.request().resourceType();
    portal.requests.push({
      method: r.request().method(),
      url: r.url(),
      status: r.status(),
      type,
      contentType: r.headers()["content-type"]?.split(";")[0] ?? "",
    });
    if (portal.requests.length > MAX_REQUESTS) portal.requests.shift();
    if (type === "fetch" || type === "xhr" || type === "document") {
      portal.responses.delete(r.url());
      portal.responses.set(r.url(), r);
      if (portal.responses.size > MAX_RESPONSES)
        portal.responses.delete(portal.responses.keys().next().value!);
    }
  });
  // Nach jedem Laden die Sitzung sichern: schließt der Mensch das Fenster, bleibt die Anmeldung erhalten
  page.on("load", () => {
    void context
      .storageState()
      .then((s) => savePortalSession(c, id, s))
      .catch(() => {});
  });
  page.on("close", () => {
    openPortals(c).delete(id);
    void opened.close();
  });
  openPortals(c).set(id, portal);
  await page.goto(url).catch(() => {});
  await page.bringToFront().catch(() => {});
  return pageSummary(portal);
}

const pageSummary = async (p: Portal) => ({ url: p.page.url(), title: await p.page.title() });

/** Was gerade im Fenster steht: Adresse, Titel und die Seite als Barrierefreiheitsbaum (Text, Links, Felder) */
export async function readPortalPage(c: Ctx, id: string) {
  const portal = portalOrThrow(c, id);
  const tree = await portal.page
    .locator("body")
    .ariaSnapshot({ timeout: 10_000 })
    .catch((e: unknown) => `(Seite nicht lesbar: ${e instanceof Error ? e.message : String(e)})`);
  return { ...(await pageSummary(portal)), page: truncate(tree, 30_000) };
}

/** Letzte Anfragen des Fensters; Vorgabe nur Daten (fetch, xhr) und Seiten */
export function readPortalNetwork(c: Ctx, id: string, input: { filter?: string; all?: boolean }) {
  const portal = portalOrThrow(c, id);
  const f = input.filter?.toLowerCase();
  return portal.requests
    .filter((a) => input.all || ["fetch", "xhr", "document"].includes(a.type))
    .filter((a) => !f || a.url.toLowerCase().includes(f))
    .slice(-100)
    .map((a) => ({ ...a, url: truncate(a.url, 400) }));
}

/** Inhalt einer Antwort aus dem Netzwerk (JSON, HTML, Text), gekürzt */
export async function readPortalResponse(c: Ctx, id: string, url: string) {
  const portal = portalOrThrow(c, id);
  const response =
    portal.responses.get(url) ??
    [...portal.responses.entries()].reverse().find(([u]) => u.includes(url))?.[1];
  if (!response)
    throw new ServiceError(
      404,
      "portal_response_not_found",
      "Keine solche Antwort; portal_network zeigt die Adressen",
    );
  const contentType = response.headers()["content-type"] ?? "";
  const base = { url: response.url(), status: response.status(), contentType };
  if (!/json|text|html|xml|javascript/.test(contentType))
    return { ...base, content: "(keine Textdaten)" };
  const text = await response.text().catch(() => "(Inhalt nicht mehr verfügbar)");
  return { ...base, content: truncate(text, 40_000) };
}

/** Sitzung sichern und das Fenster schließen */
export async function closePortal(c: Ctx, id: string) {
  const portal = openPortals(c).get(id);
  if (!portal) return { closed: false };
  await portal.context
    .storageState()
    .then((s) => savePortalSession(c, id, s))
    .catch(() => {});
  openPortals(c).delete(id);
  await portal.context.close().catch(() => {});
  await portal.opened.close();
  return { closed: true };
}

/** Schließt alle Fenster (beim Beenden) */
export async function closeAllPortals(c: Ctx) {
  await Promise.all([...openPortals(c).keys()].map((id) => closePortal(c, id)));
}

/**
 * Testlauf: listet die Rechnungen ab `since` und lädt bis zu zwei zur Probe, ohne etwas zu speichern. Mit `accountId` mit
 * Geheimnissen, Zugangsdaten und Sitzung dieses Kontos (für API-Rezepte nötig), sonst mit der Sitzung des Fensters.
 */
export async function testRecipe(
  c: Ctx,
  id: string,
  input: { since?: string; accountId?: string | null } = {},
) {
  const loaded = c.recipes.get(id);
  if (!loaded) {
    const loadError = c.state.ownErrors.find((e) => e.id === id);
    if (loadError)
      throw new ServiceError(400, "recipe_load_failed", `Rezept lädt nicht: ${loadError.message}`, {
        detail: loadError.message,
      });
    throw new ServiceError(400, "recipe_not_saved", `Kein Rezept „${id}“; zuerst recipe_save`, {
      params: { id },
    });
  }
  const recipe = loaded.recipe;
  const account = input.accountId ? accountRow(c, input.accountId) : null;
  if (account && account.recipeId !== id)
    throw new ServiceError(
      400,
      "recipe_account_mismatch",
      `Das Konto nutzt das Rezept „${account.recipeId}“, nicht „${id}“`,
      { params: { accountRecipe: account.recipeId, id } },
    );
  if (!account && (recipe.secrets ?? []).length > 0)
    throw new ServiceError(
      400,
      "recipe_needs_account_secrets",
      "Das Rezept braucht Geheimnisse (Token …): in Abgeholt ein Konto damit anlegen, die Werte dort eintragen und den Test mit diesem Konto wiederholen",
    );

  // Offenes Fenster: dessen aktuelle Sitzung nehmen
  const portal = openPortals(c).get(id);
  if (portal) await portal.context.storageState().then((s) => savePortalSession(c, id, s));

  const access = account ? await readAccess(c, account) : { secrets: {}, credentials: null };
  const log: string[] = [];
  const listed: InvoiceRef[] = [];
  const samples: {
    id: string;
    kind: string;
    documentKind: string;
    bytes: number;
    filename: string | null;
  }[] = [];
  const probeRecipe = {
    ...recipe,
    listInvoices: async (ctx: never, options: { since: string }) => {
      const list = await (recipe.listInvoices as (c: never, o: unknown) => Promise<InvoiceRef[]>)(
        ctx,
        options,
      );
      listed.push(...list);
      return list;
    },
  } as Recipe;
  const since =
    input.since ?? new Date(c.now().getTime() - 365 * 86_400_000).toISOString().slice(0, 10);
  const result = await executeRecipe({
    recipe: probeRecipe,
    secrets: access.secrets,
    credentials: access.credentials,
    session: account ? await loadSession(c, account) : await loadPortalSession(c, id),
    onSession: (s) => (account ? saveSession(c, account.id, s) : savePortalSession(c, id, s)),
    browser: c.options.browser,
    since,
    // Nach zwei Proben gilt der Rest als bekannt: der Test lädt nicht alles
    isKnown: () => samples.length >= 2,
    onInvoice: async (invoice, file) => {
      samples.push({
        id: invoice.id,
        kind: file.kind,
        documentKind: invoice.documentKind,
        bytes: file.bytes.length,
        filename: file.filename ?? null,
      });
    },
    mailCode: mailCodeFor(c, log, runTexts(id)),
    log: (line) => log.push(line),
    fetch: c.options.fetch,
  });
  // Bestanden: für das Einreichen merken, gebunden an diesen Stand des Rezepts
  if (result.status === "ok" && listed.length > 0 && samples.length > 0)
    await rememberTestRun(c, id, listed.length, samples.length);
  return {
    status: result.status,
    outcome: testOutcome(result.status, listed.length > 0 && samples.length > 0),
    found: listed.length,
    invoices: listed.slice(0, 15).map((i) => ({
      id: i.id,
      date: i.date,
      amount: i.total === undefined ? null : i.total / 100,
      currency: i.currency ?? "EUR",
      title: i.title ?? null,
      documentKind: i.documentKind ?? "invoice",
    })),
    samples,
    errors: result.errors.map(({ step, message }) => ({ step, message })),
    log: log.slice(-60),
  };
}

/**
 * Ergebnis eines Testlaufs als Code; die Oberfläche und die MCP-Werkzeuge formulieren es je in ihrer Sprache.
 * Bestanden heißt: durchgelaufen, mit mindestens einer Rechnung und einer Datei zur Probe.
 */
export type TestOutcome = "passed" | "login_required" | "no_invoice" | "failed";

function testOutcome(status: ExecuteResult["status"], checked: boolean): TestOutcome {
  if (status === "login_required") return "login_required";
  if (status === "failed") return "failed";
  return checked ? "passed" : "no_invoice";
}
