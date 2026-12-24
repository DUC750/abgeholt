/** Erkennt am Inhalt, ob eine Datei ein PDF, eine E-Rechnung als XML oder eine CSV ist. */
export type FileKind = "pdf" | "xml" | "csv";

export const contentTypes: Record<FileKind, string> = {
  pdf: "application/pdf",
  xml: "application/xml",
  csv: "text/csv; charset=utf-8",
};

/**
 * Wurzelelemente der E-Rechnungen, mit beliebigem Namensraum-Präfix. Nur sie gelten als XML, sonst würde eine
 * Fehlerseite (`<html>`, S3 `<Error>`) als Rechnung gespeichert und nie erneut geholt.
 * - UBL 2.1 `Invoice`, `CreditNote` (XRechnung, Peppol):
 *   https://github.com/itplr-kosit/validator-configuration-xrechnung/blob/master/scenarios.xml
 * - UN/CEFACT `CrossIndustryInvoice` (XRechnung CII, ZUGFeRD 2, Factur-X) und `CrossIndustryDocument`
 *   (ZUGFeRD 1): `getStandard` in
 *   https://github.com/ZUGFeRD/mustangproject/blob/master/library/src/main/java/org/mustangproject/ZUGFeRD/ZUGFeRDInvoiceImporter.java
 * - `FatturaElettronica` (FatturaPA, Italien):
 *   https://github.com/invopop/gobl.fatturapa/blob/main/schemas/Schema_VFPR12_v1.2.4.xsd
 * - `FatturaElettronicaSemplificata` (FatturaPA, vereinfachte Rechnung):
 *   https://github.com/invopop/gobl.it.sdi/blob/a086507e6528b49ca22a858832dc1852c02f5430/schemas/Schema_VFSM10_v1.0.3.xsd
 * - `Facturae` (Spanien):
 *   https://github.com/josemmo/Facturae-PHP/blob/master/src/FacturaeTraits/ExportableTrait.php
 */
const E_INVOICE_ROOT =
  /^<(?:[^\s<>/:]+:)?(?:Invoice|CreditNote|CrossIndustryInvoice|CrossIndustryDocument|FatturaElettronica|FatturaElettronicaSemplificata|Facturae)[\s/>]/;

/**
 * Was vor dem Wurzelelement stehen darf: Leerraum, XML-Deklaration und andere Anweisungen, Kommentare, DOCTYPE.
 * Beim DOCTYPE endet die interne Teilmenge am ersten `]` vor `>`. Eine Wiederholung über mehrere `[…]` würde bei
 * einem DOCTYPE ohne Ende exponentiell zurücksetzen.
 */
const PROLOG_PART = /\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\]\s*)?>/gy;

/**
 * CSV ist nicht sicher am Inhalt zu erkennen: Dafür muss der Dateiname auf `.csv` enden und der Inhalt Text sein, der
 * nicht leer ist und nicht mit „<“ beginnt. Sonst gälte eine Anmelde- oder Fehlerseite des Portals als Dokument und
 * würde nie erneut geholt.
 */
export function detectFileKind(bytes: Uint8Array, filename?: string): FileKind | null {
  // PDF: "%PDF-" in den ersten 1024 Bytes (manche Erzeuger setzen Müll davor)
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  if (head.includes("%PDF-")) return "pdf";
  if (isEInvoiceXml(bytes)) return "xml";
  if (filename && /\.csv$/i.test(filename) && isCsvText(bytes)) return "csv";
  return null;
}

/** Gültiges UTF-8 ohne Null-Byte, mit Inhalt und kein Markup (etwa `<!DOCTYPE html>`) */
function isCsvText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
    return text !== "" && !text.startsWith("<");
  } catch {
    return false;
  }
}

function isEInvoiceXml(bytes: Uint8Array): boolean {
  // TextDecoder entfernt das BOM
  const text = new TextDecoder(xmlEncoding(bytes)).decode(bytes);
  // Stück für Stück (Flag y): Ein Ausdruck über den ganzen Prolog könnte beim Zurücksetzen einen Kommentar über sein
  // Ende hinaus dehnen und so ein `<html>` davor verschlucken.
  const prolog = Array.from(text.matchAll(PROLOG_PART), ([part]) => part.length);
  const start = prolog.reduce((sum, length) => sum + length, 0);
  return E_INVOICE_ROOT.test(text.slice(start));
}

/** XML darf auch UTF-16 sein, dann mit BOM: https://www.w3.org/TR/xml/#charencoding */
function xmlEncoding(bytes: Uint8Array): "utf-8" | "utf-16le" | "utf-16be" {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return "utf-8";
}
