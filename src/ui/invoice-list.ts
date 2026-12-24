/** Summen, Monate und Zeitraum der Rechnungsliste ohne Oberfläche, damit Tests sie prüfen können */
import { formatMoney, type Invoice } from "./api.ts";

type Amount = Pick<Invoice, "date" | "total" | "currency">;

/** Summe je Währung, „123,45 € · 12,00 $“; Rechnungen ohne Betrag zählen nicht mit */
export const totals = (list: Omit<Amount, "date">[]) => {
  const byCurrency = new Map<string, number>();
  for (const { total, currency } of list) {
    if (total === null) continue;
    const key = currency ?? "EUR";
    byCurrency.set(key, (byCurrency.get(key) ?? 0) + total);
  }
  return [...byCurrency].map(([currency, cents]) => formatMoney(cents, currency)).join(" · ");
};

/**
 * Die ersten `limit` Rechnungen nach Monat, in der Reihenfolge der Liste. Die Summe eines Monats zählt alle seine
 * Rechnungen, auch die noch nicht gezeigten; für `incomplete` (dort endet, was geladen ist) bleibt sie leer.
 */
export const byMonth = <T extends Amount>(list: T[], limit: number, incomplete?: string) => {
  const visible = list.slice(0, limit);
  const months = [...new Set(visible.map((i) => i.date.slice(0, 7)))];
  return months.map((month) => {
    const inMonth = (i: T) => i.date.startsWith(month);
    return {
      month,
      shown: visible.filter(inMonth),
      total: month === incomplete ? "" : totals(list.filter(inMonth)),
    };
  });
};

/**
 * Grenzen (beide einschließlich) zur Auswahl „Zeitraum“: ein Jahr (`2026`), ein Monat (`2026-11`), `custom` mit den
 * von Hand gewählten Daten oder leer für alle
 */
export const periodRange = (period: string, from: string, to: string) => {
  // Das Datumsfeld lässt auch sechsstellige Jahre zu; die lehnt die API ab
  const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (period === "custom") return { ...(isDate(from) && { from }), ...(isDate(to) && { to }) };
  if (!period) return {};
  const [year = 0, month] = period.split("-").map(Number);
  if (!month) return { from: `${period}-01-01`, to: `${period}-12-31` };
  // Tag 0 des Folgemonats ist der letzte Tag dieses Monats
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${last}` };
};
