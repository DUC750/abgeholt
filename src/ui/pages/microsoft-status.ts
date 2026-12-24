/** Abfragen des Stands von „Mit Microsoft verbinden“, für MicrosoftConnect.tsx und die Formulare darum */
import { onSettled } from "solid-js";
import { api, type MicrosoftStatus } from "../api.ts";

/** Code zum Eintippen und Link zu Microsoft, solange das Verbinden läuft */
export type Pending = {
  userCode: string;
  verificationUri: string;
  /** Seit wann (Date.now()); eine Abfrage, die vorher begann, sagt über dieses Verbinden nichts */
  since: number;
};

/** So lange darf eine Abfrage des Stands dauern; danach gilt sie als gescheitert, und eine neue darf starten */
const STATUS_TIMEOUT_MS = 10_000;

/**
 * Abfragen des Stands von „Mit Microsoft verbinden“ für ein Formular: nie zwei gleichzeitig. Eine laufende teilen alle,
 * die nach ihrem Beginn nichts Neueres brauchen (`after`); sonst kommt nach ihr eine neue. Jede Abfrage endet nach
 * STATUS_TIMEOUT_MS, eine späte Antwort zählt dann nicht mehr. Gehört zum Formular, nicht zum Modul: nach einem
 * Tabwechsel fängt das neue Formular frisch an.
 */
export function createStatusAsker(read = api.microsoftStatus) {
  // let: die laufende Abfrage, die alle Aufrufer dieses Formulars teilen
  let asking: { at: number; done: Promise<MicrosoftStatus | null> } | null = null;
  const ask = (after = 0): Promise<MicrosoftStatus | null> => {
    if (asking && asking.at >= after) return asking.done;
    if (asking) return asking.done.then(() => ask(after));
    const current = {
      at: Date.now(),
      done: read(AbortSignal.timeout(STATUS_TIMEOUT_MS))
        .catch(() => null)
        .finally(() => {
          if (asking === current) asking = null;
        }),
    };
    asking = current;
    return current.done;
  };
  return ask;
}

export type AskStatus = ReturnType<typeof createStatusAsker>;

/**
 * Solange Microsoft wartet, alle zwei Sekunden nach dem Stand fragen, nie zwei Abfragen gleichzeitig; `onDone`
 * bekommt das Ende
 */
export function watchStatus(
  ask: AskStatus,
  pending: () => Pending | null,
  onDone: (status: MicrosoftStatus) => void,
) {
  onSettled(() => {
    // let: Sperre zwischen zwei Takten desselben Zeitgebers
    let waiting = false;
    const timer = setInterval(async () => {
      if (!pending() || waiting) return;
      waiting = true;
      const next = await ask(pending()?.since);
      waiting = false;
      if (next && next.status !== "pending" && pending()) onDone(next);
    }, 2000);
    return () => clearInterval(timer);
  });
}

/**
 * Beim Anzeigen einmal nach dem Stand fragen: Wartet der Server noch (etwa nach einem Tabwechsel), erscheinen Code und
 * Link wieder, und `watchStatus` fragt weiter. Ein inzwischen verbundenes Konto zeigt schon das neu geladene Postfach.
 */
export function resumeStatus(
  ask: AskStatus,
  pending: () => Pending | null,
  setPending: (p: Pending) => void,
) {
  onSettled(() => {
    void ask().then((status) => {
      // Hat inzwischen ein eigenes Verbinden begonnen, gilt dessen Code, nicht die späte Antwort
      if (pending()) return;
      if (status?.status === "pending" && status.userCode && status.verificationUri)
        setPending({
          userCode: status.userCode,
          verificationUri: status.verificationUri,
          since: 0,
        });
    });
  });
}
