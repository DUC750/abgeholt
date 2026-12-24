/**
 * Gefilterte Rechnungen als ZIP mit CSV für die Steuerberatung (#204). Teil von createService (../service.ts).
 */
import { readFile } from "node:fs/promises";
import { resolveInDataDir, safeName } from "../storage.ts";
import { ZIP_MAX_BYTES, ZIP_MAX_ENTRIES, zipStream } from "../zip.ts";
import { type Ctx, ServiceError } from "./context.ts";
import { fileName, type InvoiceFilter, matchingInvoices } from "./invoices.ts";

export type ExportLanguage = "de" | "en";
type Row = ReturnType<typeof matchingInvoices>[number];

/** Deutsch so, wie Excel und LibreOffice es mit deutschen Einstellungen lesen: Semikolon, Dezimalkomma, TT.MM.JJJJ */
const formats = {
  de: {
    separator: ";",
    decimal: ",",
    date: (iso: string) => iso.split("-").reverse().join("."),
    header: ["Datum", "Konto", "Portal", "Art", "Nummer", "Titel", "Betrag", "Währung", "Datei"],
    invoice: "Rechnung",
    missing: "fehlt",
    csvName: "rechnungen.csv",
  },
  en: {
    separator: ",",
    decimal: ".",
    date: (iso: string) => iso,
    header: ["Date", "Account", "Portal", "Kind", "Number", "Title", "Amount", "Currency", "File"],
    invoice: "Invoice",
    missing: "missing",
    csvName: "invoices.csv",
  },
};

/**
 * Text als CSV-Feld. Titel und Nummern kommen vom Portal: Was ein Tabellenprogramm als Formel läse, bekommt ein
 * Hochkomma davor (OWASP „CSV Injection“, https://owasp.org/www-community/attacks/CSV_Injection).
 */
function textCell(value: string) {
  const inert = /^[=+\-@\t\r\n＝＋－＠]/.test(value) ? `'${value}` : value;
  return `"${inert.replaceAll('"', '""')}"`;
}

function kindName(c: Ctx, kind: string, language: ExportLanguage) {
  if (kind === "invoice") return formats[language].invoice;
  const declared = [...c.recipes.values()]
    .flatMap(({ recipe }) => recipe.documentKinds ?? [])
    .find((spec) => spec.id === kind);
  return declared?.label[language] ?? kind;
}

function csv(c: Ctx, rows: Row[], files: string[], language: ExportLanguage) {
  const format = formats[language];
  const lines = rows.map(({ invoice, accountName }, n) =>
    [
      format.date(invoice.date),
      textCell(accountName ?? ""),
      textCell(c.recipes.get(invoice.recipeId)?.recipe.name ?? invoice.recipeId),
      textCell(kindName(c, invoice.documentKind, language)),
      textCell(invoice.invoiceId),
      textCell(invoice.title ?? ""),
      // Zahlen ohne Anführungszeichen, damit sie Zahlen bleiben
      invoice.total === null ? "" : (invoice.total / 100).toFixed(2).replace(".", format.decimal),
      textCell(invoice.currency ?? "EUR"),
      textCell(files[n] ?? ""),
    ].join(format.separator),
  );
  const header = format.header.map(textCell).join(format.separator);
  // BOM: Ohne sie liest Excel die Umlaute nicht als UTF-8
  return new TextEncoder().encode(`\uFEFF${[header, ...lines].join("\r\n")}\r\n`);
}

/**
 * Namen im ZIP: nur die Zeichen von safeName, also ohne Pfad (kein „Zip Slip“). Gleiche Namen, auch nur in Groß
 * und Klein verschieden (Windows, macOS), bekommen eine Nummer.
 */
function entryNames(rows: Row[]) {
  const used = new Set<string>();
  return rows.map(({ invoice }) => {
    const plain = fileName(invoice);
    const dot = plain.lastIndexOf(".");
    const numbered = (n: number) =>
      n === 1 ? plain : `${plain.slice(0, dot)}_${n}${plain.slice(dot)}`;
    const free = (n: number): string =>
      used.has(numbered(n).toLowerCase()) ? free(n + 1) : numbered(n);
    const name = free(1);
    used.add(name.toLowerCase());
    return name;
  });
}

/** null: Die Datei ist nicht mehr da; jeder andere Fehler bricht den Export ab */
const readIfPresent = (path: string) =>
  readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });

/** Erst die Dateien, dann die CSV: So nennt sie auch, was beim Lesen fehlte */
async function* entries(c: Ctx, rows: Row[], language: ExportLanguage) {
  const names = entryNames(rows);
  const files: string[] = [];
  for (const [n, { invoice }] of rows.entries()) {
    const bytes = await readIfPresent(resolveInDataDir(c.dataDir, invoice.path));
    const name = names[n] ?? "";
    files.push(bytes ? name : formats[language].missing);
    if (bytes) yield { name, bytes };
  }
  yield { name: formats[language].csvName, bytes: csv(c, rows, files, language) };
}

/** Platz für die CSV und die Köpfe je Eintrag, großzügig gerechnet */
const OVERHEAD_PER_ENTRY = 4096;

export function exportInvoices(c: Ctx, filter: InvoiceFilter & { language?: ExportLanguage }) {
  const rows = matchingInvoices(c, filter);
  const bytes = rows.reduce((sum, { invoice }) => sum + invoice.size + OVERHEAD_PER_ENTRY, 0);
  // Die CSV ist ein Eintrag mehr
  if (rows.length + 1 > ZIP_MAX_ENTRIES || bytes > ZIP_MAX_BYTES)
    throw new ServiceError(
      400,
      "export_too_large",
      "Zu viel für ein ZIP: bitte einen kürzeren Zeitraum wählen",
    );
  const { from, to } = filter;
  const period = from && to ? `${safeName(from)}_${safeName(to)}` : c.iso().slice(0, 10);
  return {
    stream: zipStream(entries(c, rows, filter.language ?? "de")),
    filename: `abgeholt_${period}.zip`,
  };
}
