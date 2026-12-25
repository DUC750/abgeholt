import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, refresh, Show } from "solid-js";
import { api, type MailPreset, type MailSettings } from "../api.ts";
import { Input } from "../components/input.tsx";
import { LanguagePicker } from "../language-picker.tsx";
import { goTo, part } from "../navigation.ts";
import { m } from "../paraglide/messages.js";
import { ThemePicker } from "../theme-picker.tsx";
import { UpdateSettings } from "../update.tsx";
import { Access } from "./Access.tsx";
import { MicrosoftConnect, ReconnectHint } from "./MicrosoftConnect.tsx";
import { createMailboxHost, createMailboxTest } from "./mailbox-state.ts";
import type { AskStatus } from "./microsoft-status.ts";
import { ScheduleSettings } from "./ScheduleSettings.tsx";
import { ServerFields } from "./ServerFields.tsx";
import {
  createAction,
  ErrorMessage,
  LoadingArea,
  LoadingText,
  PageHeader,
  SettingsActions,
  StatusMessage,
  Unreadable,
} from "./Shared.tsx";
import { SmtpForm } from "./SmtpSettings.tsx";
import { WindowPicker } from "./WindowPicker.tsx";

const SettingsSection = (props: { title: string; text: string; children: JSX.Element }) => (
  <section class="grid gap-x-10 gap-y-4 border-t border-border pt-6 first:border-0 first:pt-0 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
    <div class="flex flex-col gap-1">
      <h2 class="font-semibold text-title">{props.title}</h2>
      <p class="text-muted-foreground">{props.text}</p>
    </div>
    <div class="min-w-0 max-w-xl">{props.children}</div>
  </section>
);

type Tab = "fetching" | "forwarding" | "ai" | "about";

const TABS: { id: Tab; name: () => string }[] = [
  { id: "fetching", name: m.settings_fetch },
  { id: "forwarding", name: m.tab_forwarding },
  { id: "ai", name: m.settings_ai },
  { id: "about", name: m.settings_about },
];

// i18n-ignore: Adressen
const LINKS = [
  { name: m.about_docs, url: "https://speicherstadt.org/abgeholt/" },
  { name: m.about_source, url: "https://github.com/Speicherstadt/abgeholt" },
  { name: m.about_license, url: "https://github.com/Speicherstadt/abgeholt/blob/main/LICENSE" },
];

/** Die Tableiste; Pfeiltasten wechseln den Tab, der Tab steht im Anker */
const TabList = (props: { active: Tab }) => {
  const tabs: HTMLButtonElement[] = [];
  const switchTab = (index: number) => {
    const t = TABS[(index + TABS.length) % TABS.length]!;
    goTo("settings", t.id);
    tabs[TABS.indexOf(t)]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={m.tab_settings()}
      class="flex gap-1 overflow-x-auto border-b border-border"
    >
      <For each={TABS}>
        {(t, i) => (
          <button
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-controls={`tabpanel-${t.id}`}
            aria-selected={props.active === t.id ? "true" : "false"}
            tabindex={props.active === t.id ? 0 : -1}
            ref={(el) => {
              tabs[i()] = el;
            }}
            onClick={() => goTo("settings", t.id)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") switchTab(i() + 1);
              else if (e.key === "ArrowLeft") switchTab(i() - 1);
              else return;
              e.preventDefault();
            }}
            class="-mb-px whitespace-nowrap border-b-2 px-3 py-2 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-foreground aria-selected:border-foreground aria-selected:text-foreground border-transparent text-muted-foreground hover:text-foreground max-md:py-3"
          >
            {t.name()}
          </button>
        )}
      </For>
    </div>
  );
};

/** Tab „Über Abgeholt“: Fenster oder Browser, Version, Links */
const AboutPanel = () => (
  <SettingsSection title={m.about_title()} text={m.about_intro()}>
    <div class="flex max-w-xs flex-col gap-4">
      <WindowPicker />
      <p class="tabular-nums" translate="no">
        {m.version({ version: __APP_VERSION__ })}
      </p>
      <UpdateSettings />
      <ul class="flex flex-col gap-1.5">
        <For each={LINKS}>
          {(l) => (
            <li>
              <a
                href={l.url}
                target="_blank"
                rel="noopener"
                class="underline underline-offset-4 hover:text-muted-foreground"
              >
                {l.name()}
              </a>
            </li>
          )}
        </For>
      </ul>
    </div>
  </SettingsSection>
);

/** Einstellungen in Tabs; der Tab steht im Anker (#settings/ai), damit Links und Zurück dorthin führen */
export const Settings = () => {
  const mail = createMemo(() => api.mailSettings());
  const smtp = createMemo(() => api.smtpState());
  const activeTab = (): Tab => TABS.find((t) => t.id === part())?.id ?? "fetching";
  return (
    <>
      <PageHeader title={m.tab_settings()} />
      <TabList active={activeTab()} />
      <div
        role="tabpanel"
        id={`tabpanel-${activeTab()}`}
        aria-labelledby={`tab-${activeTab()}`}
        class="flex flex-col gap-6"
      >
        <Show when={activeTab() === "fetching"}>
          <SettingsSection title={m.schedule_title()} text={m.schedule_intro()}>
            <ScheduleSettings />
          </SettingsSection>
          <SettingsSection title={m.mailbox_title()} text={m.mailbox_intro()}>
            {/* Der Zeitplan darüber sagt „nicht erreichbar“ schon */}
            <LoadingArea repeat fallback={<LoadingText />}>
              <Unreadable when={mail().unreadable} />
              <MailboxForm
                saved={mail().data}
                unreadable={mail().unreadable}
                presets={mail().presets}
                builtInClientId={mail().microsoft.builtInClientId}
                onChanged={() => {
                  refresh(mail);
                  // Der Server zum Senden hängt am IMAP-Server des Postfachs (#93)
                  refresh(smtp);
                }}
              />
            </LoadingArea>
          </SettingsSection>
        </Show>
        <Show when={activeTab() === "forwarding"}>
          <SettingsSection title={m.smtp_title()} text={m.smtp_intro()}>
            <LoadingArea fallback={<LoadingText />}>
              <Unreadable when={smtp().unreadable} />
              <SmtpForm
                saved={smtp().data}
                unreadable={smtp().unreadable}
                mailbox={mail().data}
                presets={mail().presets}
                builtInClientId={mail().microsoft.builtInClientId}
                onChanged={() => refresh(smtp)}
              />
            </LoadingArea>
          </SettingsSection>
        </Show>
        <Show when={activeTab() === "ai"}>
          <SettingsSection title={m.access_title()} text={m.access_intro()}>
            <Access />
          </SettingsSection>
        </Show>
        <Show when={activeTab() === "about"}>
          <AboutPanel />
        </Show>
        {/* Farben und Sprache gehören zu keinem Tab: unter jedem */}
        <SettingsSection title={m.appearance_title()} text={m.appearance_intro()}>
          <div class="flex max-w-xs flex-col gap-3">
            <ThemePicker />
            <LanguagePicker />
          </div>
        </SettingsSection>
      </div>
    </>
  );
};

/** Benutzer, Passwort (gespeichert erscheint nur „Gespeichert“) und Ordner des Postfachs */
const MailboxCredentials = (props: { saved: MailSettings | null }) => (
  <>
    <Input
      label={m.mailbox_user()}
      name="user"
      required
      autocomplete="off"
      spellcheck="false"
      autocapitalize="off"
      value={props.saved?.user ?? ""}
    />
    <Input
      label={m.mailbox_password()}
      name="password"
      type="password"
      autocomplete="new-password"
      required={!props.saved?.hasPassword}
      hint={props.saved?.hasPassword ? m.saved() : m.mailbox_password_hint()}
    />
    <Input
      label={m.mailbox_folder()}
      name="folder"
      spellcheck="false"
      autocapitalize="off"
      value={props.saved?.folder ?? "INBOX"}
    />
  </>
);

/** Anmeldung am Postfach: bei Microsoft „Mit Microsoft verbinden“, sonst Benutzer und Passwort */
const MailboxLogin = (props: {
  microsoft: boolean;
  saved: MailSettings | null;
  builtInClientId: boolean;
  askStatus: AskStatus;
  onPending: (pending: boolean) => void;
  onConnected: (user: string) => void;
}) => (
  <Show when={props.microsoft} fallback={<MailboxCredentials saved={props.saved} />}>
    <MicrosoftConnect
      saved={props.saved?.microsoft ? props.saved : null}
      builtInClientId={props.builtInClientId}
      askStatus={props.askStatus}
      onPending={props.onPending}
      onConnected={props.onConnected}
    />
  </Show>
);

/** Was gespeichert wird; bei Microsoft gibt es kein Passwortfeld, das Passwort bleibt leer */
const mailboxBody = (host: string, port: string, form: FormData) => ({
  host: host.trim(),
  port: Number(port),
  user: String(form.get("user") ?? "").trim(),
  password: String(form.get("password") ?? ""),
  folder: String(form.get("folder") ?? "").trim(),
});

/** Speichern, Testen und Entfernen des Postfachs */
const MailboxActions = (props: {
  saved: boolean;
  saving: boolean;
  testing: boolean;
  onTest: () => void;
  onRemoved: () => void;
}) => (
  <SettingsActions
    saved={props.saved}
    saving={props.saving}
    testing={props.testing}
    testLabel={m.mailbox_test()}
    testingLabel={m.mailbox_testing()}
    removeLabel={m.mailbox_remove()}
    removeQuestion={m.mailbox_remove_question()}
    onTest={props.onTest}
    onRemove={api.deleteMailSettings}
    onRemoved={props.onRemoved}
  />
);

const MailboxForm = (props: {
  saved: MailSettings | null;
  /** Hinterlegt, aber nicht lesbar: dann nicht „kein Postfach“ sagen */
  unreadable: boolean | undefined;
  presets: Record<string, MailPreset>;
  builtInClientId: boolean;
  onChanged: () => void;
}) => {
  const { host, changeHost, microsoft, askStatus } = createMailboxHost(
    () => props.saved?.host ?? "",
    () => props.presets.microsoft?.host.toLowerCase(),
    // Das Ergebnis des letzten Tests und der Fehler beim Speichern gelten für die andere Art der Anmeldung
    () => {
      test.discard();
      save.setError(null);
    },
  );
  const savedPort = createMemo(() => String(props.saved?.port ?? 993));
  const [port, setPort] = createSignal(() => savedPort());
  const [notice, setNotice] = createSignal<string | null>(null);
  const save = createAction();
  // Solange „Erneut verbinden“ auf Microsoft wartet, ist der Knopf weg
  const [confirming, setConfirming] = createSignal(false);
  // Bei Microsoft zeigt das Neuladen nach einem Fehler, ob die Verbindung nicht mehr gilt („erneut verbinden“)
  const test = createMailboxTest(setNotice, () => props.saved?.microsoft && props.onChanged());

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setNotice(null);
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const ok = await save.run(() => api.saveMailSettings(mailboxBody(host(), port(), form)));
    if (ok) {
      setNotice(m.mailbox_saved());
      props.onChanged();
    }
  };

  return (
    <form class="flex flex-col gap-4" onSubmit={submit}>
      <Show when={!props.saved && !props.unreadable}>
        <p class="text-muted-foreground">{m.mailbox_none()}</p>
      </Show>
      <ServerFields
        presets={props.presets}
        host={host()}
        port={port()}
        label={m.mailbox_server()}
        portHint={m.mailbox_port_hint()}
        fixed={microsoft()}
        onHost={changeHost}
        onPort={setPort}
      />
      <MailboxLogin
        microsoft={microsoft()}
        saved={props.saved}
        builtInClientId={props.builtInClientId}
        askStatus={askStatus}
        onPending={setConfirming}
        onConnected={(user) => {
          // Der Fehler des letzten Tests gilt für die alte Verbindung
          test.setError(null);
          setNotice(m.microsoft_connected({ user }));
          props.onChanged();
        }}
      />
      {/* „Verbindung gilt nicht mehr“ sagt der Alarm darüber; kein zweiter roter Kasten, andere Fehler bleiben */}
      <ErrorMessage
        text={
          save.error() ??
          (test.code() === "microsoft_reconnect" && props.saved?.microsoft?.needsReconnect
            ? null
            : test.error())
        }
      />
      <StatusMessage text={notice()} />
      <Show when={microsoft() && props.saved?.microsoft?.needsReconnect && !confirming()}>
        <ReconnectHint />
      </Show>
      {/* Bei Microsoft gibt es erst nach dem Verbinden etwas zu speichern oder zu testen */}
      <Show when={!microsoft() || props.saved?.microsoft}>
        <MailboxActions
          saved={Boolean(props.saved)}
          saving={save.running()}
          testing={test.running()}
          onTest={test.start}
          onRemoved={() => {
            setNotice(null);
            props.onChanged();
          }}
        />
      </Show>
    </form>
  );
};
