/** Summen und Monate der Rechnungsliste (src/ui/invoice-list.ts) */
import { describe, expect, it } from "vitest";
import { byMonth, periodRange, totals } from "../src/ui/invoice-list.ts";

const invoice = (date: string, total: number | null, currency: string | null = "EUR") => ({
  date,
  total,
  currency,
});
/** Zwischen Zahl und Währung steht je nach ICU ein geschütztes Leerzeichen */
const plain = (text: string) => text.replaceAll(/\s/g, " ");

describe("Rechnungsliste", () => {
  it("rechnet Währungen getrennt und lässt Rechnungen ohne Betrag weg", () => {
    const list = [
      invoice("2026-12-01", 1050),
      invoice("2026-12-02", 200, "USD"),
      invoice("2026-12-03", null),
      invoice("2026-12-04", 950),
    ];
    expect(plain(totals(list))).toMatch(/20[.,]00.*2[.,]00/);
  });

  it("teilt nach Monaten in der Reihenfolge der Liste; die Summe zählt auch die noch nicht gezeigten Rechnungen des Monats", () => {
    const list = [
      invoice("2026-12-20", 100),
      invoice("2026-11-20", 1000),
      invoice("2026-11-10", 500),
    ];
    const months = byMonth(list, 2);
    expect(months.map((m) => [m.month, m.shown.length])).toEqual([
      ["2026-12", 1],
      ["2026-11", 1],
    ]);
    // 10,00 + 5,00, obwohl nur eine der beiden gezeigt wird
    expect(plain(months[1]?.total ?? "")).toMatch(/15[.,]00/);
  });
});

describe("Zeitraum des Filters", () => {
  it("Jahr, Monat (auch Schaltjahr), eigener Zeitraum und alle", () => {
    expect(periodRange("2026", "", "")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodRange("2024-02", "", "")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(periodRange("2026-11", "", "")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodRange("custom", "2026-03-15", "")).toEqual({ from: "2026-03-15" });
    // Von Hand eingegebene Daten gelten nur bei „Eigener Zeitraum“
    expect(periodRange("", "2026-03-15", "2026-04-01")).toEqual({});
    expect(periodRange("custom", "20244-03-15", "2024-03-15")).toEqual({ to: "2024-03-15" });
  });
});
