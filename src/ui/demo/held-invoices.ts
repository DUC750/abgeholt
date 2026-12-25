/**
 * Antwort auf die Frage eines neuen Kontos in der Demo (#84), mit den Fehlern des Servers. Abrufe der Demo holen nichts
 * Neues, also gibt es nichts Zurückgehaltenes zu senden.
 */
import { m } from "../paraglide/messages.js";
import type { DemoState } from "./data.ts";
import { DemoError } from "./route.ts";

export function releaseAccount(state: DemoState, id: string) {
  const a = state.accounts.find((x) => x.id === id);
  if (!a) throw new DemoError(m.error_account_not_found());
  if (a.released) throw new DemoError(m.error_account_already_released());
  a.released = true;
  return { queued: 0, targets: [] };
}
