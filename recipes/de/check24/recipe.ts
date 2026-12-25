/**
 * CHECK24 Kundenbereich: Belege der Verträge, die über CHECK24 laufen.
 * - Kfz-Versicherung (kfz.check24.de): der Versicherungsschein mit der Beitragsrechnung und Dokumente, die nach
 *   Rechnung oder Beitrag klingen; Grüne Karte, Bedingungen und Beratungsprotokoll sind keine Belege.
 * - Energie (kundenbereich.energie.check24.de): PDF-Anhänge eingehender Nachrichten des Anbieters zu Rechnung,
 *   Abschlag oder Gutschrift (`/api/ms/<lead>/pb/mailbox/providers/<anbieter>/messages/`).
 * Die Verträge findet das Rezept über die Links auf der Aktivitäten- und der Versicherungsseite.
 */
import type { Page } from "playwright";
import type { InvoiceRef } from "../../../src/recipe/contract.ts";
import { defineBrowserRecipe, LoginRequiredError } from "../../../src/recipe/contract.ts";

const ACTIVITIES = "https://kundenbereich.check24.de/user/account/activities.html";
const INSURANCES = "https://kundenbereich.check24.de/insurance-center.html";

/** Dokumente, die Belege sind: Versicherungsschein (mit Beitragsrechnung), Rechnung, Beitrag, Abschlag, Gutschrift */
export const RECEIPT = /versicherungsschein|rechnung|beitrag|abschlag|gutschrift/i;

/** „03.11.2026“ → 2026-11-03 */
const iso = (text: string) => {
  const m = text.match(/(\d{2})\.(\d{2})\.(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

/** Wartezeit auf die Nachrichten eines Energievertrags; Tests setzen sie herunter */
export const WAITS = { messagesMs: 30_000 };

/** Ohne Sitzung leitet CHECK24 zur Anmeldung auf accounts.check24.de, auch erst nach dem Laden */
function expectSignedIn(page: Page) {
  if (new URL(page.url()).host === "accounts.check24.de")
    throw new LoginRequiredError("Sitzung abgelaufen, bitte erneut anmelden");
}

/**
 * Öffnet eine Seite; eine Fehlerseite oder die Anmeldung sähe sonst aus wie „keine Belege“. Mit `mayBeMissing`
 * ist 404 kein Fehler, sondern `false`.
 */
async function open(page: Page, url: string, mayBeMissing = false) {
  const response = await page.goto(url);
  expectSignedIn(page);
  if (mayBeMissing && response?.status() === 404) return false;
  if (response && !response.ok()) throw new Error(`Seite: HTTP ${response.status()}`);
  return true;
}

interface Message {
  id: string;
  headline: string;
  direction: string;
  createdAt: string;
  attachments?: { id: string; title: string; filename: string; mimetype: string; url: string }[];
}

/** Vertragsseiten aus den Übersichten: Kfz-Verträge und Energieverträge */
async function findContracts(page: Page): Promise<string[]> {
  const links = new Set<string>();
  for (const overview of [ACTIVITIES, INSURANCES]) {
    await open(page, overview);
    await page.waitForLoadState("networkidle").catch(() => {});
    const hrefs = await page
      .locator("a[href]")
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    for (const h of hrefs) {
      // Weiterleitungen des Kundenbereichs (kb/clickout?url=…) auspacken
      const target = h.includes("/kb/clickout?url=")
        ? decodeURIComponent(h.split("url=")[1] ?? "")
        : h;
      if (/kfz\.check24\.de\/kundenbereich\/vertrag\/details\/\?.*vertragsId=/.test(target)) {
        const u = new URL(target);
        links.add(
          `${u.origin}${u.pathname}?produktTyp=${u.searchParams.get("produktTyp")}&vertragsId=${u.searchParams.get("vertragsId")}`,
        );
      }
      if (/kundenbereich\.energie\.check24\.de\/(gas|strom)\/\d+\/details/.test(target))
        links.add(target.replace(/[?#].*$/, ""));
    }
  }
  return [...links];
}

async function carDocuments(
  page: Page,
  contract: string,
  log: (line: string) => void,
): Promise<InvoiceRef[]> {
  await open(page, contract);
  await page
    .locator('a[href*="/vertragsStand/dokumente/"]')
    .first()
    .waitFor({ timeout: 20_000 })
    .catch(() => {});
  const docs = await page.locator('a[href*="/vertragsStand/dokumente/"]').evaluateAll((as) =>
    as.map((a) => {
      let surrounding: Element | null = a;
      for (let i = 0; i < 4 && surrounding; i++) surrounding = surrounding.parentElement;
      return {
        url: (a as HTMLAnchorElement).href,
        name: (a.textContent ?? "").trim().replace(/\s+/g, " "),
        // biome-ignore lint/performance/useDomNodeTextContent: Name, Größe und Datum stehen erst gerendert getrennt
        surrounding: (surrounding as HTMLElement | null)?.innerText ?? "",
      };
    }),
  );
  const contractId = new URL(contract).searchParams.get("vertragsId") ?? "";
  return docs
    .filter((d) => RECEIPT.test(d.name))
    .map((d) => {
      const date = iso(d.surrounding);
      if (!date) log("Kfz-Beleg ohne lesbares Datum: Tag des Abrufs eingetragen");
      return {
        id: `kfz-${contractId.slice(0, 8)}-${d.url.split("/dokumente/")[1]?.slice(0, 36)}`,
        date: date ?? new Date().toISOString().slice(0, 10),
        title: `CHECK24 Kfz: ${d.name}`,
        data: { url: d.url },
      };
    });
}

/**
 * Die Nachrichten, die die Vertragsseite lädt; null, wenn es keine gibt (Seite oder Nachrichten mit 404, oder die
 * Seite lädt keine). Ein Fehler des Portals oder eine unlesbare Antwort bricht ab.
 */
async function readMessages(page: Page, contract: string): Promise<Message[] | null> {
  const loaded = page
    .waitForResponse((r) => /\/pb\/mailbox\/providers\/\d+\/messages/.test(r.url()), {
      timeout: WAITS.messagesMs,
    })
    .catch(() => null);
  if (!(await open(page, contract, true))) return null;
  const response = await loaded;
  expectSignedIn(page);
  if (!response || response.status() === 404) return null;
  if (!response.ok()) throw new Error(`Nachrichten: HTTP ${response.status()}`);
  const messages: unknown = await response.json().catch(() => null);
  if (!Array.isArray(messages)) throw new Error("Nachrichten des Anbieters nicht lesbar");
  return messages as Message[];
}

async function energyDocuments(
  page: Page,
  contract: string,
  log: (line: string) => void,
): Promise<InvoiceRef[]> {
  const messages = await readMessages(page, contract);
  if (!messages) {
    log("Energievertrag übersprungen: keine Nachrichten des Anbieters geladen");
    return [];
  }
  const refs: InvoiceRef[] = [];
  for (const n of messages) {
    if (n.direction !== "incoming" || !RECEIPT.test(n.headline)) continue;
    for (const a of n.attachments ?? []) {
      if (a.mimetype !== "application/pdf") continue;
      refs.push({
        id: `energie-${n.id}-${a.id}`,
        date: n.createdAt.slice(0, 10),
        title: `CHECK24 Energie: ${n.headline.replace(/^.*? - /, "")}`,
        data: { url: new URL(a.url, "https://kundenbereich.energie.check24.de").href },
      });
    }
  }
  return refs;
}

export default defineBrowserRecipe({
  id: "check24-de",
  name: "CHECK24",
  version: "1.0.2",
  loginUrl: "https://kundenbereich.check24.de/user/account.html",

  async isLoggedIn({ page }) {
    const validated = page
      .waitForResponse((r) => r.url().includes("/kb/api/user/validate"), { timeout: 30_000 })
      .catch(() => null);
    await page.goto(ACTIVITIES);
    // Ohne Sitzung leitet CHECK24 zur Anmeldung auf accounts.check24.de
    if (!new URL(page.url()).host.startsWith("kundenbereich.")) return false;
    const r = await validated;
    return r?.ok() ?? false;
  },

  async listInvoices({ page, step, log }, { since }) {
    const contracts = await step("Verträge suchen", () => findContracts(page));
    const invoices: InvoiceRef[] = [];
    for (const contract of contracts) {
      const refs = await step(
        contract.includes("kfz.") ? "Kfz-Vertrag lesen" : "Energievertrag lesen",
        () =>
          contract.includes("kfz.")
            ? carDocuments(page, contract, log)
            : energyDocuments(page, contract, log),
      );
      invoices.push(...refs.filter((r) => r.date >= since));
    }
    log(`${contracts.length} Verträge, ${invoices.length} Belege`);
    return invoices;
  },

  async download({ step, fetchFile }, invoice) {
    const { url } = invoice.data as { url: string };
    const file = await step("Dokument laden", () => fetchFile(url));
    if (file.status !== 200 || !file.contentType.includes("pdf"))
      throw new Error(`Dokument: HTTP ${file.status}`);
    return { bytes: file.bytes, filename: `check24-${invoice.id}.pdf` };
  },
});
