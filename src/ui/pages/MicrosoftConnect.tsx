/**
 * „Mit Microsoft verbinden“ im Postfach für Einmalcodes (#85) und beim eigenen Versandkonto (#170): Adresse, beim
 * Postfach der Ordner, auf Wunsch eine eigene App bei Microsoft (Client-ID, Mandant), und der Gerätecode: Abgeholt zeigt
 * Code und Link, du bestätigst bei Microsoft, dann ist das Konto verbunden. Ein Passwortfeld gibt es bei Microsoft
 * nicht. Die Felder gehören zum Formular darum, damit beim Postfach „Speichern“ Adresse und Ordner mitnimmt.
 */

import type { JSX } from "@solidjs/web";
import { Copy } from "lucide";
import { createEffect, createSignal, onSettled, Show } from "solid-js";
import { api, type MailSettings, type MicrosoftStatus } from "../api.ts";
import { Badge } from "../components/badge.tsx";
import { Button, buttonClasses } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { Input } from "../components/input.tsx";
import { errorText } from "../errors.ts";
import { m } from "../paraglide/messages.js";
import { type AskStatus, type Pending, resumeStatus, watchStatus } from "./microsoft-status.ts";
import { createAction, ErrorMessage } from "./Shared.tsx";

/** Was Postfach und Versandkonto beim Verbinden unterscheidet */
const TARGETS = {
  mailbox: {
    start: api.startMicrosoft,
    cancel: api.cancelMicrosoft,
    intro: m.microsoft_intro,
    codeWhere: m.microsoft_code_where,
    folder: true,
  },
  sender: {
    start: api.startSenderMicrosoft,
    cancel: api.cancelSenderMicrosoft,
    intro: m.smtp_microsoft_intro,
    codeWhere: m.smtp_microsoft_code_where,
    folder: false,
  },
};

/** Das gespeicherte Konto, soweit das Verbinden es braucht (Postfach oder eigenes Versandkonto) */
type ConnectedAccount = {
  user: string;
  folder?: string;
  microsoft?: NonNullable<MailSettings["microsoft"]>;
};

// i18n-ignore: Wert des Mandanten bei Microsoft, kein Text
const DEFAULT_TENANT = "common";

/** Verständlicher Satz zu einem beendeten Verbinden, das nicht geklappt hat */
function failureText(status: MicrosoftStatus): string | null {
  if (status.status === "declined") return m.microsoft_declined();
  if (status.status === "expired") return m.microsoft_expired();
  if (status.status !== "failed") return null;
  // Wie die Fehler der Aktionen: Code übersetzen, Microsofts Antwort dahinter, sonst die Meldung des Servers
  const { message, messageCode, detail } = status;
  return errorText(
    Object.assign(new Error(message ?? ""), {
      ...(messageCode ? { messageCode } : {}),
      ...(detail ? { detail } : {}),
    }),
  );
}

/** Stand des gespeicherten Kontos: verbunden (Badge) oder „gilt nicht mehr“ (Alarm mit „Erneut verbinden“ darin) */
const ConnectionState = (props: { saved: ConnectedAccount; reconnect: JSX.Element }) => (
  <Show
    when={props.saved.microsoft?.needsReconnect}
    fallback={
      <p class="flex flex-wrap items-center gap-2">
        <Badge tone="success">{m.microsoft_connected_badge()}</Badge>
        <span translate="no">{props.saved.user}</span>
      </p>
    }
  >
    <div role="alert" class="flex flex-col gap-3 rounded-md border border-danger px-3 py-2">
      <p class="text-danger">{m.microsoft_needs_reconnect()}</p>
      {props.reconnect}
    </div>
  </Show>
);

/** Bei den Knöpfen des Postfachs, weil der Alarm oben am Handy außer Sicht ist (#131) */
export const ReconnectHint = () => (
  <p class="rounded-md bg-warning-surface px-3 py-2">
    {m.mailbox_reconnect_hint({ button: m.microsoft_reconnect() })}
  </p>
);

/** Eigene App bei Microsoft; offen, wenn Abgeholt keine Client-ID mitbringt oder eine eigene gespeichert ist */
const OwnApp = (props: { saved: ConnectedAccount | null; builtIn: boolean }) => (
  <details
    class="group rounded-lg border border-border px-4 py-3"
    open={!props.builtIn || Boolean(props.saved?.microsoft?.clientId)}
  >
    <summary class="cursor-pointer font-medium max-md:py-3">{m.microsoft_own_app()}</summary>
    <div class="mt-3 flex flex-col gap-4">
      <p class="text-meta text-muted-foreground">
        {props.builtIn ? m.microsoft_own_app_hint() : m.microsoft_own_app_required()}
      </p>
      <Input
        label={m.microsoft_client_id()}
        name="clientId"
        required={!props.builtIn}
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
        value={props.saved?.microsoft?.clientId ?? ""}
      />
      <Input
        label={m.microsoft_tenant()}
        name="tenant"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        placeholder={DEFAULT_TENANT}
        hint={m.microsoft_tenant_hint()}
        value={
          props.saved?.microsoft?.tenant === DEFAULT_TENANT
            ? ""
            : (props.saved?.microsoft?.tenant ?? "")
        }
      />
    </div>
  </details>
);

/** Code und Link, solange Microsoft auf deine Bestätigung wartet */
const PendingCode = (props: {
  pending: Pending;
  where: (values: { url: string }) => string;
  onCancel: () => void;
}) => {
  const [copied, setCopied] = createSignal(false);
  let code: HTMLElement | undefined;
  // Nach „Verbinden“ steht der Fokus auf dem Code, nicht im Nichts
  onSettled(() => code?.focus());
  // Nur ein https-Link von Microsoft wird zum Link
  const link = () =>
    props.pending.verificationUri.startsWith("https://") ? props.pending.verificationUri : null;
  return (
    <div class="flex flex-col gap-3 rounded-lg border border-border px-4 py-3">
      <p>{m.microsoft_code_step()}</p>
      <p class="text-muted-foreground">
        {props.where({ url: props.pending.verificationUri.replace(/^https:\/\//, "") })}
      </p>
      <div class="flex flex-col gap-1.5">
        <span class="font-medium">{m.microsoft_code()}</span>
        <div class="flex items-center gap-2">
          <code
            ref={(el) => {
              code = el;
            }}
            tabindex="-1"
            class="rounded-md bg-muted px-3 py-2 font-mono font-semibold text-title tracking-widest focus-visible:outline-2 focus-visible:outline-foreground"
            translate="no"
          >
            {props.pending.userCode}
          </code>
          <Button
            size="sm"
            variant="icon"
            aria-label={copied() ? m.copied() : m.copy()}
            title={copied() ? m.copied() : m.copy()}
            onClick={() => {
              // „Kopiert“ erst, wenn die Zwischenablage es angenommen hat
              navigator.clipboard?.writeText(props.pending.userCode).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            <Icon icon={Copy} />
          </Button>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Show when={link()}>
          {(url) => (
            <a
              href={url()}
              target="_blank"
              rel="noopener"
              class={buttonClasses({ variant: "primary", size: "md" })}
            >
              {m.microsoft_open()}
            </a>
          )}
        </Show>
        <Button variant="ghost" onClick={props.onCancel}>
          {m.cancel()}
        </Button>
      </div>
    </div>
  );
};

/** Knopf zum Verbinden: „Mit Microsoft verbinden“, bei einem verbundenen Konto „Erneut verbinden“ */
const ConnectButton = (props: {
  connected: boolean;
  running: boolean;
  onClick: (event: MouseEvent) => void;
}) => (
  <div>
    <Button
      variant={props.connected ? "outline" : "primary"}
      disabled={props.running}
      onClick={props.onClick}
    >
      {props.running
        ? m.microsoft_connecting()
        : props.connected
          ? m.microsoft_reconnect()
          : m.microsoft_connect()}
    </Button>
  </div>
);

/** Adresse des Microsoft-Kontos und, beim Postfach, der Ordner der Codes */
const AccountFields = (props: { saved: ConnectedAccount | null; folder: boolean }) => (
  <>
    <Input
      label={m.microsoft_address()}
      name="user"
      type="email"
      required
      autocomplete="email"
      spellcheck="false"
      autocapitalize="off"
      hint={m.microsoft_address_hint()}
      value={props.saved?.user ?? ""}
    />
    <Show when={props.folder}>
      <Input
        label={m.mailbox_folder()}
        name="folder"
        spellcheck="false"
        autocapitalize="off"
        value={props.saved?.folder ?? "INBOX"}
      />
    </Show>
  </>
);

/** Felder und Ablauf von „Mit Microsoft verbinden“; `onConnected` lädt das Konto neu */
export const MicrosoftConnect = (props: {
  target?: keyof typeof TARGETS;
  saved: ConnectedAccount | null;
  builtInClientId: boolean;
  askStatus: AskStatus;
  /** Ob gerade auf die Bestätigung bei Microsoft gewartet wird (der Knopf zum Verbinden ist dann weg) */
  onPending: (pending: boolean) => void;
  onConnected: (user: string) => void;
}) => {
  const [pending, setPending] = createSignal<Pending | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  const start = createAction();
  const target = () => TARGETS[props.target ?? "mailbox"];
  const connected = () => Boolean(props.saved?.microsoft);

  createEffect(
    () => Boolean(pending()),
    (waiting) => {
      // Ohne Klammern wäre der Rückgabewert für Solid die Aufräumfunktion des Effekts
      props.onPending(waiting);
    },
  );
  resumeStatus(props.askStatus, pending, setPending);
  watchStatus(props.askStatus, pending, (next) => {
    setPending(null);
    if (next.status === "connected") props.onConnected(next.user ?? "");
    else setFailure(failureText(next));
  });

  const connect = (event: MouseEvent) => {
    const form = (event.currentTarget as HTMLButtonElement).form;
    if (!form?.reportValidity()) return;
    const data = new FormData(form);
    setFailure(null);
    void start.run(async () => {
      const started = await target().start({
        user: String(data.get("user") ?? "").trim(),
        // Je Ziel das eigene Feld des Formulars darum: Ordner der Codes oder Standard-Absender (#131)
        ...(target().folder
          ? { folder: String(data.get("folder") ?? "").trim() }
          : { from: String(data.get("from") ?? "").trim() }),
        clientId: String(data.get("clientId") ?? "").trim(),
        tenant: String(data.get("tenant") ?? "").trim(),
      });
      setPending({
        userCode: started.userCode,
        verificationUri: started.verificationUri,
        since: Date.now(),
      });
    });
  };

  const cancel = async () => {
    await target()
      .cancel()
      .catch(() => {});
    setPending(null);
  };

  const button = () => (
    <ConnectButton connected={connected()} running={start.running()} onClick={connect} />
  );
  const needsReconnect = () => Boolean(props.saved?.microsoft?.needsReconnect);

  return (
    <>
      <p class="text-muted-foreground">{target().intro()}</p>
      <Show when={props.saved?.microsoft && props.saved}>
        {(saved) => (
          <ConnectionState saved={saved()} reconnect={<Show when={!pending()}>{button()}</Show>} />
        )}
      </Show>
      <AccountFields saved={props.saved} folder={target().folder} />
      <OwnApp saved={props.saved} builtIn={props.builtInClientId} />
      <ErrorMessage text={start.error() ?? failure()} />
      <Show when={pending()} fallback={<Show when={!needsReconnect()}>{button()}</Show>}>
        {(current) => (
          <PendingCode
            pending={current()}
            where={target().codeWhere}
            onCancel={() => void cancel()}
          />
        )}
      </Show>
      {/* Die Live-Region steht von Anfang an da, damit ein Screenreader „Warte …“ vorliest */}
      <p role="status" data-microsoft-status class="text-muted-foreground empty:hidden">
        {pending() ? m.microsoft_waiting() : ""}
      </p>
    </>
  );
};
