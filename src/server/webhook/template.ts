/**
 * Platzhalter in URL, Headern und Parametern des Datei-Webhooks: {{recipe}}, {{invoice_id}} …
 * Leerzeichen in den Klammern sind erlaubt ({{ recipe }}).
 */
export const placeholders = {
  recipe: "Rezept-ID, z. B. amazon-de",
  recipe_name: "Name des Rezepts, z. B. Amazon.de",
  account: "Name des Kontos",
  invoice_id: "Rechnungs-ID im Portal",
  date: "Rechnungsdatum JJJJ-MM-TT",
  title: "Titel der Rechnung (leer, wenn das Portal keinen nennt)",
  filename: "Dateiname der Rechnung mit Endung",
} as const;

export type PlaceholderValues = Record<keyof typeof placeholders, string>;

/**
 * Was als Platzhalter gilt, für Ziele und Ziel-Vorlagen: auch Großbuchstaben, Ziffern und -, damit ein Tippfehler wie
 * {{Recipe}} oder {{invoice-id}} beim Speichern auffällt. Anderes in Klammern ({{ $json.id }}) bleibt fremde Syntax.
 */
export const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

/** Unbekannte Platzhalter im Text, für die Prüfung beim Speichern. */
export function unknownPlaceholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)]
    .map((m) => m[1] ?? "")
    .filter((name) => !Object.hasOwn(placeholders, name));
}

export function render(
  text: string,
  values: PlaceholderValues,
  encode: (value: string) => string = (v) => v,
): string {
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    Object.hasOwn(values, name) ? encode(values[name as keyof PlaceholderValues]) : whole,
  );
}
