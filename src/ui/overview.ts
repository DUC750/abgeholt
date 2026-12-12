/**
 * Was Aufmerksamkeit braucht, für die Punkte an der Navigation: Konten mit „Anmeldung nötig“, „wartet auf dich“,
 * Fehler oder offener Frage nach dem ersten Abruf (#84), gescheiterte Zustellungen, ob „Alle abrufen“ läuft. Ein
 * einfaches Signal statt eines async Memo, damit die Navigation nie auf das Laden wartet.
 */
import { createSignal } from "solid-js";
import { api } from "./api.ts";

type Overview = Awaited<ReturnType<typeof api.overview>>;

const [overview, setOverview] = createSignal<Overview>({
  accountsNeedingAttention: 0,
  failedDeliveries: 0,
  fetchingAll: false,
});

export { overview };

/** Neu fragen, etwa nach einer Aktion; ein Fehler lässt den letzten Stand stehen */
export const refreshOverview = () =>
  api.overview().then(setOverview, () => {
    // Server kurz weg: der letzte Stand bleibt, die nächste Runde fragt wieder
  });

/** Alle 10 Sekunden nachfragen; gibt die Funktion zum Aufhören zurück */
export const watchOverview = () => {
  void refreshOverview();
  const timer = setInterval(refreshOverview, 10_000);
  return () => clearInterval(timer);
};
