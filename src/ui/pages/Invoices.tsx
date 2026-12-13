import { Download, Search } from "lucide";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  api,
  downloadInvoice,
  fileUrl,
  formatDate,
  formatDateTime,
  formatMoney,
  formatMonth,
  INVOICE_LIMIT,
  type Invoice,
} from "../api.ts";
import { Badge } from "../components/badge.tsx";
import { Button, buttonClasses } from "../components/button.tsx";
import { cn } from "../components/cn.ts";
import { Dialog } from "../components/dialog.tsx";
import { Icon } from "../components/icon.tsx";
import { Input } from "../components/input.tsx";
import { Select } from "../components/select.tsx";
import { Table, Tbody, Td, Th, Thead, Tr } from "../components/table.tsx";
import { goTo } from "../navigation.ts";
import { m } from "../paraglide/messages.js";
import { Empty, LoadingArea, LoadingText, PageHeader } from "./Shared.tsx";

/** So viele Zeilen auf einmal; „Mehr anzeigen“ holt die nächsten */
const PAGE_SIZE = 100;

/** Summe je Währung, „123,45 € · 12,00 $“ */
const totals = (list: Invoice[]) => {
  const byCurrency = new Map<string, number>();
  for (const i of list) {
    if (i.total === null) continue;
    const w = i.currency ?? "EUR";
    byCurrency.set(w, (byCurrency.get(w) ?? 0) + i.total);
  }
  return [...byCurrency].map(([w, cents]) => formatMoney(cents, w)).join(" · ");
};

export const Invoices = () => {
  const invoices = createMemo(() => api.invoices());
  const accounts = createMemo(() => api.accounts());
  const [selected, setSelected] = createSignal<Invoice | null>(null);
  const [query, setQuery] = createSignal("");
  const [account, setAccount] = createSignal("");
  const [month, setMonth] = createSignal("");
  const [shown, setShown] = createSignal(PAGE_SIZE);

  const nameOf = (id: string | null) => accounts().find((a) => a.id === id)?.name ?? "";
  const months = createMemo(() => [...new Set(invoices().data.map((i) => i.date.slice(0, 7)))]);
  const matches = createMemo(() => {
    const q = query().trim().toLowerCase();
    return invoices().data.filter(
      (i) =>
        (!account() || i.accountId === account()) &&
        (!month() || i.date.startsWith(month())) &&
        (!q ||
          [i.invoiceId, i.title ?? "", nameOf(i.accountId)].some((t) =>
            t.toLowerCase().includes(q),
          )),
    );
  });
  const applyFilter = (fn: () => void) => {
    fn();
    setShown(PAGE_SIZE);
  };

  return (
    <>
      <PageHeader title={m.invoices_title()} description={m.invoices_intro()} />
      <LoadingArea fallback={<LoadingText />}>
        <Show
          when={invoices().data.length > 0}
          fallback={
            <Empty>
              {m.invoices_empty()}{" "}
              <button
                type="button"
                class="font-medium text-foreground underline underline-offset-2"
                onClick={() => goTo("accounts")}
              >
                {m.go_to_accounts()}
              </button>
            </Empty>
          }
        >
          <div class="flex flex-col gap-4">
            <div class="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <div class="relative">
                <Input
                  label={m.search()}
                  type="search"
                  placeholder={m.search_placeholder()}
                  spellcheck="false"
                  autocapitalize="off"
                  class="[&_input]:ps-9"
                  value={query()}
                  onInput={(e) => applyFilter(() => setQuery(e.currentTarget.value))}
                />
                <Icon
                  icon={Search}
                  class="pointer-events-none absolute start-3 bottom-2.5 text-muted-foreground max-md:bottom-3.5"
                />
              </div>
              <Select
                label={m.column_account()}
                onChange={(e) => applyFilter(() => setAccount(e.currentTarget.value))}
              >
                <option value="">{m.all_accounts()}</option>
                <For each={accounts()}>{(a) => <option value={a.id}>{a.name}</option>}</For>
              </Select>
              <Select
                label={m.month()}
                onChange={(e) => applyFilter(() => setMonth(e.currentTarget.value))}
              >
                <option value="">{m.all_months()}</option>
                <For each={months()}>{(mo) => <option value={mo}>{formatMonth(mo)}</option>}</For>
              </Select>
            </div>
            <p class="text-muted-foreground tabular-nums" aria-live="polite">
              {m.invoices_count({ count: matches().length })}
              <Show when={totals(matches())}>{(s) => ` · ${s()}`}</Show>
              <Show when={invoices().total > INVOICE_LIMIT}>
                {` · ${m.invoices_newest({ count: INVOICE_LIMIT })}`}
              </Show>
            </p>
            <Show when={matches().length > 0} fallback={<Empty>{m.no_matches()}</Empty>}>
              <div class="rounded-lg border border-border">
                <Table caption={m.invoices_label()}>
                  <Thead>
                    <Tr>
                      <Th class="ps-4">{m.column_date()}</Th>
                      <Th>{m.column_account()}</Th>
                      <Th>{m.column_number()}</Th>
                      <Th>{m.column_title()}</Th>
                      <Th class="text-end">{m.column_amount()}</Th>
                      <Th>{m.column_forwarding()}</Th>
                      <Th class="pe-4 text-end">
                        <span class="sr-only">{m.download()}</span>
                      </Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    <For each={matches().slice(0, shown())}>
                      {(invoice) => (
                        <InvoiceRow
                          invoice={invoice}
                          accountName={nameOf(invoice.accountId)}
                          selected={selected()?.id === invoice.id}
                          onSelect={() => setSelected(invoice)}
                        />
                      )}
                    </For>
                  </Tbody>
                </Table>
              </div>
              <Show when={matches().length > shown()}>
                <Button
                  variant="outline"
                  class="self-center"
                  onClick={() => setShown((n) => n + PAGE_SIZE)}
                >
                  {m.show_more({ count: Math.min(PAGE_SIZE, matches().length - shown()) })}
                </Button>
              </Show>
            </Show>
          </div>
        </Show>
      </LoadingArea>
      <Show when={selected()}>
        {(invoice) => <Preview invoice={invoice()} onClose={() => setSelected(null)} />}
      </Show>
    </>
  );
};

const InvoiceRow = (props: {
  invoice: Invoice;
  accountName: string;
  selected: boolean;
  onSelect: () => void;
}) => (
  <Tr
    class={cn("cursor-pointer hover:bg-accent", props.selected && "bg-accent")}
    onClick={props.onSelect}
  >
    <Td class="ps-4 whitespace-nowrap">{formatDate(props.invoice.date)}</Td>
    <Td class="max-w-48 truncate">{props.accountName}</Td>
    <Td class="whitespace-nowrap">
      <button
        type="button"
        translate="no"
        class="font-mono text-meta font-medium underline-offset-2 hover:underline"
        onClick={(e) => {
          e.stopPropagation();
          props.onSelect();
        }}
      >
        {props.invoice.invoiceId}
      </button>
    </Td>
    <Td class="max-w-72 truncate text-muted-foreground" title={props.invoice.title ?? undefined}>
      {props.invoice.title ?? ""}
    </Td>
    <Td class="whitespace-nowrap text-end">
      {formatMoney(props.invoice.total, props.invoice.currency)}
    </Td>
    <Td>
      <DeliveryState invoice={props.invoice} />
    </Td>
    <Td class="pe-4 text-end">
      <button
        type="button"
        aria-label={m.download_number({ number: props.invoice.invoiceId })}
        title={m.download()}
        class={cn(buttonClasses({ variant: "icon", size: "sm" }), "size-8 px-0! max-md:size-11")}
        onClick={(e) => {
          e.stopPropagation();
          downloadInvoice(props.invoice.id);
        }}
      >
        <Icon icon={Download} />
      </button>
    </Td>
  </Tr>
);

const Preview = (props: { invoice: Invoice; onClose: () => void }) => (
  <Dialog
    open
    width="wide"
    title={m.invoice_title({ number: props.invoice.invoiceId })}
    onClose={props.onClose}
    actions={
      <>
        <Button variant="outline" onClick={props.onClose}>
          {m.close()}
        </Button>
        <Button onClick={() => downloadInvoice(props.invoice.id)}>
          <Icon icon={Download} />
          {m.download()}
        </Button>
      </>
    }
  >
    <div class="flex flex-col gap-3">
      <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
        <Badge>{props.invoice.kind.toUpperCase()}</Badge>
        <span>{formatDate(props.invoice.date)}</span>
        <Show when={props.invoice.total !== null}>
          <span>· {formatMoney(props.invoice.total, props.invoice.currency)}</span>
        </Show>
        <span>· {m.fetched_at({ time: formatDateTime(props.invoice.fetchedAt) })}</span>
      </p>
      <iframe
        title={m.invoice_title({ number: props.invoice.invoiceId })}
        src={fileUrl(props.invoice.id)}
        class="h-[70dvh] w-full rounded-md border border-border bg-white"
      />
    </div>
  </Dialog>
);

const DeliveryState = (props: { invoice: Invoice }) => {
  const count = (status: string) =>
    props.invoice.deliveries.filter((d) => d.status === status).length;
  return (
    <Show
      when={props.invoice.deliveries.length > 0}
      fallback={<span class="text-muted-foreground">–</span>}
    >
      <span class="flex gap-1">
        <Show when={count("sent")}>
          <Badge tone="success">{m.count_delivered({ count: count("sent") })}</Badge>
        </Show>
        <Show when={count("pending")}>
          <Badge tone="warning">{m.count_pending({ count: count("pending") })}</Badge>
        </Show>
        <Show when={count("failed")}>
          <Badge tone="danger">{m.count_failed({ count: count("failed") })}</Badge>
        </Show>
      </span>
    </Show>
  );
};
