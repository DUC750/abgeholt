/**
 * Anmeldung beim eigenen Versandkonto (SmtpSettings.tsx): Benutzer und Passwort oder „Mit Microsoft verbinden“ (#170),
 * mit dem Zustand, der dazugehört.
 */
import { createSignal, For, onSettled, Show } from "solid-js";
import { api, type SmtpSettings } from "../api.ts";
import { Input } from "../components/input.tsx";
import { m } from "../paraglide/messages.js";
import { createStatusAsker } from "./microsoft-status.ts";
import { createAction } from "./Shared.tsx";

export type Auth = "password" | "microsoft";

const AUTHS: { id: Auth; label: () => string }[] = [
  { id: "password", label: m.smtp_auth_password },
  { id: "microsoft", label: m.smtp_auth_microsoft },
];

export const AuthChoice = (props: { auth: Auth; onChoose: (auth: Auth) => void }) => (
  <div role="radiogroup" aria-label={m.smtp_login_title()} class="flex flex-col gap-2">
    <For each={AUTHS}>
      {(a) => (
        <label class="flex min-h-9 items-center gap-2 max-md:min-h-11">
          <input
            type="radio"
            name="auth"
            class="size-4 accent-primary"
            value={a.id}
            checked={props.auth === a.id}
            onChange={() => props.onChoose(a.id)}
          />
          {a.label()}
        </label>
      )}
    </For>
  </div>
);

/** Server und Port bei Microsoft: fest, sie folgen der Adresse */
export const MicrosoftServer = (props: { connected: SmtpSettings | null }) => (
  <p class="rounded-lg border border-border bg-muted px-4 py-3">
    <Show when={props.connected} fallback={m.smtp_microsoft_server()}>
      {(saved) =>
        m.smtp_microsoft_server_connected({ host: saved().host, port: String(saved().port) })
      }
    </Show>
  </p>
);

type Source = SmtpSettings["source"];

/**
 * Gewählte Anmeldung zum gewählten Zugang. Wartet „Mit Microsoft verbinden“ noch (zurück nach einem Tabwechsel), steht
 * es wieder da; wer Zugang oder Anmeldung wechselt, beendet ein laufendes Verbinden (ein Tabwechsel dagegen bricht
 * nichts ab).
 */
export function createSenderAuth(
  saved: () => SmtpSettings | null,
  source: () => Source,
  setSource: (source: Source) => void,
  /** Die Person wählt etwas anderes: Meldungen der vorigen Anmeldung gelten nicht mehr */
  onSwitch: () => void,
) {
  const [auth, setAuth] = createSignal<Auth>(() => (saved()?.microsoft ? "microsoft" : "password"));
  const askStatus = createStatusAsker(api.senderMicrosoftStatus);
  // Solange „Erneut verbinden“ auf Microsoft wartet, ist der Knopf weg
  const [confirming, setConfirming] = createSignal(false);
  const [changes, setChanges] = createSignal(0);
  const leave = () => {
    setChanges((n) => n + 1);
    void api.cancelSenderMicrosoft().catch(() => {});
    setConfirming(false);
    onSwitch();
  };
  const chooseAuth = (next: Auth) => {
    leave();
    setAuth(next);
  };
  const chooseSource = (next: Source) => {
    leave();
    setSource(next);
  };
  onSettled(() => {
    const before = changes();
    void askStatus().then((status) => {
      if (changes() !== before || status?.status !== "pending") return;
      setAuth("microsoft");
      setSource("own");
    });
  });
  const microsoft = () => source() === "own" && auth() === "microsoft";
  /** Das gespeicherte, mit Microsoft verbundene Konto, solange diese Anmeldung gewählt ist */
  const connected = () => (microsoft() && saved()?.microsoft ? saved() : null);
  return {
    auth,
    chooseAuth,
    chooseSource,
    microsoft,
    connected,
    confirming,
    setConfirming,
    askStatus,
  };
}

/**
 * Standard-Absender aller E-Mail-Ziele (#131). `changed` sagt, ob das Feld vom gespeicherten abweicht: Ein
 * Microsoft-Konto hat sonst nichts zu speichern.
 */
export function createDefaultSender(saved: () => SmtpSettings | null) {
  const stored = () => saved()?.from ?? "";
  const [value, setValue] = createSignal(stored);
  return { value, setValue, changed: () => value().trim() !== stored() };
}

export const DefaultSender = (props: { sender: ReturnType<typeof createDefaultSender> }) => (
  <Input
    label={m.smtp_from()}
    name="from"
    type="email"
    spellcheck="false"
    autocapitalize="off"
    value={props.sender.value()}
    onInput={(event: InputEvent) =>
      props.sender.setValue((event.currentTarget as HTMLInputElement).value)
    }
    hint={m.smtp_sender_hint()}
  />
);

/** „Testmail senden“ mit dem Code des letzten Fehlers; `onFailed` nach einem Fehler */
export function createSenderTest(setNotice: (text: string | null) => void, onFailed: () => void) {
  const action = createAction();
  // „microsoft_smtp_reconnect“ sagt der Alarm schon; jeder andere Grund bleibt stehen
  const [code, setCode] = createSignal<string | undefined>();
  const start = async () => {
    setNotice(null);
    setCode(undefined);
    const ok = await action.run(async () => {
      try {
        const { to } = await api.testSmtp();
        setNotice(m.smtp_test_sent({ to }));
      } catch (caught) {
        setCode((caught as { messageCode?: string }).messageCode);
        throw caught;
      }
    });
    if (!ok) onFailed();
  };
  return { ...action, code, start };
}
