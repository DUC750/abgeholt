import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onSettled, refresh, Show } from "solid-js";
import { api, type MailPreset, type MailSettings } from "../api.ts";
import { Input } from "../components/input.tsx";
import { LanguagePicker } from "../language-picker.tsx";
import { goTo, part } from "../navigation.ts";
import { m } from "../paraglide/messages.js";
import { ThemePicker } from "../theme-picker.tsx";
import { Access } from "./Access.tsx";
import { type AskStatus, createStatusAsker, MicrosoftConnect } from "./MicrosoftConnect.tsx";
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
  const smtp = createMemo(() => api.smtpSettings());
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
              <MailboxForm
                saved={mail().data}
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
              <SmtpForm
                saved={smtp()}
                mailbox={mail().data}
                presets={mail().presets}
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
        {/* Am Handy fehlt die Seitenleiste mit Farben und Sprache: dort stehen sie hier, unter jedem Tab */}
        <div class="md:hidden">
          <SettingsSection title={m.appearance_title()} text={m.appearance_intro()}>
            <div class="flex max-w-xs flex-col gap-3">
              <ThemePicker />
              <LanguagePicker />
            </div>
          </SettingsSection>
        </div>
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
  onConnected: (user: string) => void;
}) => (
  <Show when={props.microsoft} fallback={<MailboxCredentials saved={props.saved} />}>
    <MicrosoftConnect
      saved={props.saved?.microsoft ? props.saved : null}
      builtInClientId={props.builtInClientId}
      askStatus={props.askStatus}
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

/**
 * Server des Postfachs. Microsoft meldet sich nur mit „Mit Microsoft verbinden“ an, nie mit Passwort (#85); wer weg
 * von Microsoft wechselt, beendet ein laufendes Verbinden (ein Tabwechsel dagegen bricht nichts ab).
 */
function createMailboxHost(initial: string, microsoftHost: () => string | undefined) {
  const [host, setHost] = createSignal(initial);
  // Abfragen des Stands gehören zu diesem Formular (auch für MicrosoftConnect)
  const askStatus = createStatusAsker();
  const isMicrosoft = (value: string) => value.trim().toLowerCase() === microsoftHost();
  const microsoft = () => isMicrosoft(host());
  // Zählt die Wechsel durch die Person; eine späte Antwort setzt den Anbieter nur zurück, wenn keiner dazwischen lag
  let changes = 0;
  const changeHost = (value: string) => {
    changes += 1;
    if (microsoft() && !isMicrosoft(value)) void api.cancelMicrosoft().catch(() => {});
    setHost(value);
  };
  // Wartet „Mit Microsoft verbinden“ noch (zurück nach einem Tabwechsel), steht wieder Microsoft da
  onSettled(() => {
    const before = changes;
    void askStatus().then((status) => {
      const target = microsoftHost();
      if (changes !== before) return;
      if (status?.status === "pending" && target && !microsoft()) setHost(target);
    });
  });
  return { host, changeHost, microsoft, askStatus };
}

/** „Verbindung testen“ mit dem Code des letzten Fehlers; `onFailed` lädt bei Microsoft neu */
function createMailboxTest(setNotice: (text: string | null) => void, onFailed: () => void) {
  const action = createAction();
  // „microsoft_reconnect“ sagt der Alarm des Postfachs schon (#85)
  const [code, setCode] = createSignal<string | undefined>();
  const start = async () => {
    setNotice(null);
    setCode(undefined);
    const ok = await action.run(async () => {
      const { messages } = await api.testMail().catch((caught: unknown) => {
        setCode((caught as { messageCode?: string }).messageCode);
        throw caught;
      });
      setNotice(m.mailbox_ok({ count: messages }));
    });
    if (!ok) onFailed();
  };
  return { ...action, code, start };
}

const MailboxForm = (props: {
  saved: MailSettings | null;
  presets: Record<string, MailPreset>;
  builtInClientId: boolean;
  onChanged: () => void;
}) => {
  const { host, changeHost, microsoft, askStatus } = createMailboxHost(
    props.saved?.host ?? "",
    () => props.presets.microsoft?.host.toLowerCase(),
  );
  const [port, setPort] = createSignal(String(props.saved?.port ?? 993));
  const [notice, setNotice] = createSignal<string | null>(null);
  const save = createAction();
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
      <Show when={!props.saved}>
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
