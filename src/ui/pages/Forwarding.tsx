import { Pencil, Plus, RefreshCw } from "lucide";
import { createMemo, createSignal, For, refresh, Show } from "solid-js";
import {
  type Account,
  api,
  type Delivery,
  type EmailTarget,
  formatDate,
  formatDateTime,
  type Webhook,
  type WebhookTarget,
} from "../api.ts";
import { Badge } from "../components/badge.tsx";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { Table, Tbody, Td, Th, Thead, Tr } from "../components/table.tsx";
import { deliveryErrorText } from "../errors.ts";
import { refreshOverview } from "../overview.ts";
import { m } from "../paraglide/messages.js";
import { triState } from "../target-selection.ts";
import type { TargetTemplate } from "../target-template.ts";
import { EmailTargetForm } from "./EmailDialogs.tsx";
import {
  ConfirmDialog,
  createAction,
  DeliveryBadge,
  Empty,
  ErrorMessage,
  LoadingArea,
  LoadingText,
  PageHeader,
  Panel,
  Section,
  StatusMessage,
} from "./Shared.tsx";
import { selectionNames } from "./TargetAccounts.tsx";
import { AddTargetDialog, type TargetChoice, TemplateDialog } from "./TargetDialogs.tsx";
import { type Draft, draftFrom, emptyDraft, WebhookForm } from "./WebhookDialogs.tsx";

/** Was Handeln braucht zuerst (gescheitert, wartend), dann die neuesten */
const RANK = { failed: 0, pending: 1, sent: 2 } as const;
const sorted = (list: Delivery[]) =>
  [...list].sort(
    (a, b) => RANK[a.status] - RANK[b.status] || b.createdAt.localeCompare(a.createdAt),
  );

type FormState =
  | { kind: "add" }
  | { kind: "template"; template: TargetTemplate }
  | { kind: "target"; webhook: WebhookTarget | null; draft: Draft }
  | { kind: "email"; target: EmailTarget | null };

const editForm = (target: Webhook): FormState =>
  target.kind === "email"
    ? { kind: "email", target }
    : { kind: "target", webhook: target, draft: draftFrom(target) };

export const Forwarding = () => {
  const webhooks = createMemo(() => api.webhooks());
  const deliveries = createMemo(() => api.deliveries());
  const accounts = createMemo(() => api.accounts());
  const [form, setForm] = createSignal<FormState | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  /** Rückfrage vor „Vorhandene senden“ an ein E-Mail-Ziel: jede Rechnung wird eine Mail */
  const [confirmSend, setConfirmSend] = createSignal<{ target: Webhook; count: number } | null>(
    null,
  );
  const action = createAction();

  const reload = () => {
    refresh(webhooks);
    refresh(deliveries);
    void refreshOverview();
  };
  const runAction = (fn: () => Promise<unknown>) => {
    setNotice(null);
    void action.run(fn).then(reload);
  };
  const done = () => {
    setForm(null);
    reload();
  };
  const sendExisting = (target: Webhook) => async () => {
    const { queued } = await api.sendExisting(target.id);
    setNotice(m.existing_queued({ count: queued, target: target.name }));
  };
  const askSend = (target: Webhook) =>
    runAction(async () => {
      if (target.kind !== "email") return sendExisting(target)();
      const { count } = await api.countExisting(target.id);
      if (count === 0) return sendExisting(target)();
      setConfirmSend({ target, count });
    });

  return (
    <>
      <PageHeader
        title={m.forwarding_title()}
        description={m.forwarding_intro()}
        actions={
          <Button onClick={() => setForm({ kind: "add" })}>
            <Icon icon={Plus} />
            {m.target_add()}
          </Button>
        }
      />
      <ErrorMessage text={action.error()} />
      <StatusMessage text={notice()} />
      <LoadingArea fallback={<LoadingText />}>
        <Section title={m.targets_title()}>
          <Show when={webhooks().data.length > 0} fallback={<Empty>{m.webhooks_empty()}</Empty>}>
            <Panel>
              <ul class="divide-y divide-border" aria-label={m.targets_title()}>
                <For each={webhooks().data}>
                  {(webhook) => (
                    <Target
                      webhook={webhook}
                      accounts={accounts()}
                      locked={action.running()}
                      onSend={() => askSend(webhook)}
                      onEdit={() => setForm(editForm(webhook))}
                    />
                  )}
                </For>
              </ul>
            </Panel>
          </Show>
        </Section>
        <Section
          title={m.deliveries_title()}
          action={
            <Button size="sm" variant="outline" onClick={reload}>
              <Icon icon={RefreshCw} />
              {m.refresh()}
            </Button>
          }
        >
          <Show when={deliveries().length > 0} fallback={<Empty>{m.deliveries_empty()}</Empty>}>
            <div class="rounded-lg border border-border">
              <Table caption={m.deliveries_title()}>
                <Thead>
                  <Tr>
                    <Th class="ps-4">{m.column_invoice()}</Th>
                    <Th>{m.column_target()}</Th>
                    <Th>{m.column_state()}</Th>
                    <Th class="text-end">{m.column_attempts()}</Th>
                    <Th>{m.column_response()}</Th>
                    <Th class="pe-4 text-end">
                      <span class="sr-only">{m.column_action()}</span>
                    </Th>
                  </Tr>
                </Thead>
                <Tbody>
                  <For each={sorted(deliveries())}>
                    {(d) => (
                      <DeliveryRow
                        delivery={d}
                        target={webhooks().data.find((w) => w.id === d.webhookId)?.name ?? "–"}
                        locked={action.running()}
                        onSend={() => runAction(() => api.retryDelivery(d.id))}
                      />
                    )}
                  </For>
                </Tbody>
              </Table>
            </div>
          </Show>
        </Section>
        {/* keyed: der Wechsel von der Liste der Wege zum gewählten Formular baut den Dialog neu */}
        <Show when={form()} keyed>
          {(f) => formDialog(f, webhooks().placeholders, setForm, done)}
        </Show>
        <Show when={confirmSend()}>
          {(c) => (
            <ConfirmDialog
              title={m.existing_send()}
              text={m.existing_email_question({ count: c().count, target: c().target.name })}
              confirmLabel={m.existing_email_confirm({ count: c().count })}
              confirmVariant="primary"
              onCancel={() => setConfirmSend(null)}
              onConfirm={async () => {
                await sendExisting(c().target)();
                setConfirmSend(null);
                reload();
              }}
            />
          )}
        </Show>
      </LoadingArea>
    </>
  );
};

/** Gewählter Weg aus „Ziel hinzufügen“ → das Formular dazu */
const formFor = (choice: TargetChoice): FormState => {
  if (choice.kind === "template") return choice;
  if (choice.kind === "email") return { kind: "email", target: null };
  return { kind: "target", webhook: null, draft: emptyDraft() };
};

/** Der Dialog zum offenen Formular: Liste der Wege, Vorlage, Webhook oder E-Mail */
const formDialog = (
  form: FormState,
  placeholders: Record<string, string>,
  onForm: (form: FormState | null) => void,
  onDone: () => void,
) => {
  if (form.kind === "add") {
    return (
      <AddTargetDialog
        onChoose={(choice) => onForm(formFor(choice))}
        onClose={() => onForm(null)}
      />
    );
  }
  if (form.kind === "email") {
    return <EmailTargetForm target={form.target} placeholders={placeholders} onDone={onDone} />;
  }
  if (form.kind === "template") return <TemplateDialog template={form.template} onDone={onDone} />;
  return (
    <WebhookForm
      webhook={form.webhook}
      draft={form.draft}
      placeholders={placeholders}
      onDone={onDone}
    />
  );
};

const Target = (props: {
  webhook: Webhook;
  accounts: Account[];
  locked: boolean;
  onSend: () => void;
  onEdit: () => void;
}) => (
  <li class="grid gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
    <div class="flex min-w-0 flex-col gap-0.5">
      <span class="flex flex-wrap items-center gap-2">
        <span class="font-medium">{props.webhook.name}</span>
        <Show when={props.webhook.kind === "email"}>
          <Badge>{m.target_kind_email()}</Badge>
        </Show>
        <Show when={!props.webhook.enabled}>
          <Badge>{m.target_off()}</Badge>
        </Show>
      </span>
      <TargetAddress target={props.webhook} />
      <Show
        when={triState(props.webhook.accounts) !== "none"}
        fallback={<span class="text-meta text-warning">{m.target_accounts_none_selected()}</span>}
      >
        <span class="text-meta text-muted-foreground">
          {m.target_accounts_label({
            accounts: selectionNames(props.webhook.accounts, props.accounts),
          })}
        </span>
      </Show>
      <span class="text-meta text-muted-foreground">
        {m.deliveries_counts({
          delivered: props.webhook.deliveries.sent ?? 0,
          pending: props.webhook.deliveries.pending ?? 0,
          failed: props.webhook.deliveries.failed ?? 0,
        })}
      </span>
    </div>
    <div class="flex flex-wrap items-center gap-1">
      <Button size="sm" variant="outline" disabled={props.locked} onClick={props.onSend}>
        {m.existing_send()}
      </Button>
      <Button
        size="sm"
        variant="icon"
        aria-label={m.edit_for({ name: props.webhook.name })}
        title={m.edit()}
        onClick={props.onEdit}
      >
        <Icon icon={Pencil} />
      </Button>
    </div>
  </li>
);

/** Wohin das Ziel schickt: URL des Webhooks oder Adresse der Mail */
const TargetAddress = (props: { target: Webhook }) => {
  const address = () => (props.target.kind === "email" ? props.target.to : props.target.url);
  return (
    <span
      class="truncate font-mono text-meta text-muted-foreground"
      title={address()}
      translate="no"
    >
      {address()}
    </span>
  );
};

const DeliveryRow = (props: {
  delivery: Delivery;
  target: string;
  locked: boolean;
  onSend: () => void;
}) => (
  <Tr>
    <Td class="ps-4">
      <span class="flex flex-col">
        <span class="font-mono text-meta font-medium whitespace-nowrap" translate="no">
          {props.delivery.externalInvoiceId}
        </span>
        <span class="text-meta text-muted-foreground whitespace-nowrap">
          {props.delivery.accountName ?? props.delivery.recipeId} ·{" "}
          {formatDate(props.delivery.date)}
        </span>
      </span>
    </Td>
    <Td class="whitespace-nowrap">{props.target}</Td>
    <Td>
      <DeliveryBadge status={props.delivery.status} />
    </Td>
    <Td class="text-end">{props.delivery.attempts}</Td>
    <Td class="min-w-56 max-w-96 text-muted-foreground">
      <DeliveryResponse delivery={props.delivery} />
    </Td>
    <Td class="pe-4 text-end">
      <Show when={props.delivery.status !== "sent"}>
        <Button size="sm" variant="outline" disabled={props.locked} onClick={props.onSend}>
          {m.send_now()}
        </Button>
      </Show>
    </Td>
  </Tr>
);

const DeliveryResponse = (props: { delivery: Delivery }) => {
  const d = () => props.delivery;
  const nextAttempt = () => m.next_attempt({ time: formatDateTime(d().nextAttemptAt) });
  return (
    <span class="line-clamp-2 break-words" title={deliveryErrorText(d()) || undefined}>
      {d().status === "sent"
        ? m.accepted_at({ time: formatDateTime(d().deliveredAt) })
        : [deliveryErrorText(d()), d().status === "pending" ? nextAttempt() : null]
            .filter(Boolean)
            .join(" · ")}
    </span>
  );
};
