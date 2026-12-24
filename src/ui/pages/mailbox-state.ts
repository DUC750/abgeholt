/** Zustand des Postfach-Formulars (Settings.tsx): der Server mit dem Wechsel zu Microsoft und „Verbindung testen“. */
import { createMemo, createSignal, onSettled } from "solid-js";
import { api } from "../api.ts";
import { m } from "../paraglide/messages.js";
import { createStatusAsker } from "./microsoft-status.ts";
import { createAction } from "./Shared.tsx";

/**
 * Server des Postfachs. Microsoft meldet sich nur mit „Mit Microsoft verbinden“ an, nie mit Passwort (#85); wer weg
 * von Microsoft wechselt, beendet ein laufendes Verbinden (ein Tabwechsel dagegen bricht nichts ab).
 */
export function createMailboxHost(
  saved: () => string,
  microsoftHost: () => string | undefined,
  /** Die Person wechselt zwischen IMAP und Microsoft (Anbieter oder Server) */
  onSwitch: () => void,
) {
  // Über ein Memo: Nur ein anderer gespeicherter Server setzt das Feld neu, nicht jedes Neuladen des Postfachs
  const savedHost = createMemo(saved);
  const [host, setHost] = createSignal(() => savedHost());
  // Abfragen des Stands gehören zu diesem Formular (auch für MicrosoftConnect)
  const askStatus = createStatusAsker();
  const isMicrosoft = (value: string) => value.trim().toLowerCase() === microsoftHost();
  const microsoft = () => isMicrosoft(host());
  // Zählt die Wechsel durch die Person; eine späte Antwort setzt den Anbieter nur zurück, wenn keiner dazwischen lag
  const [changes, setChanges] = createSignal(0);
  const changeHost = (value: string) => {
    setChanges((n) => n + 1);
    if (microsoft() && !isMicrosoft(value)) void api.cancelMicrosoft().catch(() => {});
    if (microsoft() !== isMicrosoft(value)) onSwitch();
    setHost(value);
  };
  // Wartet „Mit Microsoft verbinden“ noch (zurück nach einem Tabwechsel), steht wieder Microsoft da
  onSettled(() => {
    const before = changes();
    void askStatus().then((status) => {
      const target = microsoftHost();
      if (changes() !== before) return;
      if (status?.status === "pending" && target && !microsoft()) setHost(target);
    });
  });
  return { host, changeHost, microsoft, askStatus };
}

/**
 * „Verbindung testen“ mit dem Code des letzten Fehlers; `onFailed` lädt bei Microsoft neu. `discard` beim Wechsel
 * zwischen IMAP und Microsoft: Das Ergebnis gilt für die andere Anmeldung, auch eines, das erst danach kommt (#131).
 */
export function createMailboxTest(setNotice: (text: string | null) => void, onFailed: () => void) {
  const action = createAction();
  // „microsoft_reconnect“ sagt der Alarm des Postfachs schon (#85)
  const [code, setCode] = createSignal<string | undefined>();
  const [discarded, setDiscarded] = createSignal(0);
  const start = async () => {
    setNotice(null);
    setCode(undefined);
    const before = discarded();
    const ok = await action.run(async () => {
      try {
        const { messages } = await api.testMail();
        if (discarded() === before) setNotice(m.mailbox_ok({ count: messages }));
      } catch (caught) {
        if (discarded() !== before) {
          // Die Meldung zählt nicht mehr; ob die Verbindung noch gilt, wird trotzdem neu geladen
          onFailed();
          return;
        }
        setCode((caught as { messageCode?: string }).messageCode);
        throw caught;
      }
    });
    if (!ok) onFailed();
  };
  const discard = () => {
    setDiscarded((n) => n + 1);
    setCode(undefined);
    action.setError(null);
    setNotice(null);
  };
  return { ...action, code, start, discard };
}
