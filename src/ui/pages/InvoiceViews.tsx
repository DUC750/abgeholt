/** Tabelle, Karten und Vorschau der Rechnungsliste; ohne die Filter der Seite. */
import { Download } from "lucide";
import { For, Show } from "solid-js";
import {
  downloadInvoice,
  fileUrl,
  formatDate,
  formatDateTime,
  formatMoney,
  formatMonth,
  type Invoice,
} from "../api.ts";
import { Badge } from "../components/badge.tsx";
import { Button } from "../components/button.tsx";
import { cn } from "../components/cn.ts";
import { Dialog } from "../components/dialog.tsx";
import { Icon } from "../components/icon.tsx";
import { Table, Tbody, Td, Th, Thead, Tr } from "../components/table.tsx";
import { m } from "../paraglide/messages.js";

type Months = { month: string; shown: Invoice[]; total: string }[];
type ListProps = {
  months: Months;
  nameOf: (accountId: string | null) => string;
  kindLabel: (kind: string) => string;
  onSelect: (invoice: Invoice) => void;
};

const DownloadButton = (props: { invoice: Invoice; kindLabel: (kind: string) => string }) => (
  <Button
    size="sm"
    variant="icon"
    aria-label={m.download_document({
      kind: props.kindLabel(props.invoice.documentKind),
      number: props.invoice.invoiceId,
    })}
    title={m.download()}
    onClick={(e) => {
      e.stopPropagation();
      downloadInvoice(props.invoice.id);
    }}
  >
    <Icon icon={Download} />
  </Button>
);

export const InvoiceTable = (props: ListProps & { selected: Invoice | null }) => (
  <div class="rounded-lg border border-border">
    <Table caption={m.invoices_label()}>
      <Thead>
        <Tr>
          <Th class="ps-4">{m.column_date()}</Th>
          <Th>{m.column_account()}</Th>
          <Th class="w-full">{m.column_title()}</Th>
          <Th>{m.column_number()}</Th>
          <Th class="text-end">{m.column_amount()}</Th>
          <Th>{m.column_forwarding()}</Th>
          <Th class="pe-4 text-end">
            <span class="sr-only">{m.download()}</span>
          </Th>
        </Tr>
      </Thead>
      <For each={props.months}>
        {(group) => (
          <Tbody class="border-b border-border last:border-0">
            <Tr class="bg-muted">
              <th scope="rowgroup" colspan={4} class="h-8 px-4 text-start font-medium">
                {formatMonth(group.month)}
              </th>
              <Td class="h-8 whitespace-nowrap text-end text-muted-foreground">{group.total}</Td>
              <td colspan={2} />
            </Tr>
            <For each={group.shown}>
              {(invoice) => (
                <InvoiceRow
                  invoice={invoice}
                  accountName={props.nameOf(invoice.accountId)}
                  kindLabel={props.kindLabel}
                  selected={props.selected?.id === invoice.id}
                  onSelect={() => props.onSelect(invoice)}
                />
              )}
            </For>
          </Tbody>
        )}
      </For>
    </Table>
  </div>
);

const InvoiceRow = (props: {
  invoice: Invoice;
  accountName: string;
  kindLabel: (kind: string) => string;
  selected: boolean;
  onSelect: () => void;
}) => (
  <Tr
    class={cn("cursor-pointer hover:bg-accent", props.selected && "bg-accent")}
    onClick={props.onSelect}
  >
    <Td class="ps-4 whitespace-nowrap text-muted-foreground">{formatDate(props.invoice.date)}</Td>
    <Td class="max-w-48 truncate font-medium" title={props.accountName}>
      {props.accountName}
    </Td>
    <Td class="max-w-0 truncate text-muted-foreground" title={props.invoice.title ?? undefined}>
      <Show when={props.invoice.documentKind !== "invoice"}>
        <Badge>{props.kindLabel(props.invoice.documentKind)}</Badge>{" "}
      </Show>
      {props.invoice.title ?? ""}
    </Td>
    <Td class="whitespace-nowrap">
      <button
        type="button"
        translate="no"
        class="font-mono text-meta text-muted-foreground underline-offset-2 hover:underline"
        onClick={(e) => {
          e.stopPropagation();
          props.onSelect();
        }}
      >
        {props.invoice.invoiceId}
      </button>
    </Td>
    <Td class="whitespace-nowrap text-end font-semibold">
      {formatMoney(props.invoice.total, props.invoice.currency)}
    </Td>
    <Td>
      <DeliveryState invoice={props.invoice} />
    </Td>
    <Td class="pe-4 text-end">
      <DownloadButton invoice={props.invoice} kindLabel={props.kindLabel} />
    </Td>
  </Tr>
);

/** Ohne Platz für die Tabelle: je Monat eine Liste, je Rechnung Konto und Betrag, darunter der Rest */
export const InvoiceCards = (props: ListProps) => (
  <div class="flex flex-col gap-5">
    <For each={props.months}>
      {(group) => (
        <section class="flex flex-col gap-2">
          <div class="flex items-baseline justify-between gap-3 px-4">
            <h2 class="font-medium">{formatMonth(group.month)}</h2>
            <span class="text-meta text-muted-foreground tabular-nums">{group.total}</span>
          </div>
          <ul class="divide-y divide-border rounded-lg border border-border">
            <For each={group.shown}>
              {(invoice) => (
                <InvoiceCard
                  invoice={invoice}
                  accountName={props.nameOf(invoice.accountId)}
                  kindLabel={props.kindLabel}
                  onSelect={() => props.onSelect(invoice)}
                />
              )}
            </For>
          </ul>
        </section>
      )}
    </For>
  </div>
);

const InvoiceCard = (props: {
  invoice: Invoice;
  accountName: string;
  kindLabel: (kind: string) => string;
  onSelect: () => void;
}) => (
  <li class="flex items-center pe-1">
    <button
      type="button"
      class="flex min-w-0 flex-1 flex-col gap-0.5 py-2.5 ps-4 pe-1 text-start tabular-nums"
      onClick={props.onSelect}
    >
      <span class="flex w-full items-baseline justify-between gap-3">
        <span class="min-w-0 truncate font-medium">{props.accountName}</span>
        <span class="shrink-0 font-semibold">
          {formatMoney(props.invoice.total, props.invoice.currency)}
        </span>
      </span>
      <span class="flex w-full items-center gap-2 text-meta text-muted-foreground">
        <Show when={props.invoice.documentKind !== "invoice"}>
          <Badge>{props.kindLabel(props.invoice.documentKind)}</Badge>
        </Show>
        <span class="min-w-0 truncate">{props.invoice.title}</span>
      </span>
      <span class="flex w-full flex-wrap items-center gap-x-2 text-meta text-muted-foreground">
        <span>{formatDate(props.invoice.date)}</span>
        <span class="min-w-0 truncate font-mono" translate="no">
          {props.invoice.invoiceId}
        </span>
        <DeliveryState invoice={props.invoice} />
      </span>
    </button>
    <DownloadButton invoice={props.invoice} kindLabel={props.kindLabel} />
  </li>
);

export const InvoicePreview = (props: {
  invoice: Invoice;
  kindLabel: (kind: string) => string;
  onClose: () => void;
}) => {
  const title = () =>
    props.invoice.documentKind === "invoice"
      ? m.invoice_title({ number: props.invoice.invoiceId })
      : m.document_title({
          kind: props.kindLabel(props.invoice.documentKind),
          number: props.invoice.invoiceId,
        });
  return (
    <Dialog
      open
      width="wide"
      title={title()}
      closeLabel={m.close()}
      onClose={props.onClose}
      actions={
        <Button onClick={() => downloadInvoice(props.invoice.id)}>
          <Icon icon={Download} />
          {m.download()}
        </Button>
      }
    >
      <div class="flex flex-col gap-3">
        <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
          <Badge>{props.invoice.kind.toUpperCase()}</Badge>
          <Show when={props.invoice.documentKind !== "invoice"}>
            <Badge>{props.kindLabel(props.invoice.documentKind)}</Badge>
          </Show>
          <span>{formatDate(props.invoice.date)}</span>
          <Show when={props.invoice.total !== null}>
            <span>· {formatMoney(props.invoice.total, props.invoice.currency)}</span>
          </Show>
          <span>· {m.fetched_at({ time: formatDateTime(props.invoice.fetchedAt) })}</span>
        </p>
        <Show
          when={props.invoice.kind !== "csv"}
          fallback={
            <p class="rounded-md border border-dashed border-border px-4 py-10 text-center text-muted-foreground">
              {m.document_preview_unavailable()}
            </p>
          }
        >
          <iframe
            title={title()}
            src={fileUrl(props.invoice.id)}
            class="h-[70dvh] w-full rounded-md border border-border bg-white"
          />
        </Show>
      </div>
    </Dialog>
  );
};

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
