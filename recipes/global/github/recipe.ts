/**
 * GitHub: Rechnungen (und bei Erstattungen die Quittung) aus der Zahlungshistorie des persönlichen
 * Kontos (Settings › Billing › Payment history) und der Organisationen, die der Nutzer besitzt
 * (Organization settings › Billing › Payment history). Eine API für Rechnungen gibt es nicht; die
 * Billing-API liefert nur Verbrauchsdaten.
 */
import type { Page } from "playwright";
import { defineBrowserRecipe, type InvoiceRef } from "../../../src/recipe/contract.ts";

const HISTORY = "https://github.com/account/billing/history";
const ORGANIZATIONS = "https://github.com/settings/organizations";

interface GithubInvoiceData {
  /** Quittung, z. B. /account/receipt/ch_… oder /organizations/<org>/billing/receipt/… */
  receiptPath: string;
  /** Rechnung als PDF; bei Erstattungen gibt es keine (404) */
  invoicePath: string | null;
}

interface HistoryRow {
  date: string;
  amount: string;
  refund: boolean;
  receiptPath: string;
  invoicePath: string | null;
}

type Step = <T>(name: string, fn: () => Promise<T> | T) => Promise<T>;

function readRows(page: Page): Promise<HistoryRow[]> {
  return page
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: "Download receipt" }) })
    .evaluateAll((items) =>
      items.map((li) => ({
        date: li.querySelector("time")?.textContent?.trim() ?? "",
        amount: li.querySelector(".amount")?.textContent?.trim() ?? li.textContent ?? "",
        refund: /refund/i.test(li.querySelector(".status")?.textContent ?? li.textContent ?? ""),
        receiptPath:
          [...li.querySelectorAll("a")]
            .map((a) => a.getAttribute("href") ?? "")
            .find((href) =>
              /^\/(account|organizations\/[^/]+\/billing)\/receipt\/[^/.]+$/.test(href),
            ) ?? "",
        invoicePath: li.querySelector("invoice-download")?.getAttribute("data-url") ?? null,
      })),
    );
}

function toCents(text: string): number | undefined {
  const amount = text.match(/(-?)\$(-?)([\d,]+)\.(\d{2})/);
  if (!amount) return undefined;
  const sign = amount[1] || amount[2] ? -1 : 1;
  return sign * (Number((amount[3] ?? "0").replace(/,/g, "")) * 100 + Number(amount[4] ?? "0"));
}

/** Eine Zeile der Zahlungshistorie als Rechnung; `owner` ist die Organisation, null beim persönlichen Konto. */
export function toInvoice(row: HistoryRow, owner: string | null): InvoiceRef {
  // Die Zeile hat „Download receipt“; passt der Link nicht, hat GitHub den Aufbau geändert
  if (!row.receiptPath) throw new Error("Payment without a known receipt link");
  const kind = row.refund ? "refund" : "payment";
  const cents = toCents(row.amount);
  return {
    id: row.receiptPath.split("/").pop() ?? "",
    date: row.date,
    // Erstattungen immer negativ, egal wie GitHub das Vorzeichen zeigt
    total: row.refund && cents !== undefined ? -Math.abs(cents) : cents,
    currency: "USD",
    title: owner ? `GitHub ${kind} (${owner})` : `GitHub ${kind}`,
    data: {
      receiptPath: row.receiptPath,
      invoicePath: row.refund ? null : row.invoicePath,
    } satisfies GithubInvoiceData,
  };
}

/** Liest eine Zahlungshistorie (alle Seiten) ab der angegebenen Adresse. */
async function readHistory(
  page: Page,
  step: Step,
  url: string,
  owner: string | null,
  since: string,
) {
  // Der Name der Organisation steht im Titel der Rechnung, nicht im Protokoll
  await step(owner ? "Open payment history of an organization" : "Open payment history", () =>
    page.goto(url),
  );
  const invoices: InvoiceRef[] = [];
  for (let pageNo = 1; ; pageNo++) {
    const found = await step("Read payments", async () => {
      await page.getByRole("heading", { name: "Payment history" }).waitFor({ timeout: 15_000 });
      return (await readRows(page)).map((row) => toInvoice(row, owner));
    });
    invoices.push(...found);
    const next = page.getByRole("link", { name: /^Next/ });
    if (!(await next.isVisible().catch(() => false))) break;
    // An der Obergrenze: unvollständig nur, wenn hier noch Zahlungen im Zeitraum stehen
    if (pageNo === 50 && found.every((i) => i.date < since)) break;
    await step("Next page", async () => {
      if (pageNo === 50) throw new Error("More than 50 pages of payments in the period");
      await next.click();
      await page.waitForLoadState("load");
    });
  }
  return invoices;
}

/** Organisationen, deren Abrechnung der Nutzer sehen darf (Owner: Link auf die Tarife). */
async function billingOrganizations(page: Page, step: Step): Promise<string[]> {
  await step("Open organizations", () => page.goto(ORGANIZATIONS));
  const hrefs = await step("Read organizations", () =>
    page
      .locator('a[href^="/organizations/"][href$="/billing/plans"]')
      .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? "")),
  );
  const names = hrefs
    .map((href) => href.match(/^\/organizations\/([^/]+)\/billing\/plans$/)?.[1] ?? null)
    .filter((name): name is string => name !== null);
  return [...new Set(names)];
}

export default defineBrowserRecipe({
  id: "github",
  name: "GitHub",
  version: "1.2.1",
  loginUrl: "https://github.com/login",
  hosts: ["github.com"],

  async isLoggedIn({ page }) {
    await page.goto(HISTORY);
    // Ohne Sitzung leitet GitHub auf /login?return_to=… um
    return new URL(page.url()).pathname === "/account/billing/history";
  },

  async login({ page, step, hasTotp, totp, ask, mail }, { username, password }) {
    await step("Open login page", () => page.goto("https://github.com/login"));
    await step("Enter credentials", async () => {
      await page.getByRole("textbox", { name: "Username or email address" }).fill(username);
      await page.getByRole("textbox", { name: "Password" }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForLoadState("load");
    });
    const path = () => new URL(page.url()).pathname;
    if (path() === "/session" || path() === "/login") {
      const flash = await page
        .getByRole("alert")
        .first()
        .textContent()
        .catch(() => null);
      throw new Error(flash?.trim() || "Login rejected");
    }

    // Zweiter Faktor: Passkey oder GitHub Mobile lassen sich nicht automatisieren, die
    // Authenticator-App schon; GitHub bietet sie als Alternative unter /sessions/two-factor/app an
    if (path().startsWith("/sessions/two-factor") && path() !== "/sessions/two-factor/app") {
      await step("Choose authenticator app", () =>
        page.goto("https://github.com/sessions/two-factor/app"),
      );
    }
    if (path() === "/sessions/two-factor/app") {
      const code = hasTotp ? totp() : await ask.code("2FA code for GitHub (authenticator app)");
      await step("Enter 2FA code", async () => {
        await page.getByRole("textbox", { name: /authentication code/i }).fill(code);
        // Bei sechs Ziffern sendet GitHub das Formular meist selbst ab
        await page
          .waitForURL((url) => !url.pathname.startsWith("/sessions/two-factor"), { timeout: 5000 })
          .catch(async () => {
            await page.getByRole("button", { name: "Verify" }).click();
            await page.waitForLoadState("load");
          });
      });
    }
    if (path() === "/sessions/verified-device") {
      // GitHub hat die Mail gerade geschickt: aus dem Postfach lesen, sonst im Dialog fragen
      const code = await mail.code({
        from: "github.com",
        subject: /verify|device|gerät/i,
        label: "Verification code from GitHub's email",
      });
      await step("Verify device", async () => {
        await page.getByRole("textbox", { name: /verification code/i }).fill(code);
        await page.getByRole("button", { name: "Verify" }).click();
        await page.waitForLoadState("load");
      });
    }
    if (path().startsWith("/sessions/")) {
      throw new Error(
        `Login stuck on ${path()} (captcha or another second factor): please log in in the login window`,
      );
    }
  },

  async listInvoices({ page, step }, { since }) {
    const invoices = await readHistory(page, step, HISTORY, null, since);
    // Nur Organisationen mit Abrechnungszugriff: Scheitert dort das Lesen, scheitert der Abruf
    for (const org of await billingOrganizations(page, step)) {
      const url = `https://github.com/organizations/${org}/billing/history`;
      invoices.push(...(await readHistory(page, step, url, org, since)));
    }
    return invoices;
  },

  async download({ step, fetchFile }, invoice) {
    const data = invoice.data as GithubInvoiceData;
    if (data.invoicePath) {
      const file = await step("Download invoice", () => fetchFile(data.invoicePath!));
      if (file.status === 200 && file.contentType.includes("pdf")) {
        return { bytes: file.bytes, filename: `github-invoice-${invoice.date}.pdf` };
      }
    }
    // Erstattungen (und Zahlungen ohne Rechnung): die Quittung
    const receipt = await step("Download receipt", () => fetchFile(`${data.receiptPath}.pdf`));
    if (receipt.status !== 200) throw new Error(`Receipt: HTTP ${receipt.status}`);
    return { bytes: receipt.bytes, filename: `github-receipt-${invoice.date}.pdf` };
  },
});
