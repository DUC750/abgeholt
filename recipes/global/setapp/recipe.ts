/**
 * Setapp: Quittungen der Mitgliedschaft aus Purchases › Setapp membership › Receipts. Die Seite lädt sie über die
 * interne API `user-api.setapp.com/v1/invoices` mit dem Zugriffstoken der NextAuth-Sitzung
 * (`/api/auth/session`). Jede Quittung ist eine Rechnungsseite bei Paddle (my.paddle.com/receipt/…) ohne
 * PDF-Variante; das Rezept druckt sie als PDF.
 */
import type { APIRequestContext, Page } from "playwright";
import {
  defineBrowserRecipe,
  type InvoiceRef,
  LoginRequiredError,
} from "../../../src/recipe/contract.ts";

const ACCOUNT = "https://account.setapp.com";
const USER_API = "https://user-api.setapp.com/v1";
const PADDLE_HOST = "my.paddle.com";

export interface SetappInvoice {
  id: string;
  /** Sekunden seit 1970 */
  payment_date: number;
  /** Bruttobetrag in der Währung, etwa 11.89 */
  amount: number;
  currency: string;
  status: string;
}

/**
 * Die Sitzung (NextAuth): Status der Antwort, ob sie JSON war, und das Zugriffstoken; ohne Anmeldung kommt 200 mit
 * JSON ohne Token
 */
async function readSession(
  request: APIRequestContext,
): Promise<{ status: number; json: boolean; token: string | null }> {
  const response = await request.get(`${ACCOUNT}/api/auth/session`);
  if (!response.ok()) return { status: response.status(), json: false, token: null };
  const session = (await response.json().catch(() => undefined)) as
    | { accessToken?: string }
    | null
    | undefined;
  return {
    status: response.status(),
    json: session !== undefined,
    token: session?.accessToken ?? null,
  };
}

/**
 * Zugriffstoken der angemeldeten Sitzung; `null` ohne Sitzung, bei einem Fehlerstatus oder einer Antwort, die kein
 * JSON ist. Antwortet Setapp gar nicht, wirft es
 */
async function accessToken(request: APIRequestContext): Promise<string | null> {
  return (await readSession(request)).token;
}

/**
 * Im Abruf: Sitzung ohne Token heißt „Anmeldung nötig“; eine Antwort mit Fehlerstatus oder ohne JSON (etwa eine
 * Wartungsseite) ist ein gewöhnlicher Fehler
 */
async function requireToken(request: APIRequestContext): Promise<string> {
  const { status, json, token } = await readSession(request);
  if (status >= 400) throw new Error(`Setapp session: HTTP ${status}`);
  if (!json) throw new Error("Setapp session: unexpected answer (no JSON)");
  if (!token) throw new LoginRequiredError("Not signed in to Setapp: please log in again");
  return token;
}

/** Ohne `accept: application/json` antwortet die API ohne `data` */
const apiHeaders = (token: string) => ({
  authorization: `Bearer ${token}`,
  accept: "application/json",
});

/**
 * Bezahlte Quittungen ab `since` als Rechnungen; Datum in UTC wie die Zeitstempel der API. Fehlen einer
 * Quittung im Zeitraum Kennung, Datum, Betrag oder Währung, ist das ein Fehler statt einer stillen Lücke.
 */
export function toInvoices(list: SetappInvoice[], since: string): InvoiceRef[] {
  const invoices: InvoiceRef[] = [];
  for (const [index, i] of list.entries()) {
    if (!Number.isFinite(i.payment_date)) throw new Error(`Receipt ${index + 1}: no date`);
    const date = new Date(i.payment_date * 1000).toISOString().slice(0, 10);
    if (date < since || i.status !== "paid") continue;
    if (!i.id) throw new Error(`Receipt from ${date}: no ID`);
    if (!Number.isFinite(i.amount)) throw new Error(`Receipt from ${date}: no amount`);
    if (!i.currency) throw new Error(`Receipt from ${date}: no currency`);
    invoices.push({
      id: i.id,
      date,
      total: Math.round(i.amount * 100),
      currency: i.currency.toUpperCase(),
      title: "Setapp membership",
    });
  }
  return invoices;
}

/**
 * Adresse der Paddle-Rechnungsseite zu einer Quittung. Setapp leitet `…/download` dorthin um; das Token geht
 * als Header mit, damit es weder in einer Adresse noch in einer Fehlermeldung des Browsers landet.
 */
export async function receiptUrl(
  request: APIRequestContext,
  id: string,
  token: string,
): Promise<string> {
  const response = await request.get(`${USER_API}/invoices/${encodeURIComponent(id)}/download`, {
    headers: { authorization: `Bearer ${token}` },
    maxRedirects: 0,
  });
  const location = response.headers().location ?? "";
  const host = location.startsWith("https://") ? new URL(location).host : "";
  if (host !== PADDLE_HOST) {
    throw new Error(`Receipt does not lead to Paddle (HTTP ${response.status()})`);
  }
  return location;
}

/**
 * Kurzbeschreibung der Seite für Fehlermeldungen: Pfad, Überschriften, Knöpfe, Eingabefelder. Texte mit „@“
 * (die E-Mail des Nutzers) bleiben draußen.
 */
async function describePage(page: Page): Promise<string> {
  const texts = async (role: "heading" | "button") =>
    (
      await page
        .getByRole(role)
        .allInnerTexts()
        .catch(() => [])
    )
      .map((t) => t.trim().replace(/\s+/g, " ").slice(0, 60))
      .filter((t) => t && !t.includes("@"))
      .slice(0, 6);
  const inputs = await page
    .locator("input:visible")
    .evaluateAll((list) => list.map((i) => (i as HTMLInputElement).type))
    .catch(() => []);
  const alerts = (
    await page
      .getByRole("alert")
      .allInnerTexts()
      .catch(() => [])
  )
    .map((t) => t.trim().replace(/\s+/g, " ").slice(0, 120))
    .filter((t) => t && !t.includes("@"));
  const frames = page
    .frames()
    .map((f) => new URL(f.url() || "about:blank").host)
    .filter(Boolean);
  return [
    `path ${new URL(page.url()).pathname}`,
    `headings ${JSON.stringify(await texts("heading"))}`,
    `buttons ${JSON.stringify(await texts("button"))}`,
    `inputs ${JSON.stringify(inputs)}`,
    `alerts ${JSON.stringify(alerts)}`,
    `frames ${JSON.stringify([...new Set(frames)])}`,
  ].join("; ");
}

/** Schließt das Cookie-Banner, falls es die Seite verdeckt (lehnt alle optionalen Cookies ab) */
async function rejectCookies(page: Page) {
  // Das Banner erscheint erst kurz nach dem Laden
  const reject = page.getByRole("button", { name: "Reject all" });
  if (
    await reject.waitFor({ timeout: 5000 }).then(
      () => true,
      () => false,
    )
  ) {
    await reject.click();
    await reject.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  }
}

export default defineBrowserRecipe({
  id: "setapp",
  name: "Setapp",
  version: "1.0.1",
  loginUrl: `${ACCOUNT}/signin`,
  hosts: ["account.setapp.com", "user-api.setapp.com", PADDLE_HOST],

  async isLoggedIn({ context }) {
    const token = await accessToken(context.request);
    if (!token) return false;
    // Ein abgelaufenes Token steht noch in der Sitzung; erst die API sagt, ob es gilt
    const me = await context.request.get("https://user-api.setapp.com/v2/me", {
      headers: apiHeaders(token),
    });
    return me.ok();
  },

  async login({ page, step, mail }, { username }) {
    await step("Open login page", async () => {
      await page.goto(`${ACCOUNT}/signin`);
      await rejectCookies(page);
    });
    await step("Enter email", async () => {
      await page
        .getByRole("textbox", { name: /email/i })
        .or(page.getByPlaceholder(/email/i))
        .first()
        .fill(username);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
    });
    // Setapp schickt einen Einmalcode per Mail; ein Captcha an dieser Stelle beendet den automatischen Login
    await step("Wait for code entry", async () => {
      await page
        .waitForFunction(
          (email) => {
            const inputs = [...document.querySelectorAll("input")].filter(
              (i) => i.offsetParent !== null && i.type !== "checkbox" && i.type !== "hidden",
            );
            return inputs.length > 0 && !inputs.some((i) => i.value === email);
          },
          username,
          { timeout: 20_000 },
        )
        .catch(async () => {
          throw new Error(
            `Setapp did not ask for a code (captcha?): please log in in the login window [${await describePage(page)}]`,
          );
        });
    });
    const code = await mail.code({
      from: "service.setapp.com",
      label: "Sign-in code from Setapp's email",
    });
    await step("Enter code", async () => {
      // Ein Feld oder ein Feld je Ziffer: Tippen füllt beides
      await page.getByRole("textbox").first().click();
      await page.keyboard.type(code, { delay: 50 });
      // Angemeldet ist erst, wer ein Token hat; die Adresse allein sagt das nicht
      const signedIn = async (seconds: number) => {
        for (let i = 0; i < seconds; i++) {
          if (await accessToken(page.context().request)) return true;
          await page.waitForTimeout(1000);
        }
        return false;
      };
      if (await signedIn(10)) return;
      const submit = page.getByRole("button", { name: /^(Continue|Sign in|Verify|Log in)$/ });
      if (await submit.isVisible().catch(() => false)) await submit.click();
      if (!(await signedIn(20))) {
        throw new Error("Setapp did not accept the code: please log in in the login window");
      }
    });
  },

  async listInvoices({ context, step, log }, { since }) {
    const token = await step("Read session", () => requireToken(context.request));
    const invoices = await step("Read receipts", async () => {
      const response = await context.request.get(`${USER_API}/invoices`, {
        headers: apiHeaders(token),
      });
      if (!response.ok()) throw new Error(`Receipts: HTTP ${response.status()}`);
      const json = (await response.json()) as { data?: SetappInvoice[] };
      if (!Array.isArray(json.data)) throw new Error("Receipts: unexpected answer");
      return toInvoices(json.data, since);
    });
    log(`${invoices.length} receipts`);
    return invoices;
  },

  async download({ page, context, step }, invoice) {
    const url = await step("Find receipt", async () =>
      receiptUrl(context.request, invoice.id, await requireToken(context.request)),
    );
    await step("Open receipt", async () => {
      const heading = page.getByRole("heading", { name: /^Order #/ });
      await page.goto(url);
      // Paddle bleibt selten leer hängen; ein zweiter Aufruf lädt die Seite dann
      await heading.waitFor({ timeout: 20_000 }).catch(async () => {
        await page.goto(url);
        await heading.waitFor({ timeout: 20_000 });
      });
    });
    return step("Print receipt as PDF", async () => {
      await page.emulateMedia({ media: "print" });
      // page.pdf() geht nur headless; Abgeholt ruft headless ab
      const pdf = await page.pdf({ format: "A4", printBackground: true });
      await page.emulateMedia({ media: null });
      return { bytes: new Uint8Array(pdf), filename: `setapp-${invoice.id}.pdf` };
    });
  },
});
