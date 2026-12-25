/**
 * Backblaze: invoices for Computer Backup and B2 Cloud Storage from the billing page (My Settings › Billing).
 * The page lists one year per request (`receiptDate`). "View and Print" posts a form that opens the invoice as an
 * HTML page in a new tab; name and address go into its fields "Company" and "Other" before it becomes a PDF.
 */
import type { Page } from "playwright";
import {
  defineBrowserRecipe,
  type InvoiceRef,
  LoginRequiredError,
} from "../../../src/recipe/contract.ts";

const BILLING = "https://secure.backblaze.com/billing_card.htm";
const LOGIN = "https://secure.backblaze.com/user_signin.htm";
const PRODUCTS = ["backup", "b2"];

interface BackblazeInvoiceData {
  /** Billing page of the product and year that lists the invoice */
  url: string;
}

interface Row {
  invoiceNumber: string;
  /** Time of the payment, YYYYMMDDhhmmss */
  timestamp: string;
  total: string;
  description: string;
  status: string;
}

async function openBilling(page: Page, url: string) {
  await page.goto(url);
  if (new URL(page.url()).pathname !== new URL(BILLING).pathname) {
    throw new LoginRequiredError("Backblaze asks for a new login");
  }
}

/** Products with a tab on the billing page; without tabs the page shows the only product */
async function readProducts(page: Page): Promise<string[]> {
  const hrefs = await page
    .locator('a[href*="billing_page="]')
    .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  const tabs = hrefs.map((href) => new URL(href, BILLING).searchParams.get("billing_page"));
  const products = PRODUCTS.filter((product) => tabs.includes(product));
  return products.length > 0 ? products : ["backup"];
}

async function readYears(page: Page): Promise<number[]> {
  const values = await page
    .locator("#receiptDateId option")
    .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
  return values.filter((value) => /^\d{4}$/.test(value)).map(Number);
}

async function readRows(page: Page): Promise<Row[]> {
  const found = await page.locator(".transaction").evaluateAll((rows) =>
    rows.map((row) => {
      const id = row
        .querySelector("a[data-reference-object-id]")
        ?.getAttribute("data-reference-object-id");
      const field = (name: string) =>
        (id && document.getElementById(`billing-${name}-${id}`)?.textContent?.trim()) || "";
      return {
        invoiceNumber: field("invoice-num"),
        timestamp: field("datestamp"),
        total: field("total"),
        description: field("description").replace(/\s+/g, " "),
        status: row.querySelector(".label")?.textContent?.trim() ?? "",
      };
    }),
  );
  // Sonst hieße ein umgebautes Seitenlayout „keine Rechnungen“
  if (found.length === 0 && (await page.locator('[id^="billing-invoice-num-"]').count()) > 0) {
    throw new Error("The invoices on the billing page could not be read");
  }
  return found;
}

/** Payments are positive, refunds negative; the page puts amounts in parentheses inconsistently */
function toCents(row: Row): number {
  const amount = row.total.match(/\$([\d,]+)\.(\d{2})/);
  if (!amount) throw new Error("Invoice without a readable total");
  const cents = Number((amount[1] ?? "").replace(/,/g, "")) * 100 + Number(amount[2]);
  // A minus sign marks a credit whatever the status says
  if (row.status === "Paid") return /-\s*\$/.test(row.total) ? -cents : cents;
  if (/refund|credit/i.test(row.status)) return -cents;
  throw new Error(`Unknown payment status "${row.status}"`);
}

function toInvoice(row: Row, url: string): InvoiceRef {
  const date = row.timestamp.match(/^(\d{4})(\d{2})(\d{2})\d{6}$/);
  if (!date) throw new Error("Invoice without a readable date");
  if (!row.invoiceNumber) throw new Error("Invoice without a number");
  return {
    id: row.invoiceNumber,
    date: `${date[1]}-${date[2]}-${date[3]}`,
    total: toCents(row),
    currency: "USD",
    title: `Backblaze ${row.description}`.trim(),
    data: { url } satisfies BackblazeInvoiceData,
  };
}

/** Opens the invoice in a new tab, titled "Invoice" instead of the default "Transactions" */
async function openInvoice(page: Page, invoiceNumber: string): Promise<Page> {
  const rowId = await page
    .locator('[id^="billing-invoice-num-"]')
    .evaluateAll(
      (fields, number) =>
        fields
          .find((field) => field.textContent?.trim() === number)
          ?.id.replace("billing-invoice-num-", "") ?? null,
      invoiceNumber,
    );
  if (!rowId) throw new Error("The billing page no longer lists this invoice");
  await page.locator('input[name="type_receipt"][id="invoice"]').evaluate((radio) => {
    (radio as HTMLInputElement).checked = true;
  });
  const [invoicePage] = await Promise.all([
    page.waitForEvent("popup"),
    page.locator(`a[data-reference-object-id="${rowId}"]`).click(),
  ]);
  try {
    await checkInvoicePage(invoicePage, invoiceNumber);
  } catch (error) {
    await invoicePage.close();
    throw error;
  }
  return invoicePage;
}

async function checkInvoicePage(invoicePage: Page, invoiceNumber: string) {
  await invoicePage.waitForLoadState("load");
  if (new URL(invoicePage.url()).pathname === new URL(LOGIN).pathname) {
    throw new LoginRequiredError("Backblaze asks for a new login");
  }
  if (!(await invoicePage.locator("body").textContent())?.includes(invoiceNumber)) {
    throw new Error("The page opened does not show this invoice");
  }
}

export default defineBrowserRecipe({
  id: "backblaze",
  name: "Backblaze",
  version: "1.0.0",
  loginUrl: LOGIN,
  hosts: ["secure.backblaze.com"],
  secrets: [
    { name: "billing_name", label: "Name or company on the invoice" },
    { name: "billing_address", label: "Address on the invoice (a comma starts a new line)" },
  ],

  async isLoggedIn({ page }) {
    await page.goto(BILLING);
    return new URL(page.url()).pathname === new URL(BILLING).pathname;
  },

  async listInvoices({ page, step, log }, { since }) {
    await step("Open billing", () => openBilling(page, BILLING));
    const products = await step("Read products", () => readProducts(page));
    const invoices: InvoiceRef[] = [];
    for (const product of products) {
      await step("Open product", () => openBilling(page, `${BILLING}?billing_page=${product}`));
      const years = await step("Read years", () => readYears(page));
      if (years.length === 0) throw new Error("The billing page shows no years");
      for (const year of years.filter((y) => y >= Number(since.slice(0, 4)))) {
        const url = `${BILLING}?billing_page=${product}&receiptDate=${year}`;
        await step("Open year", () => openBilling(page, url));
        const rows = await step("Read invoices", async () => {
          if ((await page.locator("#receiptDateId").inputValue()) !== String(year)) {
            throw new Error("The billing page shows another year");
          }
          return readRows(page);
        });
        // The running month of B2 is only an estimate, not an invoice yet
        const billed = rows.filter((row) => row.status !== "Estimate");
        invoices.push(...billed.map((row) => toInvoice(row, url)));
      }
    }
    log(`${invoices.length} invoices`);
    return invoices.filter((invoice) => invoice.date >= since);
  },

  async download({ page, step, secrets }, invoice) {
    const name = secrets.billing_name?.trim();
    const address = secrets.billing_address?.trim();
    if (!name || !address) {
      throw new Error("Enter the name and address for the invoice in the account in Abgeholt");
    }
    const { url } = invoice.data as BackblazeInvoiceData;
    await step("Open billing", () => openBilling(page, url));
    const invoicePage = await step("Open invoice", () => openInvoice(page, invoice.id));
    try {
      await step("Enter name and address", async () => {
        await invoicePage.locator('input[name="Company"]').fill(name);
        const lines = address.split(",").map((line) => line.trim());
        const other = invoicePage.locator('textarea[name="Other"]');
        await other.fill(lines.join("\n"));
        // Otherwise the text cursor ends up in the PDF
        await other.blur();
      });
      return await step("Print invoice as PDF", async () => {
        await invoicePage.emulateMedia({ media: "print" });
        // page.pdf() only works headless, which is how Abgeholt fetches
        const pdf = await invoicePage.pdf({
          format: "A4",
          printBackground: true,
          scale: 0.9,
          margin: { top: "10mm", right: "12mm", bottom: "10mm", left: "12mm" },
        });
        return { bytes: new Uint8Array(pdf), filename: `backblaze-${invoice.id}.pdf` };
      });
    } finally {
      await invoicePage.close();
    }
  },
});
