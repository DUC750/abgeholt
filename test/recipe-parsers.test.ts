/** Was die Rezepte aus den Seiten der Portale lesen: Datum, Betrag, Status */
import { describe, expect, it } from "vitest";
import { RECEIPT } from "../recipes/de/check24/recipe.ts";
import { parseAmount as ddAmount, parseDate as ddDate } from "../recipes/de/ddownload/recipe.ts";
import { NO_RECEIPT, parseAmount as temuAmount } from "../recipes/de/temu/recipe.ts";
import { toInvoice as githubInvoice } from "../recipes/global/github/recipe.ts";
import { isoDay, toInvoiceRef } from "../recipes/global/skool/recipe.ts";

describe("Rezept temu-de", () => {
  it("liest den Betrag der Liste in Cent", () => {
    expect(temuAmount("23,21")).toBe(2321);
    expect(temuAmount("1.234,56")).toBe(123456);
    expect(temuAmount(undefined)).toBeUndefined();
  });
  it("überspringt nur unbezahlte und stornierte Bestellungen", () => {
    expect(NO_RECEIPT.test("Zugestellt")).toBe(false);
    expect(NO_RECEIPT.test("Storniert")).toBe(true);
  });
});

describe("Rezept ddownload-de", () => {
  it("liest Datum und Betrag einer Transaktion", () => {
    const row = "18. August 2026 10:12 #1234567890 365 Days Premium €39.99 EUR PDF";
    expect(ddDate(row)).toBe("2026-08-18");
    expect(ddDate("August 18, 2026")).toBe("2026-08-18");
    expect(ddAmount(row)).toEqual({ total: 3999, currency: "EUR" });
  });
});

describe("Rezept check24-de", () => {
  it("nimmt Versicherungsschein und Rechnungen, nicht Grüne Karte oder Bedingungen", () => {
    expect(RECEIPT.test("Versicherungsschein")).toBe(true);
    expect(RECEIPT.test("Beitragsrechnung")).toBe(true);
    expect(RECEIPT.test("MAINGAU Energie GmbH - Ihr Abschlag")).toBe(true);
    expect(RECEIPT.test("Grüne Karte")).toBe(false);
    expect(RECEIPT.test("Versicherungsbedingungen")).toBe(false);
  });
});

describe("Rezept skool", () => {
  // Erfundene Rechnung im Aufbau von api2.skool.com/self/invoices
  const invoice = {
    invoice_id: "in_1TestAbc123",
    invoice_number: "ABCD1234-0007",
    group: { name: "beispiel-community", metadata: { display_name: "Beispiel Community" } },
    invoice_created_at: 1_793_574_000, // 2026-11-01 23:00 UTC, in Berlin schon der 2.
    amount: 4900,
    currency: "usd",
    refunded: false,
  };

  it("bildet das Datum in der Zeitzone des Browsers", () => {
    expect(isoDay(1_793_574_000, "UTC")).toBe("2026-11-01");
    expect(isoDay(1_793_574_000, "Europe/Berlin")).toBe("2026-11-02");
  });

  it("liest Kennung, Betrag in Cent, Währung und den Weg zur Rechnung", () => {
    expect(toInvoiceRef(invoice, "UTC")).toEqual({
      id: "in_1TestAbc123",
      date: "2026-11-01",
      total: 4900,
      currency: "USD",
      title: "Skool Beispiel Community",
      data: { path: "/beispiel-community/--/inv/in_1TestAbc123?cus=true", number: "ABCD1234-0007" },
    });
  });

  it("vermerkt Erstattungen im Titel", () => {
    expect(toInvoiceRef({ ...invoice, refunded: true }, "UTC")?.title).toBe(
      "Skool Beispiel Community (refunded)",
    );
  });

  it("verwirft Einträge ohne Stripe-Kennung oder Community", () => {
    expect(toInvoiceRef({ ...invoice, invoice_id: "../settings" })).toBeNull();
    expect(toInvoiceRef({ ...invoice, group: {} })).toBeNull();
  });
});

describe("Rezept github", () => {
  // Erfundene Zeile im Aufbau der Zahlungshistorie einer Organisation
  const row = {
    date: "2026-11-01",
    amount: "$4.00",
    refund: false,
    receiptPath: "/organizations/beispiel-org/billing/receipt/ch_Test123",
    invoicePath: "/organizations/beispiel-org/billing/invoice/ch_Test123",
  };

  it("liest Kennung, Betrag und Organisation", () => {
    expect(githubInvoice(row, "beispiel-org")).toMatchObject({
      id: "ch_Test123",
      date: "2026-11-01",
      total: 400,
      title: "GitHub payment (beispiel-org)",
    });
  });

  it("macht Erstattungen immer negativ", () => {
    expect(githubInvoice({ ...row, refund: true }, null)?.total).toBe(-400);
    expect(githubInvoice({ ...row, refund: true, amount: "-$4.00" }, null)?.total).toBe(-400);
  });

  it("bricht ab, wenn der Link zur Quittung nicht mehr passt", () => {
    expect(() => githubInvoice({ ...row, receiptPath: "" }, null)).toThrow();
  });
});
