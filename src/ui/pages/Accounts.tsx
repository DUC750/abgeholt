import { Plus, RefreshCw } from "lucide";
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  Errored,
  Loading,
  onSettled,
  refresh,
  Show,
} from "solid-js";
import { accountOrder } from "../account-order.ts";
import { type Account, api, type Recipe } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { takePendingRecipe } from "../navigation.ts";
import { overview, refreshOverview } from "../overview.ts";
import { m } from "../paraglide/messages.js";
import { CodeDialog, RunLog } from "./AccountDialogs.tsx";
import { AccountForm } from "./AccountForm.tsx";
import { AccountList, accountRowId, isBusy, type Step } from "./AccountList.tsx";
import { AccountsEmpty } from "./AccountsEmpty.tsx";
import { createAccountTargets } from "./AccountTargets.tsx";
import { DailyOffer } from "./DailyOffer.tsx";
import {
  createAction,
  ErrorMessage,
  LoadingArea,
  LoadingText,
  PageHeader,
  StatusMessage,
} from "./Shared.tsx";

type AccountFormState = { account: Account | null; recipeId?: string };

export const Accounts = () => {
  const recipes = createMemo(() => api.recipes());
  const accounts = createMemo<Account[]>(keepOnError(api.accounts));
  const order = createMemo<string[]>((previous) => accountOrder(accounts(), previous));
  const sorted = () => order().flatMap((id) => accounts().find((a) => a.id === id) ?? []);
  const targets = createMemo(() => api.webhooks().then((r) => r.data));
  // Ein Haken an einem Ziel kann die Frage nach dem ersten Abruf (#84) erscheinen oder verschwinden lassen
  const accountTargets = createAccountTargets({
    accounts,
    targets,
    onSaved: () => {
      void refreshOverview();
      return Promise.all([refresh(targets), refresh(accounts)]);
    },
  });
  const [form, setForm] = createSignal<AccountFormState | null>(null);
  // Erst nach dem Aufbau: Das Abholen schreibt ein Signal, im Komponentenrumpf wirft das (Entwicklungsmodus)
  onSettled(() => {
    const recipeId = takePendingRecipe();
    if (recipeId) setForm({ account: null, recipeId });
  });
  const [details, setDetails] = createSignal<Account | null>(null);
  const [postponed, setPostponed] = createSignal<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = createSignal<string | null>(null);
  const stepAction = createAction();
  const allAction = createAction();

  const polling = watchAccounts(accounts, () => refresh(accounts));
  const afterAction = () => {
    polling.start();
    refresh(accounts);
    void refreshOverview();
  };

  const runStep = (a: Account, step: Step) => {
    setNotice(null);
    if (step === "code") {
      const id = a.lastRun?.prompt?.id;
      setPostponed((s) => new Set([...s].filter((x) => x !== id)));
      return;
    }
    void stepAction
      .run(() => (step === "login" ? api.startLogin(a.id) : api.startRun(a.id)))
      .then((ok) => {
        if (ok && step !== "login") setNotice(m.fetch_started({ name: a.name }));
        afterAction();
      });
  };

  const release = answerQuestion(stepAction, setNotice, () => {
    afterAction();
    refresh(targets);
  });

  const fetchAll = () =>
    allAction.run(async () => {
      const { queued } = await api.startAll();
      setNotice(m.fetch_all_queued({ count: queued }));
      await refreshOverview();
      afterAction();
    });

  return (
    <>
      <AccountsHeader
        locked={allAction.running()}
        hasAccounts={accounts().length > 0}
        onFetchAll={fetchAll}
        onAdd={() => setForm({ account: null })}
      />
      <ErrorMessage text={stepAction.error() ?? allAction.error() ?? accountTargets.error()} />
      <StatusMessage text={notice()} reserve />
      <LoadingArea fallback={<LoadingText />}>
        <Show when={accounts().length > 0} fallback={<AccountsEmpty />}>
          <AccountList
            accounts={sorted}
            recipes={recipes().data}
            targets={targets()}
            locked={stepAction.running()}
            onStep={runStep}
            onShowLog={setDetails}
            onEdit={(account) => setForm({ account })}
            onEditTargets={(account) => accountTargets.open(account.id)}
            onRelease={release}
          />
        </Show>
        <DailyOffer accounts={accounts()} action={stepAction} onNotice={setNotice} />
        <accountTargets.Dialogs />
        <CodePrompt
          accounts={accounts()}
          postponed={postponed()}
          onPostpone={(id) => setPostponed((s) => new Set([...s, id]))}
          onAnswered={afterAction}
        />
        <FormDialog
          form={form()}
          recipes={recipes().data}
          onDone={() => {
            setForm(null);
            refresh(accounts);
            // Ein neues oder gelöschtes Konto ändert die Auswahl der Ziele
            refresh(targets);
            void refreshOverview();
          }}
        />
      </LoadingArea>
      <Show when={details()}>
        {(account) => <RunLog account={account()} onClose={() => setDetails(null)} />}
      </Show>
    </>
  );
};

/** „Konto anlegen“ oder „Konto bearbeiten“, solange eins offen ist */
const FormDialog = (props: {
  form: AccountFormState | null;
  recipes: Recipe[];
  onDone: () => void;
}) => (
  <Show when={props.form}>
    {(f) => (
      <AccountForm
        recipes={props.recipes}
        account={f().account}
        recipeId={f().recipeId}
        onDone={props.onDone}
      />
    )}
  </Show>
);

const AccountsHeader = (props: {
  locked: boolean;
  hasAccounts: boolean;
  onFetchAll: () => void;
  onAdd: () => void;
}) => (
  <PageHeader
    title={m.accounts_title()}
    description={m.accounts_intro()}
    actions={
      <>
        {/* Ohne Konto gibt es nichts abzurufen. Die Konten laden eigenständig, der Kopf steht sofort */}
        <Errored fallback={null}>
          <Loading fallback={null}>
            <Show when={props.hasAccounts}>
              <Button
                variant="outline"
                class="min-w-40"
                locked={props.locked || overview().fetchingAll}
                onClick={props.onFetchAll}
              >
                <Icon
                  icon={RefreshCw}
                  class={overview().fetchingAll ? "animate-spin" : undefined}
                />
                {overview().fetchingAll ? m.fetch_all_running() : m.fetch_all()}
              </Button>
            </Show>
          </Loading>
        </Errored>
        <Button onClick={props.onAdd}>
          <Icon icon={Plus} />
          {m.account_add()}
        </Button>
      </>
    }
  />
);

/**
 * Antwort auf die Frage eines neuen Kontos (#84). Die Fläche verschwindet samt dem gedrückten Knopf: Der Fokus geht
 * auf die Zeile des Kontos, die Rückmeldung in die Live-Region (ein Fehler in die Fehlermeldung darüber).
 */
function answerQuestion(
  action: ReturnType<typeof createAction>,
  setNotice: (text: string | null) => void,
  done: () => void,
) {
  return (a: Account, send: boolean) => {
    setNotice(null);
    // Die Zahl der Ziele kommt aus der Antwort, nicht aus der angezeigten (vielleicht veralteten) Frage
    let count = 0;
    void action
      .run(async () => {
        count = (await api.releaseAccount(a.id, send)).targets.length;
      })
      .then((ok) => {
        // Auch nach einem Fehler neu laden: Bei 409 wurde die Frage anderswo beantwortet und verschwindet; die
        // Meldung bleibt stehen
        if (ok)
          setNotice(send ? m.held_sent({ name: a.name, count }) : m.held_kept({ name: a.name }));
        document.getElementById(accountRowId(a.id))?.focus();
        done();
      });
  };
}

/**
 * Scheitert ein Nachladen, bleibt der letzte Stand: Sonst nähme die Fehlergrenze die Seite samt offenen Dialogen und
 * Eingaben weg. Nur das erste Laden zeigt den Fehler.
 */
function keepOnError<T>(load: () => Promise<T>) {
  return (previous: T | undefined) =>
    load().catch((error: unknown) => {
      if (previous === undefined) throw error;
      return previous;
    });
}

/** So oft fragt die offene Liste ohne laufenden Abruf nach: Zeitplan, API und MCP starten auch von sich aus */
const IDLE_POLL_MS = 5000;

/**
 * Solange ein Abruf läuft, auf dich wartet, das Login-Fenster offen ist oder „Alle abrufen“ läuft: jede Sekunde
 * nachfragen, sonst alle paar Sekunden. `start()` schaltet das schnelle sofort ein, etwa direkt nach „Abrufen“.
 */
function watchAccounts(accounts: Accessor<Account[]>, reload: () => void) {
  let active = false;
  createEffect(
    () => accounts(),
    (list) => {
      active = list.some(isBusy);
    },
  );
  const busy = () => active || overview().fetchingAll;
  onSettled(() => {
    const fast = setInterval(() => {
      if (busy()) reload();
    }, 1000);
    const idle = setInterval(() => {
      if (!busy()) reload();
    }, IDLE_POLL_MS);
    return () => {
      clearInterval(fast);
      clearInterval(idle);
    };
  });
  return {
    start: () => {
      active = true;
    },
  };
}

/** Die offene Code-Frage als Dialog; ihre ID hält den Dialog stabil, während die Liste neu lädt */
const CodePrompt = (props: {
  accounts: Account[];
  postponed: ReadonlySet<string>;
  onPostpone: (promptId: string) => void;
  onAnswered: () => void;
}) => {
  const openPrompt = createMemo(() => {
    const a = props.accounts.find(
      (x) =>
        x.lastRun?.status === "waiting" &&
        x.lastRun.prompt &&
        !props.postponed.has(x.lastRun.prompt.id),
    );
    return a?.lastRun?.prompt ? `${a.id} ${a.lastRun.id} ${a.lastRun.prompt.id}` : null;
  });
  return (
    <Show when={openPrompt()} keyed>
      {(key) => {
        const [accountId = "", runId = "", promptId = ""] = key.split(" ");
        const a = props.accounts.find((x) => x.id === accountId);
        return (
          <CodeDialog
            name={a?.name ?? ""}
            runId={runId}
            promptId={promptId}
            label={a?.lastRun?.prompt?.label ?? null}
            onLater={() => props.onPostpone(promptId)}
            onDone={() => {
              props.onPostpone(promptId);
              props.onAnswered();
            }}
          />
        );
      }}
    </Show>
  );
};
