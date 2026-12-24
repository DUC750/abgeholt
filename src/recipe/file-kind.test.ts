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

  it.each([
    '<?xml version="1.0" encoding="UTF-8"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>',
    '<ubl:CreditNote xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2">',
    '<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100">',
    '<rsm:CrossIndustryDocument xmlns:rsm="urn:ferd:CrossIndustryDocument:invoice:1p0">',
    '<p:FatturaElettronica versione="FPR12">',
    '<p:FatturaElettronicaSemplificata versione="FSM10">',
    '<fe:Facturae xmlns:fe="http://www.facturae.es/Facturae/2014/v3.2.1/Facturae">',
    '\ufeff<?xml version="1.0"?>\r\n<?xml-stylesheet type="text/xsl" href="a.xsl"?>\n<!-- <html> -->\n<Invoice\n>',
    '<!DOCTYPE Invoice [ <!ENTITY a "b"> ]><Invoice/>',
    `<?xml version="1.0"?><!-- ${"Lizenz ".repeat(2000)}--><Invoice/>`,
  ])("erkennt die E-Rechnung %s", (xml) => {
    expect(detectFileKind(bytes(xml))).toBe("xml");
  });

  it("erkennt eine E-Rechnung in UTF-16", () => {
    const le = Buffer.from("\ufeff<?xml version='1.0' encoding='UTF-16'?><Invoice/>", "utf16le");
    expect(detectFileKind(le)).toBe("xml");
    expect(detectFileKind(Buffer.from(le).swap16())).toBe("xml");
  });

  it("braucht für ein feindliches DOCTYPE ohne Ende nicht Sekunden", () => {
    const started = performance.now();
    expect(detectFileKind(bytes(`<!DOCTYPE ${"[]".repeat(30)}${"a".repeat(100_000)}`))).toBeNull();
    expect(performance.now() - started).toBeLessThan(250);
  });

  it.each([
    "<html><body>Bitte melden Sie sich an</body></html>",
    "<head><title>Wartung</title></head>",
    '<?xml version="1.0"?><Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>',
    '<?xml version="1.0"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"></html>',
    "<!-- a --><html><!-- b --><Invoice/></html>",
    "<InvoiceError/>",
    '<?xml version="1.0"?>',
  ])("verwirft %s", (page) => {
    expect(detectFileKind(bytes(page))).toBeNull();
    expect(detectFileKind(bytes(page), "a.csv")).toBeNull();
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
