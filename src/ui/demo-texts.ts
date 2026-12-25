/**
 * Meldungen, die es nur in der Demo gibt. Sie stehen außerhalb von demo/, weil die Prüfung der Texte (checks i18n)
 * den Ordner mit den ausgedachten Daten nicht liest und sie sonst für unbenutzt hielte.
 */
import { m } from "./paraglide/messages.js";

export const demoTexts = {
  codeDigits: () => m.demo_code_digits(),
  unavailable: (request: string) => m.demo_unavailable({ request }),
  noMail: () => m.demo_no_mail(),
  noWindow: () => m.demo_no_window(),
  noAccess: () => m.demo_no_access(),
  noTokens: () => m.demo_no_tokens(),
};
