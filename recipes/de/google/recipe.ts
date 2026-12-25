/**
 * Google: Rechnungen aus dem Google-Zahlungscenter (pay.google.com › Aktivitäten), etwa für Google One mit Gemini
 * (Google AI Pro, Ultra), Google Play und den Google Store. Die Liste steckt in einem Frame von
 * payments.google.com; eine Transaktion mit Rechnung zeigt im Detail „Rechnung mit ausgewiesener Umsatzsteuer
 * herunterladen“. Kennung ist die Transaktions-ID aus dem Detail (etwa GPA.… oder SOP.…).
 */
import type { Frame, Page } from "playwright";
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

const ACTIVITY = "https://pay.google.com/gp/w/home/activity?hl=de";
const INVOICE_LINK = /Rechnung mit ausgewiesener\s+Umsatzsteuer herunterladen/;

interface Row {
  /** Händler, etwa „Google One“ oder „Google Play Apps“ */
  merchant: string;
  /** „12. Nov. · Google AI Pro (2 TB) (Google One)“ */
  text: string;
  /** „−21,99 €“ */
  amount: string;
  refunded: boolean;
}

interface GoogleData {
  text: string;
  amount: string;
}

const MONTHS = [
  "jan",
  "feb",
  "märz",
  "apr",
  "mai",
  "juni",
  "juli",
  "aug",
  "sept",
  "okt",
  "nov",
  "dez",
];

/** Der Tag in Deutschland, wie ihn die Liste zählt (nicht in UTC) */
const germanDay = (date: Date) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(date);

/** „Heute“, „Gestern“, „12. Nov.“ oder „3. Dez. 2024“ als JJJJ-MM-TT; ohne Jahr das laufende, außer das Datum läge in der Zukunft */
export function parseDate(text: string, today = new Date()): string | null {
  // Frische Transaktionen nennt die Liste beim Tag
  const relative = text.match(/^(Heute|Gestern)\b/)?.[1];
  if (relative) {
    const noon = Date.parse(`${germanDay(today)}T12:00:00Z`);
    const back = relative === "Gestern" ? 86_400_000 : 0;
    return new Date(noon - back).toISOString().slice(0, 10);
  }
  const m = text.match(/^(\d{1,2})\.\s*([A-Za-zä]+)\.?\s*(\d{4})?/);
  const month = m
    ? MONTHS.findIndex((name) => m[2]!.toLowerCase().startsWith(name.slice(0, 3)))
    : -1;
  if (!m || month < 0) return null;
  let year = m[3] ? Number(m[3]) : Number(germanDay(today).slice(0, 4));
  const isoDate = () => `${year}-${String(month + 1).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  if (!m[3] && isoDate() > germanDay(today)) year--;
  return isoDate();
}

/** „−21,99 €“ als Cent (positiv für eine Zahlung) und Währung */
export function parseAmount(text: string): { total: number; currency: string } | null {
  // Fremdwährungen schreibt de-DE mit Kürzel („CHF“, „PLN“), den US-Dollar auch als „US$“
  const m = text.replace(/\s/g, "").match(/([−-]?)([\d.]+),(\d{2})(€|US\$|\$|£|[A-Z]{3})/);
  if (!m) return null;
  const cents = Number(m[2]!.replace(/\./g, "")) * 100 + Number(m[3]);
  const currency = { "€": "EUR", $: "USD", US$: "USD", "£": "GBP" }[m[4] as "€"] ?? m[4]!;
  return { total: m[1] ? cents : -cents, currency };
}

/** Der Frame mit der Liste der Aktivitäten */
async function openActivities(page: Page): Promise<Frame> {
  await page.goto(ACTIVITY);
  for (let i = 0; i < 40; i++) {
    const frame = page.frames().find((f) => f.url().includes("/timelineview"));
    if (frame && (await frame.locator("[role=row]").count()) > 0) return frame;
    await page.waitForTimeout(500);
  }
  throw new Error("Liste der Aktivitäten nicht gefunden");
}

async function readRows(frame: Frame): Promise<Row[]> {
  return frame.locator("[role=row]").evaluateAll((rows) =>
    rows.map((row) => {
      const info = [...row.querySelectorAll("[data-info-message]")].map((e) => {
        try {
          return String(
            (JSON.parse(e.getAttribute("data-info-message") ?? "[]") as unknown[])[0] ?? "",
          );
        } catch {
          return "";
        }
      });
      return {
        merchant: info[0] ?? "",
        text: info[1] ?? "",
        amount: info[2] ?? "",
        refunded: info.slice(3).some((t) => /erstattet/i.test(t)),
      };
    }),
  );
}

/**
 * „Weitere Transaktionen anzeigen“, bis die älteste Zeile vor `since` liegt oder nichts mehr kommt; `false`, wenn
 * die Obergrenze vorher erreicht ist
 */
async function loadMore(frame: Frame, since: string) {
  for (let round = 0; ; round++) {
    const rows = await readRows(frame);
    const oldest = rows
      .map((row) => parseDate(row.text))
      .filter(Boolean)
      .pop();
    const more = frame.getByText("Weitere Transaktionen anzeigen");
    if ((oldest && oldest < since) || !(await more.isVisible().catch(() => false))) return true;
    if (round === 30) return false;
    await more.click();
    for (let i = 0; i < 20 && (await readRows(frame)).length <= rows.length; i++)
      await frame.page().waitForTimeout(500);
  }
}

/** Datum und Betrag einer Zeile; null für Zeilen ohne Betrag und für Transaktionen vor `since` */
function readRow(row: Row, since: string) {
  // Zeilen ohne Zahl im Betrag sind keine Transaktionen
  if (!/\d/.test(row.amount)) return null;
  const date = parseDate(row.text);
  if (!date) throw new Error("Transaktion ohne lesbares Datum");
  if (date < since) return null;
  const amount = parseAmount(row.amount);
  if (!amount) throw new Error("Transaktion mit unlesbarem Betrag");
  return { date, amount };
}

/** Öffnet das Detail der Zeile `index` und liest die Transaktions-ID */
async function openDetail(frame: Frame, index: number): Promise<string | null> {
  const readId = async () =>
    // biome-ignore lint/performance/useDomNodeTextContent: die Bezeichnung und die ID stehen erst im gerenderten Text getrennt
    (await frame.locator("body").innerText()).match(/TRANSAKTIONS-ID\s+(\S+)/i)?.[1] ?? null;
  // Das Detail der vorigen Transaktion bleibt stehen, bis das neue geladen ist: auf eine andere ID warten
  const previous = await readId();
  await frame.locator("[role=row]").nth(index).click();
  for (let i = 0; i < 30; i++) {
    await frame.page().waitForTimeout(500);
    const id = await readId();
    if (id && id !== previous) {
      // Kurz warten, bis auch der Knopf für die Rechnung im neuen Detail steht
      await frame.page().waitForTimeout(500);
      return id;
    }
  }
  return null;
}

export default defineBrowserRecipe({
  id: "google-de",
  name: "Google",
  version: "1.0.2",
  loginUrl:
    "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fpay.google.com%2Fgp%2Fw%2Fhome%2Factivity",

  async isLoggedIn({ page }) {
    await page.goto(ACTIVITY);
    await page.waitForLoadState("load");
    // Ohne Sitzung leitet Google auf accounts.google.com um
    return new URL(page.url()).host === "pay.google.com";
  },

  async listInvoices({ page, step, log }, { since }) {
    const frame = await step("Aktivitäten öffnen", () => openActivities(page));
    const complete = await step("Ältere Transaktionen nachladen", () => loadMore(frame, since));
    // Vielkäufer nicht dauerhaft aussperren: das Geladene nehmen und es sagen
    if (!complete)
      log("Achtung, Liste unvollständig: nach 30-mal Nachladen fehlen ältere Transaktionen");
    const rows = await step("Transaktionen lesen", () => readRows(frame));
    const read = await step("Transaktionen prüfen", () => rows.map((row) => readRow(row, since)));
    const invoices = [];
    let withoutInvoice = 0;
    for (const [index, row] of rows.entries()) {
      const entry = read[index];
      if (!entry) continue;
      const { date, amount } = entry;
      const id = await step("Transaktion öffnen", () => openDetail(frame, index));
      const hasInvoice = await frame
        .getByText(INVOICE_LINK)
        .last()
        .isVisible()
        .catch(() => false);
      if (!id || !hasInvoice) {
        withoutInvoice++;
        continue;
      }
      const title = row.text.split(" · ").slice(1).join(" · ") || row.merchant;
      invoices.push({
        id,
        date,
        ...amount,
        title: `${title}${row.refunded ? " (erstattet)" : ""}`,
        data: { text: row.text, amount: row.amount } satisfies GoogleData,
      });
    }
    // Ohne Rechnung: etwa Käufe bei Drittanbietern oder Gutschriften ohne eigenen Beleg
    log(`${invoices.length} Rechnungen, ${withoutInvoice} Transaktionen ohne Rechnung`);
    return invoices;
  },

  async download({ page, step, download }, invoice) {
    const data = invoice.data as GoogleData;
    const frame = await step("Aktivitäten öffnen", () => openActivities(page));
    await step("Transaktion suchen", () => loadMore(frame, invoice.date));
    const rows = await readRows(frame);
    const index = rows.findIndex((row) => row.text === data.text && row.amount === data.amount);
    if (index < 0) throw new Error("Transaktion nicht mehr in der Liste");
    const id = await step("Transaktion öffnen", () => openDetail(frame, index));
    if (id !== invoice.id) throw new Error("Transaktion passt nicht zur Rechnung");
    const file = await step("Rechnung herunterladen", () =>
      download(() => frame.getByText(INVOICE_LINK).last().click()),
    );
    return { bytes: file.bytes, filename: `google-${invoice.id}.pdf` };
  },
});
