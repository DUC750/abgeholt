/** Zustand des Postfach-Formulars (Settings.tsx): der Server mit dem Wechsel zu Microsoft und „Verbindung testen“. */
import { createSignal, onSettled } from "solid-js";
import { api } from "../api.ts";
import { m } from "../paraglide/messages.js";
import { createStatusAsker } from "./MicrosoftConnect.tsx";
import { createAction } from "./Shared.tsx";

/**
 * Server des Postfachs. Microsoft meldet sich nur mit „Mit Microsoft verbinden“ an, nie mit Passwort (#85); wer weg
 * von Microsoft wechselt, beendet ein laufendes Verbinden (ein Tabwechsel dagegen bricht nichts ab).
 */
export function createMailboxHost(
  initial: string,
  microsoftHost: () => string | undefined,
  /** Die Person wechselt zwischen IMAP und Microsoft (Anbieter oder Server) */
  onSwitch: () => void,
) {
  const [host, setHost] = createSignal(initial);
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

/** „Verbindung testen“ mit dem Code des letzten Fehlers; `onFailed` lädt bei Microsoft neu */
export function createMailboxTest(setNotice: (text: string | null) => void, onFailed: () => void) {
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
