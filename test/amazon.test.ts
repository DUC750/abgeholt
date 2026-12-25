/**
 * Rezept amazon-de ohne Portal: Datum, Betrag und Rechnungs-Links in deutscher und englischer
 * Kontosprache. Die Formate stammen aus dem Kopf der Bestellkarten und dem Rechnungs-Popover von
 * amazon.de (Konto auf Deutsch bzw. Englisch); alle Werte sind erfunden.
 */
import { describe, expect, it } from "vitest";
import { cents, documentKeys, documentLinks, isoDate } from "../recipes/de/amazon/recipe.ts";

describe("Rezept amazon-de: Datum", () => {
  it("liest das deutsche Format", () => {
    expect(isoDate("1. November 2026")).toBe("2026-11-01");
    expect(isoDate("24. März 2025")).toBe("2025-03-24");
  });

  it("liest das englische Format mit Tag vorn (Konto auf Englisch)", () => {
    expect(isoDate("21 December 2026")).toBe("2026-12-21");
    expect(isoDate("9 May 2025")).toBe("2025-05-09");
  });

  it("gibt Unlesbares unverändert zurück, damit der Schritt fehlschlägt", () => {
    expect(isoDate("Bestellung vor kurzem")).toBe("Bestellung vor kurzem");
    expect(isoDate("")).toBe("");
  });
});

describe("Rezept amazon-de: Betrag", () => {
  it("liest deutsche Beträge in Cent", () => {
    expect(cents("29,99 €")).toBe(2999);
    expect(cents("1.234,56 €")).toBe(123456);
  });

  it("liest englische Beträge in Cent", () => {
    expect(cents("€29.99")).toBe(2999);
    expect(cents("€1,234.56")).toBe(123456);
  });

  it("liefert ohne Betrag nichts", () => {
    expect(cents("")).toBeUndefined();
  });

  it("behält das Minus bei negativen Beträgen in beiden Formaten", () => {
    expect(cents("-12,34 €")).toBe(-1234);
    expect(cents("-€12.34")).toBe(-1234);
    expect(cents("€-12.34")).toBe(-1234);
  });
});

describe("Rezept amazon-de: Rechnungs-Links", () => {
  const link = (prefix: string, label: string) =>
    `<a class="a-link-normal" href="${prefix}/documents/download/0a1b2c3d-1111-2222-3333-444455556666/invoice.pdf">\n  ${label}\n</a>`;

  it("findet Links bei deutscher Kontosprache", () => {
    expect(documentLinks(`<ul><li>${link("", "Rechnung")}</li></ul>`)).toEqual([
      {
        path: "/documents/download/0a1b2c3d-1111-2222-3333-444455556666/invoice.pdf",
        label: "Rechnung",
      },
    ]);
  });

  it("findet Links mit Sprachpräfix bei englischer Kontosprache", () => {
    const found = documentLinks(`${link("/-/en", "Invoice")}${link("/-/en", "Credit note")}`);
    expect(found.map((d) => [d.path.split("/documents")[0], d.label])).toEqual([
      ["/-/en", "Invoice"],
      ["/-/en", "Credit note"],
    ]);
  });

  it("liefert ohne Rechnung eine leere Liste", () => {
    expect(documentLinks("<p>Noch keine Rechnung verfügbar</p>")).toEqual([]);
  });
});

describe("Rezept amazon-de: Kennung je Dokument", () => {
  it("nimmt bei einem Dokument je Art die Beschriftung", () => {
    expect(documentKeys(["Rechnung"])).toEqual(["Rechnung"]);
    expect(documentKeys(["Rechnung", "Gutschrift"])).toEqual(["Rechnung", "Gutschrift"]);
  });

  it("nennt bei mehreren Rechnungen ihre Anzahl, die Gutschrift bleibt davon frei", () => {
    expect(documentKeys(["Rechnung 1", "Rechnung 2", "Gutschrift"])).toEqual([
      "Rechnung 1 von 2",
      "Rechnung 2 von 2",
      "Gutschrift",
    ]);
  });

  it("gibt nach einer weiteren Rechnung allen Rechnungen eine neue Kennung", () => {
    // Amazon nummeriert dann neu: Unter „Rechnung 1“ kann jetzt eine andere Datei stehen
    const before = documentKeys(["Rechnung 1", "Rechnung 2"]);
    const after = documentKeys(["Rechnung 1", "Rechnung 2", "Rechnung 3"]);
    expect(after.filter((key) => before.includes(key))).toEqual([]);
  });

  it("unterscheidet gleich oder gar nicht beschriftete Dokumente nach ihrer Position", () => {
    expect(documentKeys(["Gutschrift", "Gutschrift", ""])).toEqual([
      "Gutschrift 1 von 2",
      "Gutschrift 2 von 2",
      "Rechnung",
    ]);
    const mixed = documentKeys(["Rechnung", "Rechnung", "Rechnung 1"]);
    expect(new Set(mixed).size).toBe(3);
  });
});
