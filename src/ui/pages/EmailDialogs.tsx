/**
 * Ziel „E-Mail“ der Weitergabe: eine Mail je Rechnung an eine Adresse, die Datei als Anhang. Das Ziel hält nur
 * Empfänger, Betreff, Text und einen abweichenden Absender; der Zugang zum Senden steht in den Einstellungen.
 */
import { createMemo, createSignal, onSettled, refresh, Show } from "solid-js";
import { api, type EmailTarget } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Input } from "../components/input.tsx";
import { Textarea } from "../components/textarea.tsx";
import { DiscardConfirmDialog } from "../discard-confirm.tsx";
import { type Discard, discardOf } from "../discard-text.ts";
import { DEFAULT_TARGET_KINDS, DocumentKindsField } from "../document-kinds-field.tsx";
import { m } from "../paraglide/messages.js";
import { ConfirmDialog, createAction, ErrorMessage, LoadingArea } from "./Shared.tsx";
import { AccountsSummary, createAccountsField } from "./TargetAccounts.tsx";
import { EnabledField, PlaceholderList } from "./WebhookDialogs.tsx";

/**
 * Hinweis, solange kein Zugang zum Senden eingerichtet ist. Der Link öffnet die Einstellungen daneben, damit die
 * Eingaben im offenen Dialog bleiben (#131); zurück im Fenster wird neu nachgesehen.
 */
const SmtpMissing = () => {
  const smtp = createMemo(() => api.smtpSettings());
  onSettled(() => {
    const check = () => void refresh(smtp);
    addEventListener("focus", check);
    return () => removeEventListener("focus", check);
  });
  return (
    <LoadingArea>
      <Show when={!smtp()}>
        <p class="rounded-md bg-warning-surface px-3 py-2">
          {m.email_smtp_missing()}{" "}
          <a
            href="#settings/forwarding"
            target="_blank"
            rel="noopener"
            class="underline underline-offset-4"
          >
            {m.email_smtp_setup()}
          </a>
        </p>
      </Show>
    </LoadingArea>
  );
};

/** Die Felder des Ziels; ohne Ziel mit Vorschlägen für Betreff und Text */
const EmailFields = (props: { target: EmailTarget | null }) => (
  <>
    <Input label={m.field_name()} name="name" required value={props.target?.name ?? ""} />
    <Input
      label={m.email_to()}
      name="to"
      type="email"
      required
      spellcheck="false"
      autocapitalize="off"
      value={props.target?.to ?? ""}
    />
    <Input
      label={m.email_subject()}
      name="subject"
      required
      value={
        props.target?.subject ??
        m.email_subject_default({ invoice: "{{invoice_id}}", portal: "{{recipe_name}}" })
      }
    />
    <Textarea
      label={m.email_text()}
      name="text"
      rows={4}
      spellcheck="true"
      value={
        props.target?.text ??
        m.email_text_default({
          invoice: "{{invoice_id}}",
          portal: "{{recipe_name}}",
          account: "{{account}}",
          date: "{{date}}",
        })
      }
    />
    <Input
      label={m.email_from()}
      name="from"
      type="email"
      spellcheck="false"
      autocapitalize="off"
      value={props.target?.from ?? ""}
      hint={m.email_from_hint()}
    />
    <EnabledField checked={props.target?.enabled ?? true} />
  </>
);

export const EmailTargetForm = (props: {
  target: EmailTarget | null;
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
  const t = () => props.target;
  const [documentKinds, setDocumentKinds] = createSignal<string[]>(
    props.target?.documentKinds ?? DEFAULT_TARGET_KINDS,
  );
  const accounts = createAccountsField();

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const fields = {
      name: String(form.get("name")).trim(),
      to: String(form.get("to")).trim(),
      subject: String(form.get("subject")).trim(),
      text: String(form.get("text") ?? ""),
      from: String(form.get("from") ?? "").trim(),
      documentKinds: documentKinds(),
      enabled: form.get("enabled") === "on",
    };
    const target = t();
    const selection = accounts.selection();
    const ok = await save.run(async () => {
      if (target) {
        try {
          return await api.updateWebhook(target.id, fields);
        } catch (error) {
          const problem = discardOf(error);
          if (problem) {
            setDiscard({ body: fields, discard: problem });
            return;
          }
          throw error;
        }
      }
      if (selection === null) throw new Error(m.target_accounts_required());
      return api.createWebhook({ kind: "email", ...fields, accounts: selection });
    });
    if (ok && !discard()) props.onDone();
  };

  return (
    <Dialog
      open
      title={t() ? m.target_edit() : m.email_target_add()}
      onClose={props.onDone}
      actions={
        <>
          <Show when={t()}>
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
            form="email-form"
            locked={save.running()}
            disabled={!t() && accounts.selection() === null}
          >
            {m.save()}
          </Button>
        </>
      }
    >
      <form id="email-form" class="flex flex-col gap-4" onSubmit={submit}>
        <Show when={!t()}>
          <p class="text-muted-foreground">{m.email_target_intro()}</p>
        </Show>
        <SmtpMissing />
        <ErrorMessage text={save.error()} />
        <EmailFields target={t()} />
        <DocumentKindsField
          selected={documentKinds()}
          onChange={(next) => setDocumentKinds(next)}
        />
        <Show when={t()} fallback={<accounts.Field />}>
          {(target) => (
            <AccountsSummary selection={target().accounts} onChange={props.onChangeAccounts} />
          )}
        </Show>
        <PlaceholderList placeholders={props.placeholders} />
      </form>
      <Show when={confirmDelete() && t()}>
        {(target) => (
          <ConfirmDialog
            title={m.target_delete_title()}
            text={m.target_delete_question({ name: target().name })}
            confirmLabel={m.delete()}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={async () => {
              await api.deleteWebhook(target().id);
              props.onDone();
            }}
          />
        )}
      </Show>
      <DiscardConfirmDialog
        pending={discard()}
        targetName={t()?.name ?? ""}
        onCancel={() => setDiscard(null)}
        onConfirm={async () => {
          const pending = discard();
          const target = t();
          if (!pending || !target) return;
          await api.updateWebhook(target.id, { ...pending.body, discardOpen: true });
          setDiscard(null);
          props.onDone();
        }}
      />
    </Dialog>
  );
};
