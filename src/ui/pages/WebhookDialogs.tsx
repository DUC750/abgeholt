/** Dialog der Weitergabe für ein Ziel mit allen Feldern eines Datei-Webhooks („Anderes Ziel (Webhook)“, Bearbeiten). */
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { api, type WebhookTarget } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Input } from "../components/input.tsx";
import { Textarea } from "../components/textarea.tsx";
import { DiscardConfirmDialog } from "../discard-confirm.tsx";
import { type Discard, discardOf } from "../discard-text.ts";
import { DEFAULT_TARGET_KINDS, DocumentKindsField } from "../document-kinds-field.tsx";
import { m } from "../paraglide/messages.js";
import { ConfirmDialog, createAction, ErrorMessage } from "./Shared.tsx";
import { AccountsSummary, createAccountsField } from "./TargetAccounts.tsx";

/** Beschreibung je Platzhalter in der Sprache der Oberfläche; unbekannte zeigen den Text vom Server */
const PLACEHOLDER_TEXT: Record<string, () => string> = {
  recipe: m.placeholder_recipe,
  recipe_name: m.placeholder_recipe_name,
  account: m.placeholder_account,
  invoice_id: m.placeholder_invoice_id,
  date: m.placeholder_date,
  title: m.placeholder_title,
  filename: m.placeholder_filename,
};

/** „Name: Wert“ bzw. „name=wert“ je Zeile in ein Objekt */
const parseLines = (text: string, separator: ":" | "=") =>
  Object.fromEntries(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const i = line.indexOf(separator);
        return i < 0 ? [line, ""] : [line.slice(0, i).trim(), line.slice(i + 1).trim()];
      }),
  ) as Record<string, string>;

export type Draft = {
  name: string;
  url: string;
  headers: string;
  fileField: string;
  params: string;
};

export const emptyDraft = (): Draft => ({
  name: "",
  url: "",
  headers: "",
  fileField: "file",
  params: "",
});

/** Ein vorhandenes Ziel als Entwurf; Header-Werte gibt die API nicht heraus, leer heißt unverändert */
export const draftFrom = (webhook: WebhookTarget): Draft => ({
  name: webhook.name,
  url: webhook.url,
  headers: webhook.headerNames.map((n) => `${n}: `).join("\n"),
  fileField: webhook.fileField,
  params: Object.entries(webhook.params)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n"),
});

/** Kästchen „Eingeschaltet“ eines Ziels mit dem Hinweis, was es bewirkt (per aria-describedby verbunden) */
export const EnabledField = (props: { checked: boolean }) => {
  const id = createUniqueId();
  return (
    <div class="flex flex-col gap-1">
      <label class="flex min-h-9 items-center gap-2 max-md:min-h-11">
        <input
          type="checkbox"
          name="enabled"
          class="size-4 accent-primary"
          checked={props.checked}
          aria-describedby={`${id}-hint`}
        />
        {m.enabled()}
      </label>
      <p id={`${id}-hint`} class="text-meta text-muted-foreground">
        {m.enabled_hint()}
      </p>
    </div>
  );
};

export const PlaceholderList = (props: { placeholders: Record<string, string> }) => (
  <details class="rounded-lg border border-border px-4 py-3">
    <summary class="cursor-pointer font-medium">{m.placeholders()}</summary>
    <dl class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-muted-foreground">
      <For each={Object.entries(props.placeholders)}>
        {(entry) => (
          <>
            <dt class="font-mono text-meta text-foreground" translate="no">{`{{${entry[0]}}}`}</dt>
            <dd>{PLACEHOLDER_TEXT[entry[0]]?.() ?? entry[1]}</dd>
          </>
        )}
      </For>
    </dl>
  </details>
);

const WebhookFields = (props: {
  webhook: WebhookTarget | null;
  draft: Draft;
  placeholders: Record<string, string>;
  accounts: ReturnType<typeof createAccountsField>;
  documentKinds: string[];
  onDocumentKinds: (next: string[]) => void;
  onChangeAccounts: () => void;
}) => {
  const accounts = props.accounts;
  return (
    <>
      <Show when={!props.webhook}>
        <p class="text-muted-foreground">{m.target_intro()}</p>
      </Show>
      <Input label={m.field_name()} name="name" required value={props.draft.name} />
      <Input
        label={m.field_url()}
        name="url"
        type="url"
        required
        spellcheck="false"
        autocapitalize="off"
        value={props.draft.url}
      />
      <Textarea
        label={m.field_headers()}
        name="headers"
        rows={2}
        value={props.draft.headers}
        hint={
          props.webhook?.headersUnreadable
            ? m.headers_unreadable()
            : props.webhook
              ? m.headers_hint_edit()
              : m.headers_hint_new()
        }
      />
      <Input
        label={m.field_file_field()}
        name="fileField"
        required
        spellcheck="false"
        autocapitalize="off"
        value={props.draft.fileField}
      />
      <Textarea
        label={m.field_parameters()}
        name="params"
        rows={4}
        value={props.draft.params}
        hint={m.parameters_hint()}
      />
      <EnabledField checked={props.webhook?.enabled ?? true} />
      <DocumentKindsField selected={props.documentKinds} onChange={props.onDocumentKinds} />
      <Show when={props.webhook} fallback={<accounts.Field />}>
        {(w) => <AccountsSummary selection={w().accounts} onChange={props.onChangeAccounts} />}
      </Show>
      <PlaceholderList placeholders={props.placeholders} />
    </>
  );
};

const webhookBody = (form: FormData, documentKinds: string[]) => ({
  name: String(form.get("name")).trim(),
  url: String(form.get("url")).trim(),
  fileField: String(form.get("fileField")).trim(),
  headers: parseLines(String(form.get("headers") ?? ""), ":"),
  params: parseLines(String(form.get("params") ?? ""), "="),
  documentKinds,
  enabled: form.get("enabled") === "on",
});

export const WebhookForm = (props: {
  webhook: WebhookTarget | null;
  draft: Draft;
  placeholders: Record<string, string>;
  onChangeAccounts: () => void;
  onDone: () => void;
}) => {
  const save = createAction();
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [discard, setDiscard] = createSignal<{
    body: Record<string, unknown>;
    discard: Discard;
  } | null>(null);
  const [documentKinds, setDocumentKinds] = createSignal<string[]>(
    props.webhook?.documentKinds ?? DEFAULT_TARGET_KINDS,
  );
  const accounts = createAccountsField();

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const selection = accounts.selection();
    const body = webhookBody(form, documentKinds());
    const ok = await save.run(async () => {
      if (props.webhook) {
        try {
          return await api.updateWebhook(props.webhook.id, body);
        } catch (error) {
          const problem = discardOf(error);
          if (problem) {
            setDiscard({ body, discard: problem });
            return;
          }
          throw error;
        }
      }
      if (selection === null) throw new Error(m.target_accounts_required());
      return api.createWebhook({ ...body, accounts: selection });
    });
    if (ok && !discard()) props.onDone();
  };

  return (
    <Dialog
      open
      title={props.webhook ? m.target_edit() : m.other_target()}
      onClose={props.onDone}
      actions={
        <>
          <Show when={props.webhook}>
            <Button
              variant="ghost"
              class="me-auto text-danger"
              onClick={() => setConfirmDelete(true)}
            >
              {m.delete()}
            </Button>
          </Show>
          <Button variant="outline" onClick={props.onDone}>
            {m.cancel()}
          </Button>
          <Button
            type="submit"
            form="webhook-form"
            locked={save.running()}
            disabled={!props.webhook && accounts.selection() === null}
          >
            {m.save()}
          </Button>
        </>
      }
    >
      <form id="webhook-form" class="flex flex-col gap-4" onSubmit={submit}>
        <ErrorMessage text={save.error()} />
        <WebhookFields
          webhook={props.webhook}
          draft={props.draft}
          placeholders={props.placeholders}
          accounts={accounts}
          documentKinds={documentKinds()}
          onDocumentKinds={(next) => setDocumentKinds(next)}
          onChangeAccounts={props.onChangeAccounts}
        />
      </form>
      <Show when={confirmDelete() && props.webhook}>
        {(webhook) => (
          <ConfirmDialog
            title={m.target_delete_title()}
            text={m.target_delete_question({ name: webhook().name })}
            confirmLabel={m.delete()}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={async () => {
              await api.deleteWebhook(webhook().id);
              props.onDone();
            }}
          />
        )}
      </Show>
      <DiscardConfirmDialog
        pending={discard()}
        targetName={props.webhook?.name ?? ""}
        onCancel={() => setDiscard(null)}
        onConfirm={async () => {
          const pending = discard();
          if (!pending || !props.webhook) return;
          await api.updateWebhook(props.webhook.id, {
            ...pending.body,
            discardOpen: true,
          });
          setDiscard(null);
          props.onDone();
        }}
      />
    </Dialog>
  );
};
