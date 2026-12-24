/** Die Rechnungsliste der Demo: filtert, summiert und nennt die Auswahl wie der Server (service/invoices.ts) */
import type { DemoState } from "./data.ts";

function matchingInvoices(state: DemoState, query: URLSearchParams) {
  const [accountId, documentKind, from, to] = ["accountId", "documentKind", "from", "to"].map(
    (key) => query.get(key),
  );
  const q = query.get("q")?.trim().toLowerCase();
  const nameOf = (id: string | null) => state.accounts.find((a) => a.id === id)?.name;
  return state.invoices
    .filter(
      (i) =>
        (!accountId || i.accountId === accountId) &&
        (!documentKind || i.documentKind === documentKind) &&
        (!from || i.date >= from) &&
        (!to || i.date <= to) &&
        (!q ||
          [i.invoiceId, i.title, nameOf(i.accountId)].some((t) => t?.toLowerCase().includes(q))),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
}

const withDeliveries = (state: DemoState) => (i: DemoState["invoices"][number]) => ({
  ...i,
  deliveries: state.deliveries
    .filter((d) => d.invoiceId === i.id)
    .map(({ id, webhookId, status, attempts, responseStatus, lastError }) => ({
      id,
      webhookId,
      status,
      attempts,
      responseStatus,
      lastError,
    })),
});

export function invoiceList(state: DemoState, query: URLSearchParams) {
  const data = matchingInvoices(state, query);
  const sums = new Map<string, number>();
  for (const i of data)
    if (i.total !== null)
      sums.set(i.currency ?? "EUR", (sums.get(i.currency ?? "EUR") ?? 0) + i.total);
  return {
    data: data.map(withDeliveries(state)),
    total: data.length,
    sums: [...sums].map(([currency, total]) => ({ currency, total })),
    months: [...new Set(state.invoices.map((i) => i.date.slice(0, 7)))].sort().reverse(),
    kinds: [...new Set(state.invoices.map((i) => i.documentKind))],
  };
}
