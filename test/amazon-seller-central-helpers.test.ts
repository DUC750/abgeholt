/**
 * Hilfsfunktionen des Rezepts amazon-seller-central-de: Version, Datum und Download-Nutzlast.
 * Alle Werte sind erfunden.
 */
import { describe, expect, it } from "vitest";
import recipe, {
  invoicePayload,
  parsePortalDate,
  type SellerFeeInvoiceData,
} from "../recipes/de/amazon-seller-central/recipe.ts";

describe("Amazon Seller Central – Verkaufsgebühren: Hilfsfunktionen", () => {
  it("ist ein Browser-Rezept mit Version 1.1.0 und deklariert die CSV-Aufschlüsselung", () => {
    expect(recipe.kind).toBe("browser");
    expect(recipe.version).toBe("1.1.0");
    expect(recipe.documentKinds).toEqual([
      { id: "breakdown", label: { de: "CSV-Aufschlüsselung", en: "CSV breakdown" } },
    ]);
  });

  it("liest das Enddatum der Portalspalte als ISO-Datum", () => {
    expect(parsePortalDate("Mon Nov 30 23:00:00 UTC 2026")).toBe("2026-11-30");
    expect(parsePortalDate("Mon Nov 30 23:00:00 2026")).toBe("2026-11-30");
    expect(parsePortalDate("Tue Sep 30 22:00:00 UTC 2025")).toBe("2025-09-30");
    expect(parsePortalDate("2026-01-05")).toBe("2026-01-05");
    expect(() => parsePortalDate("irgendwann")).toThrow(/Datum nicht lesbar/);
  });

  it("baut die URL-kodierte Nutzlast mit documentVersionId oder den CtrlP-Feldern", () => {
    const data: SellerFeeInvoiceData = {
      fileType: "PDF",
      invoiceNumber: "DE-TEST-1001",
      endDate: "Mon Nov 30 23:00:00 UTC 2026",
      payeeRegistrationNumber: "DE222222222",
      filterName: "AEU_TEST",
      rarId: "",
      shedDocumentName: "",
      documentVersionId: "urn:alx:ver:test-1",
    };
    expect(invoicePayload(data)).toEqual({
      fileType: "PDF",
      vatInvoiceNumber: "DE-TEST-1001",
      endDate: "Mon%20Nov%2030%2023%3A00%3A00%20UTC%202026",
      payeeRegistrationNumber: "DE222222222",
      filterName: "AEU_TEST",
      documentVersionId: "urn%3Aalx%3Aver%3Atest-1",
    });
    expect(invoicePayload({ ...data, rarId: "rar-1", shedDocumentName: "shed-doc" })).toEqual({
      fileType: "PDF",
      vatInvoiceNumber: "DE-TEST-1001",
      endDate: "Mon%20Nov%2030%2023%3A00%3A00%20UTC%202026",
      payeeRegistrationNumber: "DE222222222",
      filterName: "AEU_TEST",
      rarId: "rar-1",
      shedDocumentName: "shed-doc",
    });
  });
});
