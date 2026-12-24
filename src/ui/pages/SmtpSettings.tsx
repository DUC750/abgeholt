/**
 * Zugang zum Senden per E-Mail (Weitergabe an E-Mail-Ziele): der Zugang des Postfachs für Einmalcodes oder ein
 * eigener. Beim Zugang des Postfachs steht die übernommene Anmeldung als eigener Block (Passwort nie, nur „übernommen“),
 * und der Server zum Senden folgt der Vorlage des Postfachs wie auf dem Server (service/smtp.ts); ohne Vorlage trägt
 * man ihn ein. Beim eigenen Zugang alle Felder; das Passwort erscheint nie, nur „Gespeichert“. Statt eines Passworts
 * kann ein eigenes Konto mit Microsoft verbunden sein (#170); dann wird nur der Standard-Absender gespeichert.
 */
import type { JSX } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { api, type MailPreset, type MailSettings, type SmtpSettings } from "../api.ts";
import { Input } from "../components/input.tsx";
import { m } from "../paraglide/messages.js";
import { presetOf, serverStart } from "../smtp-form.ts";
import { MicrosoftConnect, ReconnectHint } from "./MicrosoftConnect.tsx";
import { PROVIDER_NAMES, ServerFields } from "./ServerFields.tsx";
import { createAction, ErrorMessage, SettingsActions, StatusMessage } from "./Shared.tsx";
import {
  AuthChoice,
  createDefaultSender,
  createSenderAuth,
  createSenderTest,
  DefaultSender,
  MicrosoftServer,
} from "./smtp-auth.tsx";

type Source = SmtpSettings["source"];

const SOURCES: { id: Source; label: () => string }[] = [
  { id: "mailbox", label: m.smtp_source_mailbox },
  { id: "own", label: m.smtp_source_own },
];

/** Wahl des Zugangs; den des Postfachs gibt es erst, wenn eins eingerichtet ist */
const SourceChoice = (props: {
  source: Source;
  mailboxAvailable: boolean;
  onChoose: (source: Source) => void;
}) => (
  <fieldset class="flex flex-col gap-2">
    <legend class="mb-1.5 font-medium">{m.smtp_source()}</legend>
    <For each={SOURCES}>
      {(s) => (
        <label class="flex min-h-9 items-center gap-2 max-md:min-h-11">
          <input
            type="radio"
            name="source"
            class="size-4 accent-primary"
            value={s.id}
            checked={props.source === s.id}
            disabled={s.id === "mailbox" && !props.mailboxAvailable}
            onChange={() => props.onChoose(s.id)}
          />
          {s.label()}
        </label>
      )}
    </For>
    <Show when={!props.mailboxAvailable}>
      <p class="text-meta text-muted-foreground">{m.smtp_source_mailbox_missing()}</p>
    </Show>
  </fieldset>
);

/** Gruppe mit Überschrift (fieldset), damit Anmeldung und Server sichtbar getrennt sind */
const Group = (props: { title: string; children: JSX.Element }) => (
  <fieldset class="flex flex-col gap-4">
    <legend class="mb-1 font-medium">{props.title}</legend>
    {props.children}
  </fieldset>
);

/**
 * Die aus dem Postfach übernommene Anmeldung, nicht bearbeitbar; das Passwort nur als „übernommen“, ein mit Microsoft
 * verbundenes Konto als „mit Microsoft verbunden“
 */
const MailboxLogin = (props: { user: string; microsoft: boolean }) => (
  <div class="flex flex-col gap-2 rounded-lg border border-border bg-muted px-4 py-3">
    <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
      <dt class="text-muted-foreground">{m.mailbox_user()}</dt>
      <dd class="truncate font-mono text-meta leading-5" translate="no">
        {props.user}
      </dd>
      <dt class="text-muted-foreground">
        {props.microsoft ? m.smtp_mailbox_login() : m.mailbox_password()}
      </dt>
      <dd>{props.microsoft ? m.smtp_mailbox_microsoft() : m.smtp_mailbox_password()}</dd>
    </dl>
    <p class="text-meta text-muted-foreground">
      {props.microsoft ? m.smtp_mailbox_microsoft_hint() : m.smtp_mailbox_user()}{" "}
      <a href="#settings/fetching" class="text-foreground underline underline-offset-4">
        {m.smtp_mailbox_change()}
      </a>
    </p>
  </div>
);

/** Eigener Zugang: Benutzer und Passwort */
const OwnLogin = (props: { saved: SmtpSettings | null }) => {
  const own = () => (props.saved?.source === "own" ? props.saved : null);
  return (
    <>
      <Input
        label={m.mailbox_user()}
        name="user"
        required
        autocomplete="off"
        spellcheck="false"
        autocapitalize="off"
        value={own()?.user ?? ""}
      />
      <Input
        label={m.mailbox_password()}
        name="password"
        type="password"
        autocomplete="new-password"
        required={!own()?.hasPassword}
        hint={own()?.hasPassword ? m.saved() : m.smtp_password_hint()}
      />
    </>
  );
};

/** Server aus der Vorlage des Postfachs, nicht bearbeitbar */
const PresetServer = (props: { preset: { key: string; host: string; port: number } }) => (
  <p class="rounded-lg border border-border bg-muted px-4 py-3">
    {m.smtp_server_from_mailbox({
      host: props.preset.host,
      port: String(props.preset.port),
      provider: PROVIDER_NAMES[props.preset.key] ?? props.preset.key,
    })}
  </p>
);

/** Server zum Senden: fest aus der Vorlage des Postfachs oder als Felder (eigener Zugang, Postfach ohne Vorlage) */
const ServerGroup = (props: {
  mailboxMode: boolean;
  preset: ReturnType<typeof presetOf>;
  presets: Record<string, MailPreset>;
  host: string;
  port: string;
  onHost: (host: string) => void;
  onPort: (port: string) => void;
}) => {
  // Microsoft meldet sich nie mit Passwort an („Mit Microsoft verbinden“): keine Vorlage für diese Felder
  const smtpPresets = () =>
    Object.fromEntries(
      Object.entries(props.presets)
        .filter(([key]) => key !== "microsoft")
        .map(([key, p]) => [key, p.smtp]),
    );
  return (
    <Group title={m.smtp_server_title()}>
      <Show
        when={props.mailboxMode && props.preset}
        fallback={
          <>
            <Show when={props.mailboxMode}>
              <p class="text-meta text-muted-foreground">{m.smtp_server_custom_hint()}</p>
            </Show>
            <ServerFields
              presets={props.mailboxMode ? undefined : smtpPresets()}
              host={props.host}
              port={props.port}
              label={m.smtp_server()}
              portHint={m.smtp_port_hint()}
              onHost={props.onHost}
              onPort={props.onPort}
            />
          </>
        }
      >
        {(preset) => <PresetServer preset={preset()} />}
      </Show>
    </Group>
  );
};

/** Server zum Senden; bei Microsoft folgt er der Adresse und ist nicht wählbar */
const ServerSection = (
  props: Parameters<typeof ServerGroup>[0] & {
    microsoft: boolean;
    connected: SmtpSettings | null;
  },
) => (
  <Show when={props.microsoft} fallback={<ServerGroup {...props} />}>
    <Group title={m.smtp_server_title()}>
      <MicrosoftServer connected={props.connected} />
    </Group>
  </Show>
);

/**
 * Server und Port je Zugang getrennt (eigener Zugang, Postfach ohne Vorlage), damit beim Umschalten nichts vom einen
 * ins andere rutscht; Startwerte aus serverStart.
 */
function createServerState(source: () => Source, saved: () => SmtpSettings | null) {
  const [own, setOwn] = createSignal(() => serverStart("own", saved()));
  const [box, setBox] = createSignal(() => serverStart("mailbox", saved()));
  const server = () => (source() === "own" ? own() : box());
  // Aus dem vorigen Stand: Eine Vorlage setzt Server und Port direkt nacheinander (#131)
  const setServer = (patch: Partial<{ host: string; port: string }>) =>
    (source() === "own" ? setOwn : setBox)((previous) => ({ ...previous, ...patch }));
  return [server, setServer] as const;
}

/** Was gespeichert wird: mit Vorlage des Postfachs ohne Server, der Server nimmt den der Vorlage */
function smtpBody(
  source: Source,
  form: FormData,
  server: { host: string; port: number },
  presetFromMailbox: boolean,
) {
  const from = String(form.get("from") ?? "").trim();
  if (source === "own") {
    return {
      source,
      ...server,
      user: String(form.get("user") ?? "").trim(),
      password: String(form.get("password") ?? ""),
      from,
    };
  }
  return presetFromMailbox ? { source, from } : { source, ...server, from };
}

/**
 * Meldungen und Knöpfe. Sagt der Alarm oben schon „Verbindung gilt nicht mehr“, kommt dafür kein zweiter roter Kasten,
 * sondern der Hinweis bei den Knöpfen. Bei Microsoft gibt es erst nach dem Verbinden etwas zu testen, und zu speichern
 * nur einen geänderten Standard-Absender.
 */
const SmtpFooter = (props: {
  saved: SmtpSettings | null;
  microsoft: boolean;
  connected: boolean;
  /** Der Standard-Absender im Feld weicht vom gespeicherten ab */
  senderChanged: boolean;
  confirming: boolean;
  saving: boolean;
  testing: boolean;
  saveError: string | null;
  testError: string | null;
  testCode: string | undefined;
  notice: string | null;
  onTest: () => void;
  onRemoved: () => void;
}) => {
  const needsReconnect = () => props.connected && Boolean(props.saved?.microsoft?.needsReconnect);
  const saidAbove = () => needsReconnect() && props.testCode === "microsoft_smtp_reconnect";
  return (
    <>
      <ErrorMessage text={props.saveError ?? (saidAbove() ? null : props.testError)} />
      <StatusMessage text={props.notice} />
      <Show when={needsReconnect() && !props.confirming}>
        <ReconnectHint />
      </Show>
      <Show when={!props.microsoft || props.connected}>
        <SettingsActions
          noSave={props.microsoft && !props.senderChanged}
          saved={Boolean(props.saved)}
          saving={props.saving}
          testing={props.testing}
          testLabel={m.smtp_test()}
          testingLabel={m.smtp_testing()}
          removeLabel={m.smtp_remove()}
          removeQuestion={
            props.saved?.microsoft ? m.smtp_remove_question_microsoft() : m.smtp_remove_question()
          }
          onTest={props.onTest}
          onRemove={api.deleteSmtpSettings}
          onRemoved={props.onRemoved}
        />
      </Show>
    </>
  );
};

export const SmtpForm = (props: {
  saved: SmtpSettings | null;
  /** Hinterlegt, aber nicht lesbar: dann nicht „kein Zugang“ sagen */
  unreadable: boolean | undefined;
  mailbox: MailSettings | null;
  presets: Record<string, MailPreset>;
  builtInClientId: boolean;
  onChanged: () => void;
}) => {
  const fromMailbox = () => presetOf(props.presets, props.mailbox?.host, props.mailbox?.user);
  const [source, setSource] = createSignal<Source>(
    () => props.saved?.source ?? (props.mailbox ? "mailbox" : "own"),
  );
  const [server, setServer] = createServerState(source, () => props.saved);
  const [notice, setNotice] = createSignal<string | null>(null);
  const from = createDefaultSender(() => props.saved);
  const save = createAction();
  // Bei Microsoft zeigt das Neuladen nach einem Fehler, ob die Verbindung nicht mehr gilt („erneut verbinden“)
  const test = createSenderTest(setNotice, () => props.saved?.microsoft && props.onChanged());
  const forget = () => {
    setNotice(null);
    save.setError(null);
    test.setError(null);
  };
  const sender = createSenderAuth(() => props.saved, source, setSource, forget);
  const { microsoft, connected } = sender;

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setNotice(null);
    // Enter in einem Feld: Ein Microsoft-Konto speichert „Verbinden“; vom Formular nur danach der Standard-Absender
    if (microsoft() && !connected()) return;
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const current = { host: server().host.trim(), port: Number(server().port) };
    const ok = await save.run(() =>
      microsoft()
        ? api.saveSmtpSender(from.value().trim())
        : api.saveSmtpSettings(smtpBody(source(), form, current, Boolean(fromMailbox()))),
    );
    if (ok) {
      setNotice(m.mailbox_saved());
      props.onChanged();
    }
  };

  return (
    <form class="flex flex-col gap-4" onSubmit={submit}>
      <Show when={!props.saved && !props.unreadable}>
        <p class="text-muted-foreground">{m.smtp_none()}</p>
      </Show>
      <SourceChoice
        source={source()}
        mailboxAvailable={!!props.mailbox}
        onChoose={sender.chooseSource}
      />
      <Group title={m.smtp_login_title()}>
        <Show
          when={source() === "own"}
          fallback={
            <MailboxLogin
              user={props.mailbox?.user ?? ""}
              microsoft={Boolean(props.mailbox?.microsoft)}
            />
          }
        >
          <AuthChoice auth={sender.auth()} onChoose={sender.chooseAuth} />
          <Show when={microsoft()} fallback={<OwnLogin saved={props.saved} />}>
            <MicrosoftConnect
              target="sender"
              saved={connected()}
              builtInClientId={props.builtInClientId}
              askStatus={sender.askStatus}
              onPending={sender.setConfirming}
              onConnected={(user) => {
                test.setError(null);
                setNotice(m.microsoft_connected({ user }));
                props.onChanged();
              }}
            />
          </Show>
        </Show>
      </Group>
      <ServerSection
        microsoft={microsoft()}
        connected={connected()}
        mailboxMode={source() === "mailbox"}
        preset={fromMailbox()}
        presets={props.presets}
        host={server().host}
        port={server().port}
        onHost={(host) => setServer({ host })}
        onPort={(port) => setServer({ port })}
      />
      <DefaultSender sender={from} />
      <SmtpFooter
        saved={props.saved}
        microsoft={microsoft()}
        connected={Boolean(connected())}
        senderChanged={from.changed()}
        confirming={sender.confirming()}
        saving={save.running()}
        testing={test.running()}
        saveError={save.error()}
        testError={test.error()}
        testCode={test.code()}
        notice={notice()}
        onTest={test.start}
        onRemoved={() => {
          setNotice(null);
          props.onChanged();
        }}
      />
    </form>
  );
};
