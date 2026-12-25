/**
 * Konten je Ziel in der Demo (#64), wie service/target-accounts.ts: „all“ oder eine Liste, Haken eines einzelnen
 * Kontos, vor dem Verwerfen offener Zustellungen ein Fehler mit Anzahl wie das 409 des Servers, und das Verwerfen
 * beim Löschen eines Kontos.
 */
import { m } from "../paraglide/messages.js";
import type { DemoState } from "./data.ts";
import { type Body, DemoError } from "./route.ts";

type Selection = "all" | string[];

/** Auswahl aus einem Aufruf; unbekannte Konten wie der Server ablehnen */
export function selectionFrom(state: DemoState, value: unknown): Selection | undefined {
  if (value === undefined) return undefined;
  if (value === "all") return "all";
  const ids = value as string[];
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
  if (duplicate) throw new DemoError(m.error_target_account_duplicate({ id: duplicate }));
  const unknown = ids.find((id) => !state.accounts.some((a) => a.id === id));
  if (unknown) throw new DemoError(m.error_target_account_unknown({ id: unknown }));
  return [...ids].sort();
}

/** Nach dem Haken eines Kontos; alle einzeln angehakt wird wieder „all“ */
export function toggledSelection(state: DemoState, current: Selection, b: Body): Selection {
  const accountId = String(b.accountId);
  if (!state.accounts.some((a) => a.id === accountId))
    throw new DemoError(m.error_target_account_unknown({ id: accountId }));
  const all = current === "all" ? state.accounts.map((a) => a.id) : current;
  const rest = all.filter((id) => id !== accountId);
  if (b.selected !== true) return rest;
  return rest.length + 1 === state.accounts.length ? "all" : [...rest, accountId].sort();
}

/** Konto einer Rechnung der Demo, null ohne Konto */
const accountOf = (state: DemoState, invoiceId: string) =>
  state.invoices.find((i) => i.id === invoiceId)?.accountId ?? null;

const KIND_ID = /^[a-z][a-z0-9-]{0,31}$/;

/** Dokumentenarten aus einem Aufruf; ungültige oder doppelte wie der Server ablehnen */
export function kindsFrom(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string"))
    throw new DemoError(m.error_target_kind_invalid({ kind: String(value) }));
  const kinds = value as string[];
  const duplicate = kinds.find((kind, i) => kinds.indexOf(kind) !== i);
  if (duplicate) throw new DemoError(m.error_target_kind_duplicate({ kind: duplicate }));
  const invalid = kinds.find((kind) => !KIND_ID.test(kind));
  if (invalid) throw new DemoError(m.error_target_kind_invalid({ kind: invalid }));
  return [...kinds].sort();
}

/**
 * Offene Zustellungen, die genau diese Änderung wegnimmt (wie der Server): Konten- und Artenauswahl werden
 * gemeinsam geprüft. Ohne Bestätigung ein Fehler mit Anzahl, sonst sind sie danach aus den Zustellungen entfernt.
 */
export function discardChanged(
  state: DemoState,
  webhookId: string,
  nextAccounts: Selection | undefined,
  nextKinds: string[] | undefined,
  confirmed: boolean,
) {
  const target = state.webhooks.find((w) => w.id === webhookId);
  if (!target) return;
  const removed = state.deliveries.filter((d) => {
    if (d.webhookId !== webhookId || d.status === "sent") return false;
    const invoice = state.invoices.find((i) => i.id === d.invoiceId);
    const accountId = invoice?.accountId ?? null;
    const accountRemoved =
      nextAccounts !== undefined &&
      nextAccounts !== "all" &&
      (target.accounts === "all"
        ? accountId === null || !nextAccounts.includes(accountId)
        : accountId !== null &&
          target.accounts.includes(accountId) &&
          !nextAccounts.includes(accountId));
    const kindRemoved =
      nextKinds !== undefined && invoice !== undefined && !nextKinds.includes(invoice.documentKind);
    return accountRemoved || kindRemoved;
  });
  if (removed.length > 0 && !confirmed) {
    const count = removed.length;
    const withoutAccount = removed.filter((d) => accountOf(state, d.invoiceId) === null).length;
    throw Object.assign(new DemoError(`${count} wartende oder gescheiterte Zustellungen`), {
      messageCode: "target_discards_open_deliveries",
      params: { count, withoutAccount },
    });
  }
  state.deliveries = state.deliveries.filter((d) => !removed.includes(d));
}

/** Nur die Kontenauswahl ändern (Haken eines Paares); die Arten bleiben wie sie sind */
export function discardOutside(
  state: DemoState,
  webhookId: string,
  next: Selection,
  confirmed: boolean,
) {
  discardChanged(state, webhookId, next, undefined, confirmed);
}

/** Ein Konto wird gelöscht: seine offenen Zustellungen an Ziele ohne „all“ fallen weg (wie auf dem Server) */
export function discardForDeletedAccount(state: DemoState, accountId: string) {
  const selective = new Set(state.webhooks.filter((w) => w.accounts !== "all").map((w) => w.id));
  state.deliveries = state.deliveries.filter(
    (d) =>
      d.status === "sent" ||
      !selective.has(d.webhookId) ||
      accountOf(state, d.invoiceId) !== accountId,
  );
}

/** Bekommt das Ziel Rechnungen dieses Kontos? */
export const receivesAccount = (selection: Selection, accountId: string | null) =>
  selection === "all" || (accountId !== null && selection.includes(accountId));
