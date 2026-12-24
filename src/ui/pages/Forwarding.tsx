import { Pencil, Plus, RefreshCw } from "lucide";
import { createMemo, createSignal, For, refresh, Show } from "solid-js";
import {
  type Account,
  api,
  type Delivery,
  type EmailTarget,
  type Recipe,
  type Webhook,
  type WebhookTarget,
} from "../api.ts";
import { Badge } from "../components/badge.tsx";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { documentKindLabel } from "../document-kinds.ts";
import { deliveryErrorText } from "../errors.ts";
import { refreshOverview } from "../overview.ts";
import { m } from "../paraglide/messages.js";
import { createRecipes } from "../recipes.ts";
import { triState } from "../target-selection.ts";
import type { TargetTemplate } from "../target-template.ts";
import { createTargetAccounts } from "./AccountTargets.tsx";
import { Deliveries } from "./Deliveries.tsx";
import { EmailTargetForm } from "./EmailDialogs.tsx";
import {
  ConfirmDialog,
  createAction,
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

type FormState =
  | { kind: "add" }
  | { kind: "template"; template: TargetTemplate }
  | { kind: "target"; webhook: WebhookTarget | null; draft: Draft }
  | { kind: "email"; target: EmailTarget | null };

/** Überschrift der Zustellungen; sie bekommt den Fokus, wenn „Jetzt senden“ seine Zeile entfernt */
const DELIVERIES_ID = "deliveries";

const editForm = (target: Webhook): FormState =>
  target.kind === "email"
    ? { kind: "email", target }
    : { kind: "target", webhook: target, draft: draftFrom(target) };

/** „Vorhandene senden“ und „Jetzt senden“ mit Rückmeldung und Rückfrage */
function createSending(targetName: (id: string) => string, reload: () => void) {
  const action = createAction();
  const [notice, setNotice] = createSignal<string | null>(null);
  /** Rückfrage vor „Vorhandene senden“ an ein E-Mail-Ziel: jede Rechnung wird eine Mail */
  const [confirm, setConfirm] = createSignal<{ target: Webhook; count: number } | null>(null);
  const run = (fn: () => Promise<unknown>) => {
    setNotice(null);
    void action.run(fn).then(reload);
  };
  const sendExisting = async (target: Webhook) => {
    const { queued } = await api.sendExisting(target.id);
    setNotice(m.existing_queued({ count: queued, target: target.name }));
  };
  return {
    running: action.running,
    error: action.error,
    notice,
    askExisting: (target: Webhook) =>
      run(async () => {
        if (target.kind !== "email") return sendExisting(target);
        const { count } = await api.countExisting(target.id);
        if (count === 0) return sendExisting(target);
        setConfirm({ target, count });
      }),
    retry: (d: Delivery) =>
      run(async () => {
        const after = await api.retryDelivery(d.id);
        const names = { number: d.externalInvoiceId, target: targetName(d.webhookId) };
        // Wie ein Fehler der Aktion zeigen: Der Versuch lief, aber die Rechnung ist nicht angekommen
        if (after.status !== "sent")
          throw new Error(m.delivery_not_sent({ ...names, error: deliveryErrorText(after) }));
        setNotice(m.delivery_sent_now(names));
        document.getElementById(DELIVERIES_ID)?.focus();
      }),
    Confirm: () => (
      <Show when={confirm()}>
        {(c) => (
          <ConfirmDialog
            title={m.existing_send()}
            text={m.existing_email_question({ count: c().count, target: c().target.name })}
            confirmLabel={m.existing_email_confirm({ count: c().count })}
            confirmVariant="primary"
            onCancel={() => setConfirm(null)}
            onConfirm={async () => {
              await sendExisting(c().target);
              setConfirm(null);
              reload();
            }}
          />
        )}
      </Show>
    ),
  };
}

export const Forwarding = () => {
  const webhooks = createMemo(() => api.webhooks());
  const deliveries = createMemo(() => api.deliveries());
  const accounts = createMemo(() => api.accounts());
  const recipes = createRecipes();
  const [form, setForm] = createSignal<FormState | null>(null);
  const reload = () => {
    void refreshOverview();
    return Promise.all([refresh(webhooks), refresh(deliveries)]);
  };
  /** Aus den Zählern der Ziele: Die Liste endet an der Grenze der Abfrage */
  const sentTotal = () => webhooks().data.reduce((sum, w) => sum + (w.deliveries.sent ?? 0), 0);
  const targetName = (id: string) => webhooks().data.find((w) => w.id === id)?.name ?? "–";
  const sending = createSending(targetName, reload);
  const targetAccounts = createTargetAccounts({
    accounts,
    targets: () => webhooks().data,
    onSaved: reload,
  });
  const changeAccounts = (targetId: string) => {
    setForm(null);
    targetAccounts.open(targetId);
  };
  const done = () => {
    setForm(null);
    reload();
  };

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
      <ErrorMessage text={sending.error() ?? targetAccounts.error()} />
      <StatusMessage text={sending.notice()} reserve />
      <LoadingArea fallback={<LoadingText />}>
        <Section title={m.targets_title()}>
          <Show when={webhooks().data.length > 0} fallback={<Empty>{m.webhooks_empty()}</Empty>}>
            <Panel class="@container">
              <ul class="divide-y divide-border" aria-label={m.targets_title()}>
                <For each={webhooks().data} keyed={(w) => w.id}>
                  {(webhook) => (
                    <Target
                      webhook={webhook()}
                      accounts={accounts()}
                      recipes={recipes()}
                      locked={sending.running()}
                      onSend={() => sending.askExisting(webhook())}
                      onEdit={() => setForm(editForm(webhook()))}
                      onChangeAccounts={() => changeAccounts(webhook().id)}
                    />
                  )}
                </For>
              </ul>
            </Panel>
          </Show>
        </Section>
        <Section
          title={m.deliveries_title()}
          id={DELIVERIES_ID}
          action={
            // Ohne Rahmen und um den Innenabstand der Liste eingerückt: So endet der Text über dem von „Jetzt senden“
            <Button size="sm" variant="ghost" class="me-4" onClick={reload}>
              <Icon icon={RefreshCw} />
              {m.refresh()}
            </Button>
          }
        >
          <Show
            when={Object.values(deliveries()).some((list) => list.length > 0)}
            fallback={<Empty>{m.deliveries_empty()}</Empty>}
          >
            <Deliveries
              open={[...deliveries().failed, ...deliveries().pending]}
              sent={deliveries().sent}
              sentTotal={sentTotal()}
              targetName={targetName}
              locked={sending.running()}
              onSend={sending.retry}
            />
          </Show>
        </Section>
        {/* keyed: der Wechsel von der Liste der Wege zum gewählten Formular baut den Dialog neu */}
        <Show when={form()} keyed>
          {(f) => formDialog(f, webhooks().placeholders, { setForm, changeAccounts, done })}
        </Show>
        <targetAccounts.Dialogs />
        <sending.Confirm />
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
  on: {
    setForm: (form: FormState | null) => void;
    changeAccounts: (targetId: string) => void;
    done: () => void;
  },
) => {
  if (form.kind === "add") {
    return (
      <AddTargetDialog
        onChoose={(choice) => on.setForm(formFor(choice))}
        onClose={() => on.setForm(null)}
      />
    );
  }
  if (form.kind === "email") {
    return (
      <EmailTargetForm
        target={form.target}
        placeholders={placeholders}
        onChangeAccounts={() => form.target && on.changeAccounts(form.target.id)}
        onDone={on.done}
      />
    );
  }
  if (form.kind === "template") return <TemplateDialog template={form.template} onDone={on.done} />;
  return (
    <WebhookForm
      webhook={form.webhook}
      draft={form.draft}
      placeholders={placeholders}
      onChangeAccounts={() => form.webhook && on.changeAccounts(form.webhook.id)}
      onDone={on.done}
    />
  );
};

/** Stand der Zustellungen eines Ziels: was offen ist als Badge, sonst ruhig „alles zugestellt“ */
const TargetState = (props: { counts: Webhook["deliveries"] }) => {
  const failed = () => props.counts.failed ?? 0;
  const pending = () => props.counts.pending ?? 0;
  const sent = () => props.counts.sent ?? 0;
  return (
    <>
      <Show when={failed() > 0}>
        <Badge tone="danger">{m.count_failed({ count: failed() })}</Badge>
      </Show>
      <Show when={pending() > 0}>
        <Badge tone="warning">{m.count_pending({ count: pending() })}</Badge>
      </Show>
      <Show when={sent() > 0}>
        <Badge tone="success">{m.count_delivered({ count: sent() })}</Badge>
      </Show>
    </>
  );
};

const Target = (props: {
  webhook: Webhook;
  accounts: Account[];
  recipes: Recipe[];
  locked: boolean;
  onSend: () => void;
  onEdit: () => void;
  onChangeAccounts: () => void;
}) => (
  <li class="grid gap-x-4 gap-y-2 px-4 py-3 @md:grid-cols-[minmax(0,1fr)_auto] @md:items-center">
    <div class="flex min-w-0 flex-col gap-1">
      <span class="flex flex-wrap items-center gap-2">
        <span class="font-medium">{props.webhook.name}</span>
        <Show when={props.webhook.kind === "email"}>
          <Badge>{m.target_kind_email()}</Badge>
        </Show>
        <Show when={!props.webhook.enabled}>
          <Badge>{m.target_off()}</Badge>
        </Show>
        <TargetState counts={props.webhook.deliveries} />
      </span>
      <span class="flex flex-wrap items-center gap-x-2">
        <Show
          when={triState(props.webhook.accounts) !== "none"}
          fallback={<span class="text-warning">{m.target_accounts_none_selected()}</span>}
        >
          <span class="min-w-0 break-words">
            {m.target_accounts_label({
              accounts: selectionNames(props.webhook.accounts, props.accounts),
            })}
          </span>
        </Show>
        <button
          type="button"
          class="text-muted-foreground underline underline-offset-4 hover:text-foreground max-md:-my-2.5 max-md:min-h-11 max-md:min-w-11"
          aria-label={m.target_accounts_change_for({ target: props.webhook.name })}
          onClick={props.onChangeAccounts}
        >
          {m.target_accounts_change()}
        </button>
      </span>
      <span class="text-meta text-muted-foreground">
        <Show
          when={props.webhook.documentKinds.length > 0}
          fallback={<span class="text-warning">{m.target_kinds_none_selected()}</span>}
        >
          {m.target_kinds_label({
            kinds: props.webhook.documentKinds
              .map((kind) => documentKindLabel(kind, props.recipes))
              .join(", "),
          })}
        </Show>
      </span>
      <TargetAddress target={props.webhook} />
      <Show when={props.webhook.kind === "webhook" && props.webhook.headersUnreadable}>
        <span class="text-meta text-danger">{m.headers_unreadable()}</span>
      </Show>
    </div>
    <div class="flex flex-wrap items-center gap-1 @max-md:-ms-4">
      <Button
        size="sm"
        variant="ghost"
        aria-label={m.existing_send_for({ target: props.webhook.name })}
        locked={props.locked}
        onClick={props.onSend}
      >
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
