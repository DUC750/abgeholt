/** Erkennt am Inhalt, ob eine Datei ein PDF, ein XML (E-Rechnung) oder eine CSV ist. */
export type FileKind = "pdf" | "xml" | "csv";

export const contentTypes: Record<FileKind, string> = {
  pdf: "application/pdf",
  xml: "application/xml",
  csv: "text/csv; charset=utf-8",
};

/**
 * CSV ist nicht sicher am Inhalt zu erkennen: Dafür muss der Dateiname auf `.csv` enden und der Inhalt Text sein, der
 * nicht leer ist und nicht mit „<“ beginnt. Sonst gälte eine Anmelde- oder Fehlerseite des Portals als Dokument und
 * würde nie erneut geholt.
 */
export function detectFileKind(bytes: Uint8Array, filename?: string): FileKind | null {
  // PDF: "%PDF-" in den ersten 1024 Bytes (manche Erzeuger setzen Müll davor)
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  if (head.includes("%PDF-")) return "pdf";
  // XML: nach BOM und Leerraum beginnt es mit "<"
  const text = new TextDecoder("utf-8").decode(bytes.subarray(0, 512)).replace(/^﻿/, "");
  if (/^\s*<(\?xml|[A-Za-z_][\w.:-]*)/.test(text)) return "xml";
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
