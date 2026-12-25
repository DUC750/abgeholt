/** Ergebnis, Protokoll, Anmeldung und Code-Abfrage eines Kontos. */
import { createMemo, For, Show } from "solid-js";
import { type Account, api, formatDate, formatDateTime, type Run } from "../api.ts";
import { Badge } from "../components/badge.tsx";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Input } from "../components/input.tsx";
import { storedErrorText } from "../errors.ts";
import { m } from "../paraglide/messages.js";
import {
  createAction,
  Empty,
  ErrorMessage,
  LoadingArea,
  LoadingText,
  RunBadge,
} from "./Shared.tsx";

/** Ergebnis eines Abrufs in einem Satz; ein Fehler nennt den Schritt */
export const RunSummary = (props: { run: Run }) => (
  <Show
    when={props.run.status === "failed" && props.run.errors[0]}
    fallback={
      <span class="text-muted-foreground">
        {props.run.status === "login_required"
          ? m.result_sign_in()
          : props.run.status === "running"
            ? m.result_running()
            : props.run.status === "waiting"
              ? m.result_waiting()
              : m.result_counts({ downloaded: props.run.downloaded, skipped: props.run.skipped })}
      </span>
    }
  >
    {(e) => (
      <span class="text-danger">
        {m.error_step({ step: e().step, message: storedErrorText(e()) })}
      </span>
    )}
  </Show>
);

const RunEntry = (props: { run: Run }) => (
  <li class="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <RunBadge status={props.run.status} />
      <span class="font-medium tabular-nums">{formatDateTime(props.run.startedAt)}</span>
      <span class="text-meta text-muted-foreground">
        <span translate="no">v{props.run.recipeVersion}</span> ·{" "}
        {m.fetch_from({ date: formatDate(props.run.since) })}
      </span>
    </div>
    <RunSummary run={props.run} />
    <For each={props.run.errors.slice(props.run.status === "failed" ? 1 : 0)}>
      {(e) => (
        <p class="text-danger">
          <Show when={e.invoiceId}>
            <span class="font-mono" translate="no">
              {e.invoiceId}
            </span>
            {": "}
          </Show>
          {m.error_step({ step: e.step, message: storedErrorText(e) })}
        </p>
      )}
    </For>
    <Show when={props.run.log.length > 0}>
      <details>
        <summary class="cursor-pointer text-meta text-muted-foreground hover:text-foreground">
          {m.log_lines({ count: props.run.log.length })}
        </summary>
        <pre class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 font-mono text-meta">
          {props.run.log.join("\n")}
        </pre>
      </details>
    </Show>
  </li>
);

export const RunLog = (props: { account: Account; onClose: () => void }) => {
  const runs = createMemo(() => api.runs(props.account.id));
  return (
    <Dialog
      open
      width="wide"
      title={m.log_title({ name: props.account.name })}
      onClose={props.onClose}
      actions={
        <Button variant="outline" onClick={props.onClose}>
          {m.close()}
        </Button>
      }
    >
      <LoadingArea fallback={<LoadingText />}>
        <Show when={runs().length > 0} fallback={<Empty>{m.fetches_empty()}</Empty>}>
          <ol class="flex flex-col divide-y divide-border">
            <For each={runs()}>{(run) => <RunEntry run={run} />}</For>
          </ol>
        </Show>
      </LoadingArea>
    </Dialog>
  );
};

/** Stand der Anmeldung: API-Token, zuletzt angemeldet, nicht angemeldet oder Fenster offen */
export const LoginState = (props: { account: Account; browser: boolean }) => (
  <span class="flex min-w-0 flex-col">
    <Show
      when={props.browser}
      fallback={<span class="text-muted-foreground">{m.sign_in_api()}</span>}
    >
      <Show
        when={props.account.login?.status !== "open"}
        fallback={<Badge tone="warning">{m.window_open()}</Badge>}
      >
        <span class="flex min-w-0 flex-col">
          <Show
            when={props.account.sessionSavedAt}
            fallback={<span class="text-muted-foreground">{m.not_signed_in()}</span>}
          >
            {(since) => <span>{m.session_from({ time: formatDateTime(since()) })}</span>}
          </Show>
          <Show when={props.account.login?.message ? props.account.login : null}>
            {(login) => <span class="text-meta text-danger">{storedErrorText(login())}</span>}
          </Show>
        </span>
      </Show>
    </Show>
    <Show when={props.account.secretsUnreadable}>
      <span class="text-meta text-danger">{m.account_secrets_unreadable()}</span>
    </Show>
    <Show when={props.account.sessionUnreadable}>
      <span class="text-meta text-danger">{m.account_session_unreadable()}</span>
    </Show>
  </span>
);

/**
 * Fragt einen Code ab, den der Abruf braucht. Der Dialog gehört zu genau einer Frage (Prompt-ID): Das Nachfragen
 * im Hintergrund baut ihn nicht neu, eine Eingabe bleibt stehen. „Später“ schließt ihn; „Code eingeben“ in der
 * Zeile des Kontos öffnet ihn wieder.
 */
export const CodeDialog = (props: {
  name: string;
  runId: string;
  promptId: string;
  label: string | null;
  onLater: () => void;
  onDone: () => void;
}) => {
  const send = createAction();
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget as HTMLFormElement).get("code") ?? "");
    if (await send.run(() => api.answer(props.runId, props.promptId, code.trim()))) props.onDone();
  };
  return (
    <Dialog
      open
      title={m.input_needed({ name: props.name })}
      onClose={props.onLater}
      actions={
        <>
          <Button variant="outline" onClick={props.onLater}>
            {m.later()}
          </Button>
          <Button type="submit" form="code-form" disabled={send.running()}>
            {m.send()}
          </Button>
        </>
      }
    >
      <form id="code-form" class="flex flex-col gap-3" onSubmit={submit}>
        <ErrorMessage text={send.error()} />
        <Input
          label={props.label ?? m.field_code()}
          name="code"
          required
          autocomplete="one-time-code"
          inputmode="numeric"
          spellcheck="false"
          autocapitalize="off"
        />
        <p class="text-muted-foreground">{m.input_waiting()}</p>
      </form>
    </Dialog>
  );
};
