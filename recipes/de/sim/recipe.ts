/**
 * sim.de: Monatsrechnungen aus der Servicewelt, Rechnungen › „Rechnung vom …“. Die Seite
 * enthält alle Jahre (der Jahreswähler blendet nur um); je Monat gibt es die Rechnung und den
 * Einzelverbindungsnachweis als PDF. Abgeholt nimmt nur die Rechnung.
 * Gleiche Servicewelt wie recipes/de/smartmobil/, andere Domain.
 */
import type { Page } from "playwright";
import {
  defineBrowserRecipe,
  type InvoiceRef,
  LoginRequiredError,
} from "../../../src/recipe/contract.ts";

const HOST = "service.sim.de";
const BASE = `https://${HOST}`;
const INVOICES = `${BASE}/mytariff/invoice/showAll`;

interface SimInvoiceData {
  path: string;
}

/** Eine Gruppe der Seite: Überschrift und Link „Rechnung“, null ohne Link */
export interface SimEntry {
  summary: string;
  path: string | null;
}

/**
 * Rechnungen ab `since`; fehlt einer das Datum oder der Link, ist das ein Fehler statt einer Lücke. Als Rechnung zählt
 * eine Gruppe mit „Rechnung vom“ in der Überschrift oder mit einem Link „Rechnung“.
 */
export function toInvoices(entries: SimEntry[], since: string): InvoiceRef[] {
  const invoices = entries.filter(
    (entry) => entry.summary.includes("Rechnung vom") || entry.path !== null,
  );
  if (invoices.length === 0) throw new Error("Keine Rechnung in der Liste");
  return invoices.flatMap(({ summary, path }) => {
    const m = /Rechnung vom (\d{2})\.(\d{2})\.(\d{4})/.exec(summary);
    if (!m) throw new Error("Rechnung ohne Datum");
    const date = `${m[3]}-${m[2]}-${m[1]}`;
    if (date < since) return [];
    const id = path?.split("/").pop();
    if (!path || !id) throw new Error(`Rechnung vom ${date}: kein Link`);
    return [
      {
        id,
        date,
        title: `sim.de Rechnung ${m[2]}/${m[3]}`,
        data: { path } satisfies SimInvoiceData,
      },
    ];
  });
}

/** Öffnet die Rechnungen; false ohne Sitzung: Dann leitet die Servicewelt auf die Login-Seite (/) um */
async function openInvoices(page: Page): Promise<boolean> {
  await page.goto(INVOICES);
  return new URL(page.url()).pathname === "/mytariff/invoice/showAll";
}

/** Zugangsdaten gehen nur an die Servicewelt, nie an eine Seite, auf die sie umgeleitet hat */
function assertLoginPage(page: Page): void {
  const { protocol, host } = new URL(page.url());
  if (protocol !== "https:" || host !== HOST) {
    throw new Error(`Login: unerwartete Seite ${host}, Zugangsdaten nicht eingegeben`);
  }
}

export default defineBrowserRecipe({
  id: "sim-de",
  name: "sim.de",
  version: "1.1.0",
  loginUrl: `${BASE}/`,
  hosts: [HOST],

  async isLoggedIn({ page }) {
    return openInvoices(page);
  },

  async login({ page, step }, { username, password }) {
    const passwordField = page.getByRole("textbox", { name: "Servicewelt-Passwort" });
    await step("Login-Seite öffnen", async () => {
      await page.goto(`${BASE}/`);
      await passwordField.waitFor({ timeout: 20_000 }).catch(() => {
        throw new Error(
          "sim.de zeigt kein Login-Formular (Captcha?): bitte im Login-Fenster anmelden",
        );
      });
    });
    await step("Zugangsdaten eingeben", async () => {
      // Beide Felder vor der Adressprüfung festhalten: Wechselt die Seite danach, scheitert die Eingabe,
      // statt auf der neuen Seite ein gleichnamiges Feld zu füllen
      const usernameInput = await page
        .getByRole("textbox", { name: "Benutzername" })
        .elementHandle();
      const passwordInput = await passwordField.elementHandle();
      assertLoginPage(page);
      await usernameInput?.fill(username);
      await passwordInput?.fill(password);
    });
    await step("Anmeldung abschließen", async () => {
      // „Login“ ist ein Link, der das Formular abschickt: erst die Antwort abwarten, dann die Sitzung prüfen.
      // Lädt nach dem Klick keine neue Seite, entscheidet ebenfalls die Sitzung
      const answered = page.waitForEvent("load", { timeout: 30_000 }).catch(() => null);
      await Promise.all([answered, page.getByRole("link", { name: "Login", exact: true }).click()]);
      // Nur ein Versuch: Weitere mit falschem Passwort könnten den Zugang sperren
      if (!(await openInvoices(page))) {
        throw new Error(
          "sim.de hat die Anmeldung nicht angenommen (Passwort, zweiter Faktor oder Captcha?): bitte im Login-Fenster anmelden",
        );
      }
    });
  },

  async listInvoices({ page, step }, { since }) {
    await step("Rechnungen öffnen", async () => {
      if (!(await openInvoices(page))) throw new LoginRequiredError("Nicht bei sim.de angemeldet");
      await page
        .getByRole("heading", { name: "Rechnungen", level: 2 })
        .waitFor({ timeout: 20_000 });
    });
    const entries = await step("Rechnungen lesen", () =>
      // Auch die ausgeblendeten Jahre: deshalb über das DOM, nicht über Rollen
      page.locator("details").evaluateAll((items) =>
        items.map((item) => ({
          summary: item.querySelector("summary")?.textContent?.trim() ?? "",
          path:
            [...item.querySelectorAll("a")]
              .find((a) => a.textContent?.trim() === "Rechnung")
              ?.getAttribute("href") ?? null,
        })),
      ),
    );
    return step("Rechnungen prüfen", () => toInvoices(entries, since));
  },

  async download({ page, step, fetchFile }, invoice) {
    const { path } = invoice.data as SimInvoiceData;
    const file = await step("Rechnung herunterladen", async () => {
      const answer = await fetchFile(path);
      if (answer.status !== 200) throw new Error(`HTTP ${answer.status}`);
      if (!answer.contentType.includes("text/html")) return answer;
      // Eine Seite statt der Datei: ohne Sitzung die Login-Seite, sonst ein Fehler des Portals
      if (!(await openInvoices(page))) throw new LoginRequiredError("Nicht bei sim.de angemeldet");
      throw new Error("Die Antwort ist kein PDF");
    });
    return { bytes: file.bytes, filename: `sim-${invoice.date}.pdf` };
  },
});
