import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const HOME = "https://www.hdi.de/kundenwelt/postfach/";
const API = HOME + "api/inbox";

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
    const invoices: InvoiceRef[] = [];
    const seen = new Set<string>();
    for (let n = 1; ; n++) {
      const rows = await step("Posteingang lesen", async () => {
        const pending = page.waitForResponse((r) => r.url() === API + "?page=" + n + "&size=50", {
          timeout: 15000,
        });
        if (n === 1) await page.goto(HOME);
        else await page.getByRole("button", { name: String(n), exact: true }).click();
        const res = await pending;
        return res.json();
      });
      if (!Array.isArray(rows)) throw new Error("Dokumentliste fehlt");
      for (const row of rows) {
        const { documentReferenceId: id, dateOfReceipt, subject } = row;
        if (!subject || !dateOfReceipt || !Number.isFinite(Date.parse(dateOfReceipt)))
          throw new Error("Betreff oder Eingangsdatum fehlt");
        const date = new Date(dateOfReceipt).toLocaleDateString("sv-SE", {
          timeZone: "Europe/Berlin",
        });
        if (date < since || !/^Rechnung zum Vertrag$/i.test(subject)) continue;
        if (!id || seen.has(id)) throw new Error("Dokumentkennung fehlt oder doppelt");
        seen.add(id);
        invoices.push({
          id,
          date,
          title: "HDI Rechnung zum Vertrag",
          data: { contract: row.contractInfo },
        });
      }
      if (rows.length < 50) break;
    }
    return invoices;
  },

  async download({ page, step }, invoice) {
    return step("Rechnung öffnen", async () => {
      const date = invoice.date.split("-").reverse().join(".");
      await page.goto(HOME);
      const row = page
        .getByRole("row")
        .filter({ hasText: date })
        .filter({ hasText: "Rechnung zum Vertrag" })
        .filter({ hasText: (invoice.data as { contract: string }).contract });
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
