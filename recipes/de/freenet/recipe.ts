/**
 * freenet Mobilfunk: Monatsrechnungen aus dem Online-Service (Mein Konto › Meine Rechnungen). Die Seite lädt sie
 * über die GraphQL-API `graphql.mobilcom-debitel.services` mit dem Zugriffstoken der Auth0-Sitzung (id.freenet.de),
 * das sie im localStorage ablegt; das PDF liefert `api.md.de` mit demselben Token. Das Token gilt 30 Minuten; beim
 * Öffnen der Seite holt sie mit dem Anmelde-Cookie ein neues.
 *
 * Das Rezept ruft beide APIs aus der Seite heraus auf: So verlässt das Token den Browser nie und steht weder in
 * einem Protokoll von Playwright noch in einer Fehlermeldung.
 */
import type { Page } from "playwright";
import {
  defineBrowserRecipe,
  type InvoiceRef,
  LoginRequiredError,
} from "../../../src/recipe/contract.ts";

const SITE_HOST = "www.freenet.de";
const INVOICES_PAGE = `https://${SITE_HOST}/onlineservice/meine-rechnungen`;
const LOGIN_HOST = "id.freenet.de";
const GRAPHQL = "https://graphql.mobilcom-debitel.services/cucina";
const PDF_HOST = "api.md.de";

/** Eine Rechnung, wie die GraphQL-API sie liefert (nur die Felder, die das Rezept abfragt) */
export interface FreenetInvoice {
  id?: string | null;
  /** etwa "2026-12-04T00:00:00.000Z" */
  invoiceDate?: string | null;
  /** Bruttobetrag als Text, etwa "7.99" */
  taxIncludedTotal?: string | null;
  documentReferences?:
    | { type?: string | null; url?: string | null; contentType?: string | null }[]
    | null;
}

/** Antwort auf die Abfrage der Rechnungen */
export interface FreenetInvoicesData {
  me?: {
    billingAccounts?: { invoices?: { nodes?: FreenetInvoice[] | null } | null }[] | null;
  } | null;
}

export interface FreenetInvoiceData {
  /** Adresse des PDFs bei api.md.de */
  pdf: string;
}

const INVOICES_QUERY = `query AbgeholtInvoices($startDate: DateTime, $endDate: DateTime) {
  me {
    billingAccounts {
      invoices(limit: 99, order: DESCENDING, period: {startDate: $startDate, endDate: $endDate}) {
        nodes { id invoiceDate taxIncludedTotal documentReferences { type url contentType } }
      }
    }
  }
}`;

/**
 * Rechnungen aller Kundenkonten. Fehlt bei einem Kundenkonto die Liste, ist das ein Fehler statt einer stillen
 * Lücke; eine ausdrücklich leere Liste bleibt leer.
 */
export function collectInvoices(data: FreenetInvoicesData): FreenetInvoice[] {
  const accounts = data.me?.billingAccounts;
  if (!Array.isArray(accounts)) throw new Error("Rechnungen: keine Kundenkonten in der Antwort");
  return accounts.flatMap((account, index) => {
    const nodes = account?.invoices?.nodes;
    if (!Array.isArray(nodes)) throw new Error(`Kundenkonto ${index + 1}: keine Rechnungsliste`);
    return nodes;
  });
}

/** Betrag wie "7.99" oder "-12.5" in Cent; alles andere (etwa "7,99") ist kein Betrag */
function cents(text: string | null | undefined): number | null {
  if (!text || !/^-?\d+(\.\d{1,2})?$/.test(text)) return null;
  return Math.round(Number(text) * 100);
}

/**
 * Rechnungen ab `since`, je Kennung einmal (eine Rechnung kann an mehreren Kundenkonten hängen). Fehlen einer
 * Rechnung im Zeitraum Kennung, Datum, Betrag oder das PDF, ist das ein Fehler statt einer stillen Lücke.
 * Gutschriften sind immer negativ.
 */
export function toInvoices(list: FreenetInvoice[], since: string): InvoiceRef[] {
  const invoices = new Map<string, InvoiceRef>();
  for (const [index, i] of list.entries()) {
    const date = /^\d{4}-\d{2}-\d{2}/.exec(i.invoiceDate ?? "")?.[0];
    if (!date) throw new Error(`Rechnung ${index + 1}: kein Datum`);
    if (date < since) continue;
    if (!i.id) throw new Error(`Rechnung vom ${date}: keine Kennung`);
    const amount = cents(i.taxIncludedTotal);
    if (amount === null) throw new Error(`Rechnung vom ${date}: kein Betrag`);
    // Das PDF des Belegs, nicht der Einzelverbindungsnachweis
    const pdfs = (i.documentReferences ?? []).filter(
      (d) => d.contentType === "pdf" && d.type !== "EVN" && d.url,
    );
    const doc = pdfs.find((d) => d.type === "Rechnung") ?? pdfs[0];
    if (!doc?.url || !isPdfUrl(doc.url)) throw new Error(`Rechnung vom ${date}: kein PDF`);
    const credit = /gutschrift/i.test(doc.type ?? "") || amount < 0;
    invoices.set(i.id, {
      id: i.id,
      date,
      total: credit ? -Math.abs(amount) : amount,
      title: `freenet ${credit ? "Gutschrift" : "Rechnung"} ${date.slice(5, 7)}/${date.slice(0, 4)}`,
      data: { pdf: doc.url } satisfies FreenetInvoiceData,
    });
  }
  return [...invoices.values()];
}

/** Das Token geht nur an den PDF-Server von freenet, nie an eine andere Adresse aus der Antwort */
export function isPdfUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.host === PDF_HOST;
  } catch {
    return false;
  }
}

interface ApiCall {
  url: string;
  method: "GET" | "POST";
  body?: string;
  accept: string;
  /** Antwort als Base64 statt als Text */
  binary?: boolean;
}

/** `status` 0: kein gültiges Token in der Seite */
interface ApiResult {
  status: number;
  text?: string;
  base64?: string;
}

/**
 * Ruft eine API mit dem Token der Seite auf, oder prüft ohne `call` nur, ob ein gültiges Token da ist. Läuft im
 * Browser; nur auf www.freenet.de, und Weiterleitungen sind verboten, damit das Token nirgends sonst hingeht.
 */
function callInPage(page: Page, call: ApiCall | null): Promise<ApiResult> {
  return page.evaluate(
    async ({ call, host }) => {
      if (location.host !== host) return { status: 0 };
      const now = Date.now() / 1000;
      const tokens: { key: string; token: string }[] = [];
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith("@@auth0spajs@@::") || key.endsWith("::@@user@@")) continue;
        try {
          const entry = JSON.parse(localStorage.getItem(key) ?? "null") as {
            body?: { access_token?: string };
            expiresAt?: number;
          } | null;
          // Puffer, damit das Token den Aufruf über hält; unter den 60 s, ab denen die Seite beim Öffnen ein neues
          // holt (auth0-spa-js, src/Auth0Client.ts, `_getEntryFromCache`), sonst wartete das Rezept vergeblich
          if (entry?.body?.access_token && (entry.expiresAt ?? 0) > now + 30) {
            tokens.push({ key, token: entry.body.access_token });
          }
        } catch {
          // Ein kaputter Eintrag zählt nicht
        }
      }
      // Das Token, das auch die Seite nutzt (Audience "default"); ist es abgelaufen, gilt keines
      const isDefault = (key: string) => key.includes("::default::");
      const hasDefault = Object.keys(localStorage).some(isDefault);
      const token = (hasDefault ? tokens.filter((t) => isDefault(t.key)) : tokens)[0]?.token;
      if (!token) return { status: 0 };
      if (!call) return { status: 200 };
      const headers: Record<string, string> = {
        authorization: `Bearer ${token}`,
        accept: call.accept,
      };
      if (call.body) headers["content-type"] = "application/json";
      const response = await fetch(call.url, {
        method: call.method,
        headers,
        body: call.body,
        redirect: "error",
        credentials: "omit",
      });
      if (!call.binary) return { status: response.status, text: await response.text() };
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return { status: response.status, base64: btoa(binary) };
    },
    { call, host: SITE_HOST },
  );
}

/** So lange wartet das Rezept auf ein gültiges Token der Seite; Tests kürzen es */
export const WAITS = { tokenMs: 30_000 };

/**
 * Wartet, bis die Seite ein gültiges Token abgelegt hat: `token`; `login`, wenn sie auf den Login umleitet (auch
 * noch nach der letzten Wartezeit); `timeout`, wenn nach `WAITS.tokenMs` weder das eine noch das andere geschah.
 */
async function waitForToken(page: Page): Promise<"token" | "login" | "timeout"> {
  for (let waited = 0; waited < WAITS.tokenMs; waited += 1000) {
    if (new URL(page.url()).host === LOGIN_HOST) return "login";
    const { status } = await callInPage(page, null).catch(() => ({ status: 0 }));
    if (status === 200) return "token";
    await page.waitForTimeout(1000);
  }
  return new URL(page.url()).host === LOGIN_HOST ? "login" : "timeout";
}

/** Öffnet die Rechnungsseite; erst ihr Skript erneuert ein abgelaufenes Token */
async function openPage(page: Page): Promise<"token" | "login" | "timeout"> {
  await page.goto(INVOICES_PAGE);
  return waitForToken(page);
}

/**
 * Öffnet die Rechnungsseite im Abruf: Leitet sie auf den Login um, ist eine neue Anmeldung nötig; legt sie nur kein
 * Token an, ist es ein gewöhnlicher Fehler.
 */
async function openPageWithSession(page: Page): Promise<void> {
  const state = await openPage(page);
  if (state === "login") {
    throw new LoginRequiredError("Nicht bei freenet angemeldet: bitte erneut anmelden");
  }
  if (state === "timeout") {
    throw new Error("freenet hat kein gültiges Token angelegt (Seite nicht geladen?)");
  }
}

/** API-Aufruf mit dem Token der Seite; ist es abgelaufen, öffnet sie die Seite neu */
async function api(page: Page, call: ApiCall): Promise<ApiResult> {
  const result = await callInPage(page, call).catch(() => ({ status: 0 }));
  if (result.status !== 0) return result;
  await openPageWithSession(page);
  return callInPage(page, call);
}

interface GraphqlAnswer<T> {
  data?: T;
  errors?: { message?: string; extensions?: { code?: string } }[];
}

function graphqlCall(query: string, variables = {}): ApiCall {
  return {
    url: GRAPHQL,
    method: "POST",
    body: JSON.stringify({ query, variables }),
    accept: "application/json",
  };
}

function graphqlData<T>(result: ApiResult): T {
  if (result.status !== 200) throw new Error(`GraphQL: HTTP ${result.status}`);
  const json = JSON.parse(result.text ?? "") as GraphqlAnswer<T>;
  if (json.errors?.length) throw new Error(`GraphQL: ${json.errors[0]?.message ?? "Fehler"}`);
  if (!json.data) throw new Error("GraphQL: Antwort ohne Daten");
  return json.data;
}

/** Hat die API das Token abgelehnt (und nicht etwa einen Ausfall)? */
function rejectedToken(result: ApiResult): boolean {
  if (result.status === 401 || result.status === 403) return true;
  try {
    const json = JSON.parse(result.text ?? "") as GraphqlAnswer<unknown>;
    return !!json.errors?.some((e) => e.extensions?.code === "UNAUTHENTICATED");
  } catch {
    return false;
  }
}

/**
 * Kurzbeschreibung der Seite für Fehlermeldungen: Pfad, Knöpfe, Hinweise, auf der Login-Seite auch Überschriften
 * (im Kundenbereich stehen dort Namen). Texte mit „@“ (die E-Mail des Nutzers) bleiben draußen.
 */
async function describePage(page: Page): Promise<string> {
  const texts = async (role: "heading" | "button" | "alert") =>
    (
      await page
        .getByRole(role)
        .allInnerTexts()
        .catch(() => [])
    )
      .map((t) => t.trim().replace(/\s+/g, " ").slice(0, 80))
      .filter((t) => t && !t.includes("@"))
      .slice(0, 6);
  const url = new URL(page.url());
  return [
    `Pfad ${url.pathname}`,
    url.host === LOGIN_HOST ? `Überschriften ${JSON.stringify(await texts("heading"))}` : "",
    `Knöpfe ${JSON.stringify(await texts("button"))}`,
    `Hinweise ${JSON.stringify(await texts("alert"))}`,
  ]
    .filter(Boolean)
    .join("; ");
}

const SUBMIT = /^(Weiter|Fortfahren|Bestätigen|Anmelden)$/;

export default defineBrowserRecipe({
  id: "freenet-de",
  name: "freenet",
  version: "1.0.1",
  loginUrl: INVOICES_PAGE,
  hosts: [SITE_HOST, LOGIN_HOST, "graphql.mobilcom-debitel.services", PDF_HOST],

  async isLoggedIn({ page }) {
    if ((await openPage(page)) !== "token") return false;
    // Erst die API sagt, ob das Token gilt; ein Ausfall ist ein Fehler, keine Abmeldung
    const result = await api(page, graphqlCall("query { me { id } }"));
    if (rejectedToken(result)) return false;
    const data = graphqlData<{ me?: { id?: string } | null }>(result);
    if (!data.me?.id) throw new Error("Anmeldung prüfen: unerwartete Antwort");
    return true;
  },

  async login({ page, step, hasTotp, totp, mail, ask }, { username, password }) {
    await step("Login-Seite öffnen", async () => {
      await page.goto(INVOICES_PAGE);
      await page.waitForURL((url) => url.host === LOGIN_HOST, { timeout: 20_000 });
    });
    await step("E-Mail-Adresse eingeben", async () => {
      await page.getByRole("textbox", { name: "E-Mail-Adresse" }).fill(username);
      await page.getByRole("button", { name: "Weiter", exact: true }).click();
    });
    await step("Passwort eingeben", async () => {
      const field = page.locator('input[type="password"]');
      await field.waitFor({ timeout: 20_000 }).catch(async () => {
        throw new Error(
          `freenet fragt nicht nach dem Passwort (Captcha?): bitte im Login-Fenster anmelden [${await describePage(page)}]`,
        );
      });
      await field.fill(password);
      await page.getByRole("button", { name: "Weiter", exact: true }).click();
    });
    // Zweiter Faktor, falls am Konto eingerichtet: Auth0 zeigt je Verfahren eine eigene Seite
    await step("Anmeldung abschließen", async () => {
      const challenge = /\/u\/mfa-(otp|email|sms|voice)-challenge/;
      await page
        .waitForURL((url) => url.host !== LOGIN_HOST || challenge.test(url.pathname), {
          timeout: 30_000,
        })
        .catch(() => {});
      const url = new URL(page.url());
      if (url.host === LOGIN_HOST) {
        const kind = challenge.exec(url.pathname)?.[1];
        let code: string;
        if (kind === "otp") {
          if (!hasTotp) {
            throw new Error(
              "freenet fragt nach einem Code aus der Authenticator-App: bitte TOTP am Konto hinterlegen",
            );
          }
          code = totp();
        } else if (kind === "email") {
          code = await mail.code({
            from: "freenet",
            pattern: /\b\d{6}\b/,
            label: "Code aus der E-Mail von freenet",
          });
        } else if (kind === "sms") {
          code = await ask.code("Code aus der SMS von freenet");
        } else if (kind === "voice") {
          code = await ask.code("Code aus dem Anruf von freenet");
        } else {
          throw new Error(
            `freenet hat die Anmeldung nicht angenommen: bitte im Login-Fenster anmelden [${await describePage(page)}]`,
          );
        }
        await page.getByRole("textbox").first().fill(code);
        await page.getByRole("button", { name: SUBMIT }).first().click();
        await page
          .waitForURL((u) => u.host !== LOGIN_HOST, { timeout: 30_000 })
          .catch(async () => {
            throw new Error(
              `freenet hat den Code nicht angenommen: bitte im Login-Fenster anmelden [${await describePage(page)}]`,
            );
          });
      }
      if ((await waitForToken(page)) !== "token") {
        throw new Error(`freenet hat keine Sitzung angelegt [${await describePage(page)}]`);
      }
    });
  },

  async listInvoices({ page, step }, { since }) {
    await step("Rechnungen öffnen", () => openPageWithSession(page));
    const invoices = await step("Rechnungen lesen", async () => {
      const result = await api(
        page,
        graphqlCall(INVOICES_QUERY, {
          startDate: `${since}T00:00:00.000Z`,
          endDate: new Date().toISOString(),
        }),
      );
      return toInvoices(collectInvoices(graphqlData<FreenetInvoicesData>(result)), since);
    });
    return invoices;
  },

  async download({ page, step }, invoice) {
    const { pdf } = invoice.data as FreenetInvoiceData;
    return step("Rechnung herunterladen", async () => {
      if (!isPdfUrl(pdf)) throw new Error("Rechnung: unerwartete Adresse des PDFs");
      const result = await api(page, {
        url: pdf,
        method: "GET",
        accept: "application/pdf",
        binary: true,
      });
      if (result.status !== 200) throw new Error(`Rechnung: HTTP ${result.status}`);
      const bytes = new Uint8Array(Buffer.from(result.base64 ?? "", "base64"));
      if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
        throw new Error("Rechnung: Antwort ist kein PDF");
      }
      return { bytes, filename: `freenet-${invoice.id}.pdf` };
    });
  },
});
