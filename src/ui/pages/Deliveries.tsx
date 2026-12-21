/** Die Zustellungen der Seite Weitergabe: offen, was Handeln braucht, darunter eingeklappt, was angekommen ist. */
import { createSignal, For, Show } from "solid-js";
import { DELIVERY_LIMIT, type Delivery, formatDate, formatDateTime } from "../api.ts";
import { Badge } from "../components/badge.tsx";
import { Button } from "../components/button.tsx";
import { deliveryErrorText } from "../errors.ts";
import { m } from "../paraglide/messages.js";
import { DeliveryBadge, Panel } from "./Shared.tsx";

const Invoice = (props: { delivery: Delivery }) => (
  <span class="flex min-w-0 flex-col">
    <span class="truncate font-medium">
      {props.delivery.accountName ?? props.delivery.recipeId}
    </span>
    <span class="truncate text-meta text-muted-foreground">
      {formatDate(props.delivery.date)} ·{" "}
      <span class="font-mono" translate="no">
        {props.delivery.externalInvoiceId}
      </span>
    </span>
  </span>
);

/** Eine wartende oder gescheiterte Zustellung mit ganzer Fehlermeldung und „Jetzt senden“ */
const OpenDelivery = (props: {
  delivery: Delivery;
  target: string;
  locked: boolean;
  onSend: () => void;
}) => (
  <li class="grid gap-x-4 gap-y-2 px-4 py-3 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto] @2xl:items-center">
    <Invoice delivery={props.delivery} />
    <span class="flex min-w-0 flex-col gap-0.5">
      <span class="flex flex-wrap items-center gap-x-2">
        <DeliveryBadge status={props.delivery.status} />
        <span>{m.delivery_to({ target: props.target })}</span>
      </span>
      <span class="break-words text-meta text-muted-foreground">
        {[
          deliveryErrorText(props.delivery),
          props.delivery.attempts > 1 ? m.attempts_count({ count: props.delivery.attempts }) : null,
          props.delivery.status === "pending"
            ? m.next_attempt({ time: formatDateTime(props.delivery.nextAttemptAt) })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </span>
    <Button
      size="sm"
      variant="attention"
      class="justify-self-start"
      aria-label={m.send_now_for({
        number: props.delivery.externalInvoiceId,
        target: props.target,
      })}
      locked={props.locked}
      onClick={props.onSend}
    >
      {m.send_now()}
    </Button>
  </li>
);

const SentDelivery = (props: { delivery: Delivery; target: string }) => (
  <li class="grid gap-x-4 gap-y-0.5 px-4 py-2 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] @2xl:items-center">
    <Invoice delivery={props.delivery} />
    <span class="text-meta text-muted-foreground">
      {m.delivery_to({ target: props.target })} ·{" "}
      {m.accepted_at({ time: formatDateTime(props.delivery.deliveredAt) })}
    </span>
  </li>
);

/** Angekommenes, eingeklappt; die Zeilen entstehen erst beim Aufklappen */
const SentDeliveries = (props: {
  list: Delivery[];
  total: number;
  targetName: (id: string) => string;
}) => {
  const [open, setOpen] = createSignal(false);
  return (
    <details
      class="rounded-lg border border-border @container"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary class="px-4 py-3 font-medium max-md:min-h-11">
        {m.deliveries_sent({ count: Math.max(props.total, props.list.length) })}
      </summary>
      <Show when={open()}>
        <Show when={props.list.length >= DELIVERY_LIMIT}>
          <p class="px-4 pb-2 text-meta text-muted-foreground">
            {m.deliveries_newest({ count: DELIVERY_LIMIT })}
          </p>
        </Show>
        <ul
          class="divide-y divide-border border-t border-border"
          aria-label={m.deliveries_sent_label()}
        >
          <For each={props.list} keyed={(d) => d.id}>
            {(d) => <SentDelivery delivery={d()} target={props.targetName(d().webhookId)} />}
          </For>
        </ul>
      </Show>
    </details>
  );
};

/** Abgefragt wird je Zustand; am Limit fehlen in der Liste womöglich ältere */
const reachesLimit = (list: Delivery[]) =>
  (["failed", "pending"] as const).some(
    (status) => list.filter((d) => d.status === status).length >= DELIVERY_LIMIT,
  );

export const Deliveries = (props: {
  /** Gescheiterte und wartende, die gescheiterten zuerst */
  open: Delivery[];
  sent: Delivery[];
  /** Alle zugestellten, auch die nicht geladenen */
  sentTotal: number;
  targetName: (id: string) => string;
  locked: boolean;
  onSend: (d: Delivery) => void;
}) => (
  <div class="flex flex-col gap-3">
    <Show
      when={props.open.length > 0}
      fallback={
        <p>
          <Badge tone="success">{m.deliveries_all_sent()}</Badge>
        </p>
      }
    >
      <Panel class="@container">
        <ul class="divide-y divide-border" aria-label={m.deliveries_open_label()}>
          <For each={props.open} keyed={(d) => d.id}>
            {(d) => (
              <OpenDelivery
                delivery={d()}
                target={props.targetName(d().webhookId)}
                locked={props.locked}
                onSend={() => props.onSend(d())}
              />
            )}
          </For>
        </ul>
        <Show when={reachesLimit(props.open)}>
          <p class="border-t border-border px-4 py-2 text-meta text-muted-foreground">
            {m.deliveries_newest({ count: DELIVERY_LIMIT })}
          </p>
        </Show>
      </Panel>
    </Show>
    <Show when={props.sent.length > 0}>
      <SentDeliveries list={props.sent} total={props.sentTotal} targetName={props.targetName} />
    </Show>
  </div>
);
