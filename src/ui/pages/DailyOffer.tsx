/**
 * Angebot nach dem ersten erfolgreichen Abruf des ersten Kontos (#204): täglich alle Konten abrufen. Erst jetzt, weil
 * das Einschalten sofort nachholt (service/schedule.ts) und vor der Anmeldung nur „Anmeldung nötig“ brächte. Nichts
 * ist vorab eingeschaltet; „Nicht jetzt“ merkt sich der Browser. Wer ihn schon einmal laufen ließ und ausgeschaltet hat,
 * wird nicht wieder gefragt. Ebenso kein Angebot, solange etwas nicht lesbar ist (secret.key): Der Abruf scheiterte
 * sofort, und das Einschalten überschriebe den gespeicherten Zeitplan.
 */
import { createMemo, createSignal, Errored, Loading, Show } from "solid-js";
import { type Account, api } from "../api.ts";
import { Button } from "../components/button.tsx";
import { m } from "../paraglide/messages.js";
import { accountRowId } from "./AccountList.tsx";
import { type createAction, Panel } from "./Shared.tsx";

const DISMISSED = "abgeholt:daily-offer";

type Props = {
  accounts: Account[];
  action: ReturnType<typeof createAction>;
  onNotice: (text: string | null) => void;
};

export const DailyOffer = (props: Props) => {
  /** Das einzige Konto, sobald sein letzter Abruf geklappt hat und es weiter abrufen kann */
  const first = () => {
    const [a, second] = props.accounts;
    const ready = a?.lastRun?.status === "ok" && !a.secretsUnreadable && !a.sessionUnreadable;
    return ready && !second ? a : null;
  };
  return (
    <Show when={first()}>
      {(a) => <Offer accountId={a().id} action={props.action} onNotice={props.onNotice} />}
    </Show>
  );
};

const Offer = (props: Omit<Props, "accounts"> & { accountId: string }) => {
  const plan = createMemo(() => api.schedule());
  const [done, setDone] = createSignal(localStorage.getItem(DISMISSED) !== null);
  // Mit der Antwort verschwindet der gedrückte Knopf: Der Fokus geht auf die Zeile des Kontos
  const close = () => {
    document.getElementById(accountRowId(props.accountId))?.focus();
    setDone(true);
  };
  const accept = async (time: string) => {
    props.onNotice(null);
    if (!(await props.action.run(() => api.saveSchedule(true, time)))) return;
    props.onNotice(m.daily_offer_done({ time }));
    close();
  };
  return (
    // Ein Angebot, keine Aufgabe: Lässt sich der Zeitplan nicht laden, fehlt es einfach
    <Errored fallback={null}>
      <Loading fallback={null}>
        <Show when={!plan().enabled && !plan().lastRun && !plan().unreadable && !done()}>
          <Panel class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p class="min-w-0 max-w-2xl">{m.daily_offer_text()}</p>
            <div class="flex flex-wrap gap-2">
              <Button
                variant="outline"
                locked={props.action.running()}
                onClick={() => void accept(plan().time)}
              >
                {m.daily_offer_accept({ time: plan().time })}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  localStorage.setItem(DISMISSED, "1");
                  close();
                }}
              >
                {m.daily_offer_later()}
              </Button>
            </div>
          </Panel>
        </Show>
      </Loading>
    </Errored>
  );
};
