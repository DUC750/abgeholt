/**
 * smartmobil.de: Monatsrechnungen aus der Servicewelt, Rechnungen › „Rechnung vom …“. Die Seite
 * enthält alle Jahre (der Jahreswähler blendet nur um); je Monat gibt es die Rechnung und den
 * Einzelverbindungsnachweis als PDF. Abgeholt nimmt nur die Rechnung.
 */
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const BASE = "https://service.smartmobil.de";
const INVOICES = `${BASE}/mytariff/invoice/showAll`;

interface SmartmobilInvoiceData {
  path: string;
}

export default defineBrowserRecipe({
  id: "smartmobil-de",
  name: "smartmobil.de",
  version: "1.0.1",
  loginUrl: `${BASE}/`,

  async isLoggedIn({ page }) {
    await page.goto(INVOICES);
    // Ohne Sitzung leitet die Servicewelt auf die Login-Seite (/) um
    return new URL(page.url()).pathname === "/mytariff/invoice/showAll";
  },

  async listInvoices({ page, step }, { since }) {
    await step("Rechnungen öffnen", async () => {
      await page.goto(INVOICES);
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
    return step("Rechnungen prüfen", () =>
      entries.flatMap((entry) => {
        if (!entry.summary.includes("Rechnung vom")) return [];
        const m = entry.summary.match(/Rechnung vom (\d{2})\.(\d{2})\.(\d{4})/);
        if (!m) throw new Error("Rechnung ohne lesbares Datum");
        const date = `${m[3]}-${m[2]}-${m[1]}`;
        if (!entry.path) {
          if (date < since) return [];
          throw new Error(`Rechnung vom ${m[1]}.${m[2]}.${m[3]} ohne Link „Rechnung“`);
        }
        const id = entry.path.split("/").pop() ?? entry.path;
        return [
          {
            id,
            date,
            title: `smartmobil Rechnung ${m[2]}/${m[3]}`,
            data: { path: entry.path } satisfies SmartmobilInvoiceData,
          },
        ];
      }),
    );
  },

  async download({ step, fetchFile }, invoice) {
    const { path } = invoice.data as SmartmobilInvoiceData;
    const file = await step("Rechnung herunterladen", () => fetchFile(path));
    if (file.status !== 200) throw new Error(`HTTP ${file.status}`);
    return { bytes: file.bytes, filename: `smartmobil-${invoice.date}.pdf` };
  },
});
