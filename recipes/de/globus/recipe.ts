/**
 * GLOBUS Markthallen: digitale Kassenbons aus „Mein Globus“ › Digitaler Kassenbon.
 *
 * Die Seite zeigt die Bons mit Kennung, Datum und Summe; „Anzeigen“ öffnet einen Bon, „Originalbon downloaden“ holt
 * das PDF beim Dienstleister anybill (`app.anybill.de/api/v4/receipt/<Kennung>/pdf`) mit dem Zugriffstoken der Seite.
 * Das Rezept bedient die Seite und liest die Antwort mit; das Token fasst es nicht an.
 *
 * Das Rezept blättert nicht: 57 Bons aus den Jahren 2023 bis 2026 standen auf einer Seite (geprüft 2026-12).
 *
 * Neben „Anzeigen“ und „Originalbon downloaden“ liegen „Löschen“-Knöpfe: nur über Klasse und Kennung klicken, nie über
 * die Position. anybill erzeugt das PDF bei jedem Abruf neu, zwei Abrufe desselben Bons sind nie byte-gleich.
 */
import type { Page, Response } from "playwright";
import {
  defineBrowserRecipe,
  type InvoiceRef,
  LoginRequiredError,
} from "../../../src/recipe/contract.ts";

const SITE = "https://www.globus.de";
const RECEIPTS = `${SITE}/kundenprogramme/mein-globus/digitaler-kassenbon.php`;
const LOGIN = `${SITE}/kundenprogramme/mein_globus_login.php`;
const PDF_HOST = "app.anybill.de";
/** Wartezeit in ms; veränderbar, damit die Tests nicht warten */
export const WAITS = { receipts: 20_000 };

/** Ein Bon, wie ihn die Liste zeigt */
export interface GlobusReceipt {
  id: string;
  /** etwa "23.12.2026" */
  date: string;
  /** etwa "1.105,57" */
  amount: string;
}

/** Bons ab `since`, je Kennung einmal; ein unlesbarer Bon ist ein Fehler statt einer stillen Lücke. */
export function toInvoices(receipts: GlobusReceipt[], since: string): InvoiceRef[] {
  const invoices = new Map<string, InvoiceRef>();
  for (const [index, receipt] of receipts.entries()) {
    const d = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(receipt.date);
    if (!d) throw new Error(`Kassenbon ${index + 1}: kein Datum`);
    const date = `${d[3]}-${d[2]}-${d[1]}`;
    if (date < since) continue;
    if (!/^[0-9a-f-]{36}$/i.test(receipt.id))
      throw new Error(`Kassenbon vom ${date}: keine Kennung`);
    if (!/^-?\d{1,3}(\.?\d{3})*,\d{2}$/.test(receipt.amount))
      throw new Error(`Kassenbon vom ${date}: kein Betrag`);
    invoices.set(receipt.id, {
      id: receipt.id,
      date,
      total: Number(receipt.amount.replace(/[.,]/g, "")),
      title: `Globus Kassenbon ${receipt.date}`,
    });
  }
  return [...invoices.values()];
}

/** Öffnet die Bons; false ohne Sitzung: Dann leitet Globus auf eine andere Seite um (geprüft 2026-12) */
async function openReceipts(page: Page): Promise<boolean> {
  const answer = await page.goto(RECEIPTS);
  // Ein Ausfall ist ein Fehler, keine Abmeldung
  if (answer && answer.status() >= 400) throw new Error(`Mein Globus: HTTP ${answer.status()}`);
  return page.url().startsWith(RECEIPTS);
}

/** Öffnet die Bons und wartet auf den ersten; eine Liste ohne Bon ist ein Fehler, keine Abmeldung */
async function showReceipts(page: Page): Promise<void> {
  if (!(await openReceipts(page))) throw new LoginRequiredError("Nicht bei Globus angemeldet");
  await page
    .locator('.bon[id^="bill_"]')
    .first()
    .waitFor({ state: "attached", timeout: WAITS.receipts })
    .catch(() => {
      throw new Error("Kein Kassenbon in der Liste");
    });
}

function isPdf(response: Response, id: string): boolean {
  if (response.request().method() !== "GET") return false;
  const url = new URL(response.url());
  return url.hostname === PDF_HOST && url.pathname.endsWith(`/receipt/${id}/pdf`);
}

export default defineBrowserRecipe({
  id: "globus-de",
  name: "Globus",
  version: "1.0.0",
  loginUrl: LOGIN,
  hosts: ["www.globus.de", PDF_HOST],

  async isLoggedIn({ page }) {
    return openReceipts(page);
  },

  async listInvoices({ page, step }, { since }) {
    await step("Kassenbons öffnen", () => showReceipts(page));
    const receipts = await step("Kassenbons lesen", () =>
      page.locator('.bon[id^="bill_"]').evaluateAll((items) =>
        items.map((item) => ({
          id: item.id.replace("bill_", ""),
          date: item.querySelector(".billTeaserDate")?.textContent?.trim() ?? "",
          amount: item.querySelector(".amount")?.textContent?.trim() ?? "",
        })),
      ),
    );
    return toInvoices(receipts, since);
  },

  async download({ page, step }, invoice) {
    // Jeder Bon auf frisch geladener Seite: So ist nie noch der Dialog eines anderen Bons offen
    await step("Kassenbons öffnen", () => showReceipts(page));
    const button = page.locator("button.downloadBon:visible");
    await step("Kassenbon anzeigen", async () => {
      await page.locator(`button.showBill[data-id="${invoice.id}"]:visible`).first().click();
      await button.first().waitFor({ timeout: 20_000 });
    });
    const bytes = await step("Originalbon laden", async () => {
      const [response] = await Promise.all([
        page.waitForResponse((r) => isPdf(r, invoice.id), { timeout: 30_000 }),
        button.first().click(),
      ]);
      if (response.status() !== 200) throw new Error(`HTTP ${response.status()}`);
      return new Uint8Array(await response.body());
    });
    return { bytes, filename: `globus-${invoice.date}.pdf` };
  },
});
