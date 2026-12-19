import type { Page } from "playwright";
import type { BaseContext, InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const HOME = "https://www.hdi.de/kundenwelt/postfach/";
const API = HOME + "api/inbox";
const PAGE_SIZE = 50;

interface InboxRow {
  documentReferenceId?: string;
  dateOfReceipt?: string;
  subject?: string;
  contractInfo?: string;
}

/**
 * Öffnet Seite n des Posteingangs (1 über die Adresse, sonst über den Knopf mit der Zahl) und liefert die Antwort
 * der Liste; null, wenn es keinen Knopf für die Seite gibt (etwa bei genau 50 Dokumenten).
 */
async function openInboxPage(page: Page, n: number): Promise<unknown> {
  const button = page.getByRole("button", { name: String(n), exact: true });
  const exists =
    n === 1 ||
    (await button.waitFor({ timeout: 5000 }).then(
      () => true,
      () => false,
    ));
  if (!exists) return null;
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url() === `${API}?page=${n}&size=${PAGE_SIZE}`, {
      timeout: 15000,
    }),
    n === 1 ? page.goto(HOME) : button.click(),
  ]);
  return res.json();
}

/** Liest Seite n und die folgenden; jeder Eintrag mit der Seite, auf der er steht (für download). */
async function readInbox(
  step: BaseContext["step"],
  page: Page,
  n = 1,
): Promise<{ row: InboxRow; n: number }[]> {
  const rows = await step("Posteingang lesen", () => openInboxPage(page, n));
  if (rows === null) return [];
  if (!Array.isArray(rows)) throw new Error("Dokumentliste fehlt");
  const here = rows.map((row: InboxRow) => ({ row, n }));
  return rows.length < PAGE_SIZE ? here : [...here, ...(await readInbox(step, page, n + 1))];
}

/** Blättert Knopf für Knopf wie readInbox bis zur Seite target. */
async function goToInboxPage(page: Page, target: number, n = 1): Promise<void> {
  if ((await openInboxPage(page, n)) === null) throw new Error(`Seite ${n} fehlt`);
  if (n < target) await goToInboxPage(page, target, n + 1);
}

export default defineBrowserRecipe({
  id: "hdi-de",
  name: "HDI",
  version: "1.0.1",
  hosts: ["www.hdi.de"],
  loginUrl: HOME,

  async isLoggedIn({ page, step }) {
    return step("Anmeldung prüfen", async () => {
      const inbox = page
        .waitForResponse((r) => r.url().startsWith(API + "?"), { timeout: 20000 })
        .catch(() => null);
      await page.goto(HOME);
      return (await inbox)?.ok() ?? false;
    });
  },

  async listInvoices({ page, step }, { since }) {
    const invoices = (await readInbox(step, page)).flatMap(({ row, n }): InvoiceRef[] => {
      const { documentReferenceId: id, dateOfReceipt, subject } = row;
      if (!subject || !dateOfReceipt || !Number.isFinite(Date.parse(dateOfReceipt)))
        throw new Error("Betreff oder Eingangsdatum fehlt");
      const date = new Date(dateOfReceipt).toLocaleDateString("sv-SE", {
        timeZone: "Europe/Berlin",
      });
      if (date < since || !/^Rechnung zum Vertrag$/i.test(subject)) return [];
      if (!id) throw new Error("Dokumentkennung fehlt oder doppelt");
      const title = "HDI Rechnung zum Vertrag";
      return [{ id, date, title, data: { contract: row.contractInfo, page: n } }];
    });
    if (new Set(invoices.map((i) => i.id)).size < invoices.length)
      throw new Error("Dokumentkennung fehlt oder doppelt");
    return invoices;
  },

  async download({ page, step }, invoice) {
    return step("Rechnung öffnen", async () => {
      const date = invoice.date.split("-").reverse().join(".");
      const { contract, page: inboxPage = 1 } = invoice.data as { contract: string; page?: number };
      // Die Seite des Posteingangs, auf der listInvoices die Rechnung fand
      await goToInboxPage(page, inboxPage);
      const row = page
        .getByRole("row")
        .filter({ hasText: date })
        .filter({ hasText: "Rechnung zum Vertrag" })
        .filter({ hasText: contract });
      const pdf = page
        .waitForResponse(
          (r) => r.url().startsWith(HOME) && r.headers()["content-type"]?.includes("pdf") === true,
          { timeout: 10000 },
        )
        .catch(() => null);
      await row.getByText("Rechnung zum Vertrag").click({ timeout: 8000 });
      const response = await pdf;
      if (!response) throw new Error("Kein PDF empfangen");
      return { bytes: await response.body(), filename: "hdi-" + invoice.id + ".pdf" };
    });
  },
});
