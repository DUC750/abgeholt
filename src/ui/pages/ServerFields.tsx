/** Anbieter-Vorlage mit Server und Port, für das Postfach (IMAP) und den Versand (SMTP) in den Einstellungen. */
import { createSignal, For, Show } from "solid-js";
import { Input } from "../components/input.tsx";
import { Select } from "../components/select.tsx";
import { m } from "../paraglide/messages.js";

// i18n-ignore: Namen der Anbieter
export const PROVIDER_NAMES: Record<string, string> = {
  gmail: "Gmail",
  gmx: "GMX",
  webde: "web.de",
  posteo: "Posteo",
  mailboxorg: "mailbox.org",
  microsoft: "Microsoft (Outlook.com, Microsoft 365)",
};

/**
 * Hinweis zum App-Passwort je Anbieter, mit Link auf die Seite des Anbieters (Stand 12/2026):
 * Gmail support.google.com/accounts/answer/185833 (App-Passwörter nur mit Bestätigung in zwei Schritten; nennt
 * myaccount.google.com/apppasswords als Seite zum Anlegen), GMX hilfe.gmx.net/sicherheit/2fa/anwendungsspezifisches-passwort.html
 * und hilfe.gmx.net/pop-imap/einschalten.html (POP3/IMAP erst einschalten), web.de entsprechend unter hilfe.web.de,
 * Outlook.com support.microsoft.com/en-us/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040
 * (IMAP erst einschalten).
 */
// i18n-ignore: Adressen
const PROVIDER_HELP: Record<string, { text: () => string; link: () => string; url: string }> = {
  gmail: {
    text: m.provider_hint_gmail,
    link: m.provider_hint_gmail_link,
    url: "https://myaccount.google.com/apppasswords",
  },
  gmx: {
    text: m.provider_hint_gmx,
    link: m.provider_hint_guide_link,
    url: "https://hilfe.gmx.net/sicherheit/2fa/anwendungsspezifisches-passwort.html",
  },
  webde: {
    text: m.provider_hint_webde,
    link: m.provider_hint_guide_link,
    url: "https://hilfe.web.de/sicherheit/2fa/anwendungsspezifisches-passwort.html",
  },
  microsoft: {
    text: m.microsoft_imap_hint,
    link: m.microsoft_imap_link,
    url: "https://support.microsoft.com/en-us/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040",
  },
};

/** Hinweis zur gewählten Vorlage, etwa dass Gmail ein App-Passwort braucht; Link in neuem Tab */
const ProviderHelp = (props: { provider: string }) => (
  <Show when={PROVIDER_HELP[props.provider]}>
    {(help) => (
      <p class="-mt-2 text-meta text-muted-foreground">
        {help().text()}{" "}
        <a
          href={help().url}
          target="_blank"
          rel="noopener"
          class="text-foreground underline underline-offset-4"
        >
          {help().link()}
        </a>
      </p>
    )}
  </Show>
);

/** Auswahl der Anbieter-Vorlage mit Hinweis; eine Vorlage füllt Server und Port aus */
const ProviderChoice = (props: {
  presets: Record<string, { host: string; port: number }>;
  host: string;
  /** Server steht fest (Microsoft): „Anderer Server“ leert ihn, damit die Felder erscheinen */
  fixed?: boolean;
  onHost: (host: string) => void;
  onPort: (port: string) => void;
}) => {
  // „Anderer Server“ bleibt stehen, auch wenn der eingetragene Server zu einer Vorlage passt (#131)
  const [custom, setCustom] = createSignal(false);
  // Wie isMicrosoft (mailbox-state.ts): Großbuchstaben und Leerzeichen ändern den Server nicht
  const host = () => props.host.trim().toLowerCase();
  const provider = () =>
    // Bei Microsoft (fixed) verschwinden die Felder mit dem Host; dort gilt die erkannte Vorlage
    custom() && !props.fixed
      ? ""
      : (Object.entries(props.presets).find(([, p]) => p.host.toLowerCase() === host())?.[0] ?? "");
  return (
    <>
      <Select
        label={m.mailbox_provider()}
        onChange={(e) => {
          const preset = props.presets[e.currentTarget.value];
          setCustom(!preset);
          if (preset) {
            props.onHost(preset.host);
            props.onPort(String(preset.port));
          } else if (props.fixed) props.onHost("");
        }}
      >
        <option value="" selected={provider() === ""}>
          {m.mailbox_custom()}
        </option>
        <For each={Object.keys(props.presets)}>
          {(key) => (
            <option value={key} selected={provider() === key} translate="no">
              {PROVIDER_NAMES[key] ?? key}
            </option>
          )}
        </For>
      </Select>
      <ProviderHelp provider={provider()} />
    </>
  );
};

/** Anbieter-Vorlage (wenn Vorlagen übergeben werden), Server und Port */
export const ServerFields = (props: {
  /** Ohne Vorlagen keine Anbieter-Auswahl, nur Server und Port (etwa Versand bei einem Postfach ohne Vorlage) */
  presets?: Record<string, { host: string; port: number }>;
  /** Server und Port stehen fest (Microsoft): nur die Anbieter-Auswahl */
  fixed?: boolean;
  host: string;
  port: string;
  /** Beschriftung des Servers (IMAP oder SMTP) und Hinweis zum Port */
  label: string;
  portHint: string;
  onHost: (host: string) => void;
  onPort: (port: string) => void;
}) => {
  return (
    <>
      <Show when={props.presets}>
        {(presets) => (
          <ProviderChoice
            presets={presets()}
            host={props.host}
            fixed={props.fixed}
            onHost={props.onHost}
            onPort={props.onPort}
          />
        )}
      </Show>
      <Show when={!props.fixed}>
        <div class="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
          <Input
            label={props.label}
            required
            spellcheck="false"
            autocapitalize="off"
            value={props.host}
            onInput={(e) => props.onHost(e.currentTarget.value)}
          />
          <Input
            label={m.mailbox_port()}
            required
            inputmode="numeric"
            value={props.port}
            onInput={(e) => props.onPort(e.currentTarget.value)}
          />
        </div>
        <p class="-mt-2 text-meta text-muted-foreground">{props.portHint}</p>
      </Show>
    </>
  );
};
