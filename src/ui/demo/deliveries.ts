/** Zustellungen der Demo, wie sie der Server ausgibt: neueste zuerst, auf Wunsch nur ein Zustand */
import type { Delivery } from "../api.ts";
import type { DemoState } from "./data.ts";

export function delivery(state: DemoState, d: DemoState["deliveries"][number]): Delivery {
  const i = state.invoices.find((x) => x.id === d.invoiceId);
  return {
    ...d,
    recipeId: i?.recipeId ?? "",
    externalInvoiceId: i?.invoiceId ?? "",
    date: i?.date ?? "",
    accountName: state.accounts.find((a) => a.id === i?.accountId)?.name ?? null,
  };
}

export const deliveryList = (state: DemoState, status: string | undefined) =>
  state.deliveries
    .filter((d) => !status || d.status === status)
    .reverse()
    .map((d) => delivery(state, d));
