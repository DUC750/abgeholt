/**
 * Einstellungen › Zugang für KI-Assistenten und Programme, wie in Haben: Schalter, API-Tokens mit Rechten (der Klartext
 * erscheint einmal, mit dem Befehl für Claude Code), Widerrufen mit Rückfrage und die letzten Aufrufe.
 */
import { KeyRound, Plus } from "lucide";
import { createMemo, createSignal, For, refresh, Show } from "solid-js";
import {
  type AccessSettings,
  type AccessToken,
  api,
  formatDateTime,
  type TokenScope,
} from "../api.ts";
import { Badge } from "../components/badge.tsx";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Icon } from "../components/icon.tsx";
import { Input } from "../components/input.tsx";
import { m } from "../paraglide/messages.js";
import {
  ConfirmDialog,
  CopyField,
  createAction,
  Empty,
  ErrorMessage,
  LoadingArea,
  LoadingText,
  Unreadable,
} from "./Shared.tsx";

const SCOPE_TEXT: Record<TokenScope, () => string> = {
  read: m.scope_read,
  fetch: m.scope_fetch,
  develop: m.scope_develop,
};

/** Adresse des MCP-Endpunkts dieser App */
const mcpUrl = () => `${location.origin}/api/mcp`;

export const Access = () => {
  const access = createMemo(() => api.access());
  return (
    <LoadingArea fallback={<LoadingText />}>
      <AccessContent access={access()} onChanged={() => refresh(access)} />
    </LoadingArea>
  );
};

const AccessContent = (props: { access: AccessSettings; onChanged: () => void }) => {
  const toggle = createAction();
  // Sofort umschalten, nicht erst nach dem Neuladen; scheitert das Speichern, zurück
  // Abgeleitet statt im Rumpf gelesen (lädt womöglich noch); nach jedem Neuladen gilt der Stand des Servers
  const [enabled, setEnabled] = createSignal(() => props.access.enabled);
  const [creating, setCreating] = createSignal(false);
  const [revoking, setRevoking] = createSignal<AccessToken | null>(null);
  const activeTokens = () => props.access.tokens.filter((t) => !t.revokedAt);
  return (
    <div class="flex flex-col gap-5">
      <Unreadable when={props.access.unreadable} />
      <ErrorMessage text={toggle.error()} />
      <label class="flex min-h-9 items-center gap-3">
        <input
          type="checkbox"
          class="size-4 accent-primary"
          checked={enabled()}
          disabled={toggle.running()}
          onChange={(e) => {
            const next = e.currentTarget.checked;
            setEnabled(next);
            void toggle
              .run(() => api.setAccess(next))
              .then((ok) => {
                if (!ok) setEnabled(!next);
                props.onChanged();
              });
          }}
        />
        <span class="flex flex-col">
          <span class="font-medium">{m.access_on()}</span>
          <span class="text-meta text-muted-foreground">{m.access_on_hint()}</span>
        </span>
      </label>

      <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="font-medium">{m.tokens_title()}</h3>
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            <Icon icon={Plus} />
            {m.token_create()}
          </Button>
        </div>
        <Show when={activeTokens().length > 0} fallback={<Empty>{m.tokens_empty()}</Empty>}>
          <ul class="divide-y divide-border rounded-lg border border-border">
            <For each={activeTokens()}>
              {(t) => <TokenRow token={t} onRevoke={() => setRevoking(t)} />}
            </For>
          </ul>
        </Show>
      </div>

      <CallLog calls={props.access.calls} />

      <Show when={creating()}>
        <TokenDialog
          onDone={() => {
            setCreating(false);
            props.onChanged();
          }}
        />
      </Show>
      <Show when={revoking()}>
        {(t) => (
          <ConfirmDialog
            title={m.token_revoke()}
            text={m.token_revoke_question({ name: t().name })}
            confirmLabel={m.token_revoke()}
            onCancel={() => setRevoking(null)}
            onConfirm={async () => {
              await api.revokeToken(t().id);
              setRevoking(null);
              props.onChanged();
            }}
          />
        )}
      </Show>
    </div>
  );
};

const TokenRow = (props: { token: AccessToken; onRevoke: () => void }) => (
  <li class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
    <div class="flex min-w-0 flex-1 flex-col">
      <span class="flex flex-wrap items-center gap-2">
        <span class="font-medium">{props.token.name}</span>
        <For each={props.token.scopes}>{(s) => <Badge>{SCOPE_TEXT[s]()}</Badge>}</For>
      </span>
      <span class="text-meta text-muted-foreground">
        <span class="font-mono" translate="no">
          {props.token.prefix}…
        </span>{" "}
        ·{" "}
        {props.token.lastUsedAt
          ? m.token_used({ time: formatDateTime(props.token.lastUsedAt) })
          : m.token_never_used()}
      </span>
    </div>
    <Button size="sm" variant="ghost" class="text-danger" onClick={props.onRevoke}>
      {m.token_revoke()}
    </Button>
  </li>
);

const CallLog = (props: { calls: AccessSettings["calls"] }) => (
  <Show when={props.calls.length > 0}>
    <details class="rounded-lg border border-border px-4 py-3">
      <summary class="cursor-pointer font-medium">
        {m.calls_title({ count: props.calls.length })}
      </summary>
      <ol class="mt-3 flex flex-col gap-1.5">
        <For each={props.calls}>
          {(call) => (
            <li class="flex flex-wrap items-baseline gap-x-3 text-meta">
              <span class="text-muted-foreground tabular-nums">{formatDateTime(call.at)}</span>
              <span class="font-mono" translate="no">
                {call.action}
              </span>
              <span class="text-muted-foreground">{call.tokenName ?? "–"}</span>
              <Show when={!call.ok}>
                <Badge tone="danger">{m.call_error()}</Badge>
              </Show>
            </li>
          )}
        </For>
      </ol>
    </details>
  </Show>
);

const TokenDialog = (props: { onDone: () => void }) => {
  const save = createAction();
  const [created, setCreated] = createSignal<string | null>(null);
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const scopes = form.getAll("scope").map(String) as TokenScope[];
    await save.run(async () => {
      const t = await api.createToken(String(form.get("name")).trim(), scopes);
      setCreated(t.token);
    });
  };
  return (
    <Dialog
      open
      title={m.token_create()}
      onClose={props.onDone}
      actions={
        <Show
          when={created()}
          fallback={
            <>
              <Button variant="outline" onClick={props.onDone}>
                {m.cancel()}
              </Button>
              <Button type="submit" form="token-form" disabled={save.running()}>
                <Icon icon={KeyRound} />
                {m.token_create_confirm()}
              </Button>
            </>
          }
        >
          <Button onClick={props.onDone}>{m.done()}</Button>
        </Show>
      }
    >
      <Show when={created()} fallback={<TokenForm error={save.error()} onSubmit={submit} />}>
        {(token) => <NewToken token={token()} />}
      </Show>
    </Dialog>
  );
};

const TokenForm = (props: { error: string | null; onSubmit: (e: SubmitEvent) => void }) => (
  <form id="token-form" class="flex flex-col gap-4" onSubmit={props.onSubmit}>
    <ErrorMessage text={props.error} />
    <Input
      label={m.token_name()}
      name="name"
      required
      placeholder={m.token_name_placeholder()}
      spellcheck="false"
      autocapitalize="off"
    />
    <fieldset class="flex flex-col gap-2">
      <legend class="mb-1 font-medium">{m.token_scopes()}</legend>
      <label class="flex items-start gap-2">
        <input
          type="checkbox"
          name="scope"
          value="read"
          checked
          class="mt-0.5 size-4 accent-primary"
        />
        <span class="flex flex-col">
          {m.scope_read()}
          <span class="text-meta text-muted-foreground">{m.scope_read_hint()}</span>
        </span>
      </label>
      <label class="flex items-start gap-2">
        <input
          type="checkbox"
          name="scope"
          value="fetch"
          checked
          class="mt-0.5 size-4 accent-primary"
        />
        <span class="flex flex-col">
          {m.scope_fetch()}
          <span class="text-meta text-muted-foreground">{m.scope_fetch_hint()}</span>
        </span>
      </label>
      <label class="flex items-start gap-2">
        <input type="checkbox" name="scope" value="develop" class="mt-0.5 size-4 accent-primary" />
        <span class="flex flex-col">
          {m.scope_develop()}
          <span class="text-meta text-muted-foreground">{m.scope_develop_hint()}</span>
        </span>
      </label>
    </fieldset>
  </form>
);

/** Das Token einmal im Klartext, dazu der Befehl für Claude Code */
const NewToken = (props: { token: string }) => {
  const command = () =>
    `claude mcp add --transport http abgeholt ${mcpUrl()} --header "Authorization: Bearer ${props.token}"`;
  const [copied, setCopied] = createSignal<string | null>(null);
  const copy = (text: string, what: string) =>
    void navigator.clipboard.writeText(text).then(() => setCopied(what));
  return (
    <div class="flex flex-col gap-4">
      <p role="status" class="text-success">
        {m.token_once()}
      </p>
      <CopyField
        label={m.token_value()}
        text={props.token}
        onCopy={() => copy(props.token, "token")}
        copied={copied() === "token"}
      />
      <CopyField
        label={m.token_claude_code()}
        text={command()}
        onCopy={() => copy(command(), "command")}
        copied={copied() === "command"}
      />
      <p class="text-meta text-muted-foreground">{m.token_other_clients({ address: mcpUrl() })}</p>
    </div>
  );
};
