/**
 * Text der Rückfrage vor dem Verwerfen offener Zustellungen (#64), ohne Oberfläche, damit Tests ihn prüfen können.
 * Zustellungen von Rechnungen ohne Konto nennt er eigens: Sind es alle, mit „Sie gehört“ / „Alle gehören“, sonst mit
 * „Eine/{count} der Zustellungen, die verworfen würden“.
 */
import { m } from "./paraglide/messages.js";
import type { Locale } from "./paraglide/runtime.js";

/** Was die 409-Antwort des Servers meldet: Anzahl, davon Dokumente ohne Konto */
export type Discard = { count: number; withoutAccount: number };

/** Die Rückfrage des Servers (409), oder null bei einem anderen Fehler */
export const discardOf = (error: unknown): Discard | null => {
  const e = error as { messageCode?: string; params?: { count?: number; withoutAccount?: number } };
  if (e?.messageCode !== "target_discards_open_deliveries") return null;
  return { count: e.params?.count ?? 0, withoutAccount: e.params?.withoutAccount ?? 0 };
};

export function discardText(d: Discard, target: string, locale?: Locale) {
  const options = locale ? { locale } : undefined;
  const without =
    d.withoutAccount === 0
      ? ""
      : d.withoutAccount === d.count
        ? m.target_accounts_discard_without_account_all({ count: d.count }, options)
        : m.target_accounts_discard_without_account({ count: d.withoutAccount }, options);
  return [m.target_accounts_discard_question({ count: d.count, target }, options), without]
    .filter(Boolean)
    .join(" ");
}
