/**
 * Was ändert eine Anfrage an einem gespeicherten Ziel? Nur das wird geprüft: Ein Ziel, das vor einer strengeren Regel
 * gespeichert wurde (#104, #105), lässt sich weiter umbenennen und schalten, obwohl die Oberfläche Adresse,
 * Parameter, Betreff und Text unverändert mitschickt. Abgewiesen wird erst, wer sie ändert.
 */
import type { webhooks } from "../db/schema.ts";

type Fields = {
  url?: string;
  headers?: Record<string, string>;
  params?: Record<string, string>;
  subject?: string;
  text?: string;
};

/**
 * Unverändert ist der gespeicherte Wert oder das, was ein Formular daraus macht: Zeilenenden als LF (Textfeld) und,
 * unabhängig davon, ohne Leerraum am Rand (die Dialoge schneiden Adresse, Betreff und Parameter ab, den Text nicht).
 */
const unchanged = (next: string, stored: string) =>
  [stored, stored.replace(/\r\n?/g, "\n")].some((v) => next === v || next === v.trim());

/** Die Einträge, die keinem gespeicherten entsprechen, jeder für sich verglichen */
const changedEntries = (next: Record<string, string>, stored: Record<string, string>) => {
  const before = Object.entries(stored);
  return Object.fromEntries(
    Object.entries(next).filter(
      ([name, value]) => !before.some(([k, v]) => unchanged(name, k) && unchanged(value, v)),
    ),
  );
};

/** `headers` sind die entschlüsselten gespeicherten Werte; sie verlassen den Server nicht. */
export function changedOnly<T extends Fields>(
  row: typeof webhooks.$inferSelect,
  headers: Record<string, string>,
  fields: T,
): T {
  const next = { ...fields };
  if (next.headers !== undefined) next.headers = changedEntries(next.headers, headers);
  if (next.url !== undefined && unchanged(next.url, row.url)) delete next.url;
  if (next.params !== undefined)
    next.params = changedEntries(next.params, JSON.parse(row.params) as Record<string, string>);
  if (next.subject !== undefined && unchanged(next.subject, row.emailSubject ?? ""))
    delete next.subject;
  if (next.text !== undefined && unchanged(next.text, row.emailText ?? "")) delete next.text;
  return next;
}
