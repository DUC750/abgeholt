import { describe, expect, it } from "vitest";
import { detectFileKind } from "./file-kind.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("detectFileKind", () => {
  it("erkennt PDF am Inhalt", () => {
    expect(detectFileKind(bytes("%PDF-1.7\n…"))).toBe("pdf");
    expect(detectFileKind(bytes("\r\n%PDF-1.4"))).toBe("pdf");
  });

  it("erkennt XML am Inhalt, mit BOM und Leerraum", () => {
    expect(detectFileKind(bytes('<?xml version="1.0"?><Invoice/>'))).toBe("xml");
    expect(detectFileKind(bytes("\ufeff  <rsm:CrossIndustryInvoice/>"))).toBe("xml");
  });

  it("erkennt CSV nur mit Endung .csv und Textinhalt", () => {
    expect(detectFileKind(bytes("Datum;Betrag\n2026-01-01;12,30"), "auszahlung.csv")).toBe("csv");
    expect(detectFileKind(bytes("Datum;Betrag\n2026-01-01;12,30"), "AUSZAHLUNG.CSV")).toBe("csv");
    expect(detectFileKind(bytes("Datum;Betrag\n2026-01-01;12,30"), "auszahlung.txt")).toBeNull();
    expect(detectFileKind(bytes("Datum;Betrag\n2026-01-01;12,30"))).toBeNull();
  });

  it("verwirft Binärdaten auch mit .csv-Endung", () => {
    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    expect(detectFileKind(binary, "datei.csv")).toBeNull();
    expect(detectFileKind(bytes("Bitte melden Sie sich an"))).toBeNull();
    expect(detectFileKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
});

describe("detectFileKind: Ersatzantworten mit .csv-Name", () => {
  it("verwirft eine HTML-Seite, die mit <!DOCTYPE oder Kommentar beginnt", () => {
    const login = "<!DOCTYPE html>\n<html><body>Bitte melden Sie sich an</body></html>";
    expect(detectFileKind(bytes(login), "auszahlung.csv")).toBeNull();
    expect(detectFileKind(bytes("\ufeff\n<!-- Wartung -->\n<html></html>"), "a.csv")).toBeNull();
  });

  it("verwirft eine leere Datei und eine nur aus Leerraum", () => {
    expect(detectFileKind(new Uint8Array(), "auszahlung.csv")).toBeNull();
    expect(detectFileKind(bytes("\ufeff \r\n"), "auszahlung.csv")).toBeNull();
  });
});
