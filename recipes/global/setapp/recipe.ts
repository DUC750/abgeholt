/**
 * Setapp: Quittungen der Mitgliedschaft aus Purchases › Setapp Membership › Receipts. Die Seite lädt sie über die
 * interne API `user-api.setapp.com/v1/invoices` mit dem Zugriffstoken der Sitzung (`/api/session/access-token`).
 * Angemeldet wird über MacPaw ID (id.macpaw.com). Jede Quittung ist eine Rechnungsseite bei Paddle
 * (my.paddle.com/receipt/…) ohne PDF-Variante; das Rezept druckt sie als PDF.
 */
import type { APIRequestContext, Locator, Page } from "playwright";
import {
  defineBrowserRecipe,
  type InvoiceRef,
  LoginRequiredError,
} from "../../../src/recipe/contract.ts";

const ACCOUNT = "https://account.setapp.com";
const USER_API = "https://user-api.setapp.com/v1";
const PADDLE_HOST = "my.paddle.com";
const MACPAW_ID = "id.macpaw.com";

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
 * Zugriffstoken der Sitzung: Die Seite holt es per POST von `/api/session/access-token` (gilt eine Stunde). Ohne
 * Anmeldung antwortet Setapp mit 401; das heißt hier `token: null`
 */
async function readSession(
  request: APIRequestContext,
): Promise<{ status: number; json: boolean; token: string | null }> {
  // Ohne `origin` antwortet Setapp immer mit 403, auch angemeldet
  const response = await request.post(`${ACCOUNT}/api/session/access-token`, {
    headers: { origin: ACCOUNT },
  });
  if (response.status() === 401) return { status: 401, json: true, token: null };
  if (!response.ok()) return { status: response.status(), json: false, token: null };
  const session = (await response.json().catch(() => undefined)) as
    | { accessToken?: string }
    | null
    | undefined;
  return {
    status: response.status(),
    json: session !== undefined,
    token: session?.accessToken || null,
  };
}

/**
 * Zugriffstoken der angemeldeten Sitzung; `null` ohne Sitzung, bei einem Fehlerstatus oder einer Antwort, die kein
 * JSON ist. Antwortet Setapp gar nicht, wirft es
 */
async function accessToken(request: APIRequestContext): Promise<string | null> {
  return (await readSession(request)).token;
}

/** Ein abgelaufenes Token steht noch in der Sitzung; erst die API sagt, ob es gilt */
async function sessionValid(request: APIRequestContext): Promise<boolean> {
  const token = await accessToken(request);
  if (!token) return false;
  const me = await request.get("https://user-api.setapp.com/v2/me", { headers: apiHeaders(token) });
  return me.ok();
}

/**
 * Im Abruf: keine Sitzung heißt „Anmeldung nötig“; eine Antwort mit anderem Fehlerstatus oder ohne JSON (etwa eine
 * Wartungsseite) ist ein gewöhnlicher Fehler
 */
async function requireToken(request: APIRequestContext): Promise<string> {
  const { status, json, token } = await readSession(request);
  if (token) return token;
  if (status === 401 || (json && status < 400)) {
    throw new LoginRequiredError("Not signed in to Setapp: please log in again");
  }
  if (status >= 400) throw new Error(`Setapp session: HTTP ${status}`);
  throw new Error("Setapp session: unexpected answer (no JSON)");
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

/**
 * Schließt das Cookie-Banner von MacPaw ID, falls es die Seite verdeckt. Es erscheint erst kurz nach dem Laden; „Close“
 * lässt nur die nötigen Cookies zu
 */
async function closeCookieBanner(page: Page) {
  const close = page
    .getByRole("region", { name: /privacy|Datenschutz/i })
    .getByRole("button", { name: /^(Close|Schließen)$/ });
  if (
    await close.waitFor({ timeout: 5000 }).then(
      () => true,
      () => false,
    )
  ) {
    await close.click();
    await close.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  }
}

/** Beschriftungen von MacPaw ID auf Englisch und Deutsch, je nach Sprache des Browsers */
const LABEL = {
  continue: /^(Continue|Weiter)$/,
  signIn: /^(Sign in|Anmelden)$/,
  useCode: /sign-in code|Anmeldecode|Code verwenden/i,
};
/**
 * Passwort bei MacPaw ID abschicken. Angenommen: Die Seite verlässt die Anmeldung (Passkey-Angebot oder zurück zu
 * Setapp). Abgelehnt: Das Passwortfeld meldet einen Fehler. Sonst (Captcha, zweiter Faktor) „unknown“
 */
async function submitPassword(
  page: Page,
  password: string,
): Promise<"accepted" | "rejected" | "unknown"> {
  assertMacPaw(page);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole("button", { name: LABEL.signIn }).click();
  const accepted = page
    .waitForURL(
      (url) =>
        url.host === new URL(ACCOUNT).host ||
        (url.host === MACPAW_ID && /passkey|consent|terms/i.test(url.pathname)),
      {
        timeout: 20_000,
      },
    )
    .then(() => "accepted" as const);
  const rejected = page
    .locator('input[type="password"][aria-invalid="true"]')
    .or(page.getByText(/incorrect|invalid|wrong password|falsch|ungültig/i))
    .first()
    .waitFor({ timeout: 20_000 })
    .then(() => "rejected" as const);
  return Promise.any([accepted, rejected]).catch(() => "unknown" as const);
}

/** Vor jeder Eingabe: E-Mail, Passwort und Code gehen nur an MacPaw ID, nicht an eine Seite, auf die es umleitet */
function assertMacPaw(page: Page) {
  const url = new URL(page.url());
  if (url.protocol !== "https:" || url.host !== MACPAW_ID)
    throw new Error(`Not on MacPaw ID but on ${url.host}: please log in in the login window`);
}

/** Einmalcode eintippen; oft schickt die Seite ihn dann selbst ab, sonst ein Klick auf den Knopf */
async function typeCode(page: Page, codeField: Locator, code: string) {
  // Ein Feld oder ein Feld je Ziffer: Tippen füllt beides
  assertMacPaw(page);
  await codeField.click();
  await page.keyboard.type(code, { delay: 50 });
  await page.waitForTimeout(2000);
  const submit = page.getByRole("button", {
    name: /^(Continue|Weiter|Sign in|Anmelden|Verify|Bestätigen)$/,
  });
  if (
    new URL(page.url()).pathname.includes("sign-in") &&
    (await submit.isEnabled({ timeout: 1000 }).catch(() => false))
  ) {
    await submit.click({ timeout: 5000 }).catch(() => {});
  }
}

export default defineBrowserRecipe({
  id: "setapp",
  name: "Setapp",
  version: "1.1.0",
  loginUrl: `${ACCOUNT}/signin`,
  loginMethods: {
    password: "auto",
    "email-code": "auto",
    google: "window",
    apple: "window",
    passkey: "window",
  },
  hosts: [MACPAW_ID, "account.setapp.com", "user-api.setapp.com", PADDLE_HOST],

  isLoggedIn: ({ context }) => sessionValid(context.request),

  async login({ page, step, mail }, { method, username, password }) {
    const signedIn = async () =>
      new URL(page.url()).host === new URL(ACCOUNT).host &&
      (await sessionValid(page.context().request));

    const emailField = page
      .getByRole("textbox", { name: /e-?mail/i })
      .or(page.getByPlaceholder(/e-?mail/i))
      .first();

    const alreadySignedIn = await step("Open login page", async () => {
      // account.setapp.com leitet zur Anmeldung bei MacPaw ID (id.macpaw.com) weiter. Gilt die Sitzung bei MacPaw ID
      // noch, kommt die Seite ohne Eingabe gleich zurück
      await page.goto(`${ACCOUNT}/signin`);
      for (const _ of Array.from({ length: 20 })) {
        // Erst das Feld zählt: Mit gültiger Sitzung bei MacPaw ID ist dessen Seite nur kurz zu sehen
        if (new URL(page.url()).host === MACPAW_ID && (await emailField.isVisible())) {
          await closeCookieBanner(page);
          return false;
        }
        if (await signedIn()) return true;
        await page.waitForTimeout(1000);
      }
      throw new Error(`MacPaw ID did not open [${await describePage(page)}]`);
    });
    if (alreadySignedIn) return;

    await step("Enter email", async () => {
      assertMacPaw(page);
      await emailField.fill(username);
      await page.getByRole("button", { name: LABEL.continue }).click();
    });
    const passwordField = page.locator('input[type="password"]');
    const codeButton = page.getByRole("button", { name: LABEL.useCode });
    await step("Wait for sign-in options", async () => {
      await passwordField
        .or(codeButton)
        .first()
        .waitFor({ timeout: 20_000 })
        .catch(async () => {
          throw new Error(
            `MacPaw ID did not ask for a password or code (captcha?): please log in in the login window [${await describePage(page)}]`,
          );
        });
    });

    if (method === "password") {
      const outcome = await step("Enter password", async () => {
        if (!(await passwordField.isVisible())) {
          throw new Error(
            'MacPaw ID offers no password for this account: choose "Code by e-mail" at the account',
          );
        }
        return submitPassword(page, password);
      });
      if (outcome === "rejected") {
        // Kein zweiter Versuch und kein stiller Wechsel zum Code: Jeder Fehlversuch zählt bei MacPaw ID
        throw new Error(
          'MacPaw ID rejected the password: correct it at the account or choose "Code by e-mail" there',
        );
      }
      if (outcome === "unknown") {
        throw new Error(
          `MacPaw ID did not finish the password sign-in (captcha?): please log in in the login window [${await describePage(page)}]`,
        );
      }
    } else {
      const codeField = page
        .locator('input[autocomplete="one-time-code"], input[name*="code" i]')
        .first();
      await step("Request code", async () => {
        await codeButton.click();
        await codeField.waitFor({ timeout: 20_000 });
      });
      const code = await mail.code({
        from: "support@macpaw.com",
        subject: /code/i,
        label: "Sign-in code from the MacPaw ID email",
      });
      await step("Enter code", () => typeCode(page, codeField, code));
    }

    await step("Finish sign-in", async () => {
      // Nach der Anmeldung bietet MacPaw ID einen Passkey an; das Rezept überspringt ihn. Neue Nutzungsbedingungen
      // nimmt das Rezept nicht an: Das muss der Nutzer im Login-Fenster selbst tun
      const skipPasskey = page.locator('[data-qa="passkey-setup-skip"]');
      for (const _ of Array.from({ length: 40 })) {
        if (await signedIn()) return;
        if (await skipPasskey.isVisible().catch(() => false)) {
          await skipPasskey.click().catch(() => {});
        } else if (/consent|terms/i.test(new URL(page.url()).pathname)) {
          throw new Error(
            "MacPaw ID asks to accept its terms: please log in once in the login window",
          );
        }
        await page.waitForTimeout(1000);
      }
      throw new Error(
        `Setapp sign-in did not finish: please log in in the login window [${await describePage(page)}]`,
      );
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
