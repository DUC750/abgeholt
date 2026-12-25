/** Alltägliche Zeilen im Google-Zahlungscenter lassen den Abruf nicht scheitern. Alle Werte sind erfunden. */
import { describe, expect, it } from "vitest";
import { parseAmount, parseDate } from "../recipes/de/google/recipe.ts";

describe("Rezept google-de: alltägliche Zeilen", () => {
  it("liest „Heute“ und „Gestern“ als Tag in Deutschland", () => {
    // 00:30 Uhr in Berlin am 1. März
    const now = new Date("2026-02-28T23:30:00Z");
    expect(parseDate("Heute · Google One", now)).toBe("2026-03-01");
    expect(parseDate("Gestern · Google One", now)).toBe("2026-02-28");
  });

  it("liest Beträge in anderen Währungen, wie de-DE sie schreibt", () => {
    expect(parseAmount("−5,00 CHF")).toEqual({ total: 500, currency: "CHF" });
    expect(parseAmount("−1.012,99 PLN")).toEqual({ total: 101299, currency: "PLN" });
    expect(parseAmount("−12,99 US$")).toEqual({ total: 1299, currency: "USD" });
  });
});
