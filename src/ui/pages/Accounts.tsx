import { Plus, RefreshCw } from "lucide";
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onSettled,
  refresh,
  Show,
} from "solid-js";
import { type Account, api } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { takePendingRecipe } from "../navigation.ts";
import { overview, refreshOverview } from "../overview.ts";
import { m } from "../paraglide/messages.js";
import { CodeDialog, RunLog } from "./AccountDialogs.tsx";
import { AccountForm } from "./AccountForm.tsx";
import { AccountList, accountRowId, isBusy, type Step } from "./AccountList.tsx";
import { createTargetSelection, MobileAllTargets, SelectionError } from "./AccountTargets.tsx";
import {
  createAction,
  Empty,
  ErrorMessage,
  LoadingArea,
  LoadingText,
  PageHeader,
  StatusMessage,
} from "./Shared.tsx";
import { SelectionLegend } from "./TargetAccounts.tsx";

export const Accounts = () => {
  const recipes = createMemo(() => api.recipes());
  const accounts = createMemo(() => api.accounts());
  const targets = createMemo(() => api.webhooks().then((r) => r.data));
  // Ein Haken an einem Ziel kann die Frage nach dem ersten Abruf (#84) erscheinen oder verschwinden lassen
  const selection = createTargetSelection(() => {
    refresh(targets);
    refresh(accounts);
    void refreshOverview();
  });
  const [form, setForm] = createSignal<{
    account: Account | null;
    recipeId?: string;
  } | null>(null);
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
      .then(afterAction);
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
      <PageHeader
        title={m.accounts_title()}
        description={m.accounts_intro()}
        actions={
          <>
            <Button
              variant="outline"
              disabled={allAction.running() || overview().fetchingAll}
              onClick={fetchAll}
            >
              <Icon icon={RefreshCw} class={overview().fetchingAll ? "animate-spin" : undefined} />
              {overview().fetchingAll ? m.fetch_all_running() : m.fetch_all()}
            </Button>
            <Button onClick={() => setForm({ account: null })}>
              <Icon icon={Plus} />
              {m.account_add()}
            </Button>
          </>
        }
      />
      <ErrorMessage text={stepAction.error() ?? allAction.error()} />
      <StatusMessage text={notice()} />
      <LoadingArea fallback={<LoadingText />}>
        <SelectionError selection={selection} />
        <Show when={accounts().length > 0} fallback={<Empty>{m.accounts_empty()}</Empty>}>
          <Show when={targets().length > 0}>
            <SelectionLegend />
            <MobileAllTargets targets={targets()} selection={selection} />
          </Show>
          <AccountList
            accounts={accounts}
            recipes={recipes().data}
            targets={targets()}
            selection={selection}
            locked={stepAction.running()}
            onStep={runStep}
            onShowLog={setDetails}
            onEdit={(account) => setForm({ account })}
            onRelease={release}
          />
        </Show>
        <selection.Confirm />
        <CodePrompt
          accounts={accounts()}
          postponed={postponed()}
          onPostpone={(id) => setPostponed((s) => new Set([...s, id]))}
          onAnswered={afterAction}
        />
        <Show when={form()}>
          {(f) => (
            <AccountForm
              recipes={recipes().data}
              account={f().account}
              recipeId={f().recipeId}
              onDone={() => {
                setForm(null);
                refresh(accounts);
                // Ein neues oder gelöschtes Konto ändert, was „Ziel bekommt“ zeigt
                refresh(targets);
                void refreshOverview();
              }}
            />
          )}
        </Show>
      </LoadingArea>
      <Show when={details()}>
        {(account) => <RunLog account={account()} onClose={() => setDetails(null)} />}
      </Show>
    </>
  );
};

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
 * Solange ein Abruf läuft, auf dich wartet, das Login-Fenster offen ist oder „Alle abrufen“ läuft: jede Sekunde
 * nachfragen. `start()` schaltet das sofort ein, etwa direkt nach „Abrufen“.
 */
function watchAccounts(accounts: Accessor<Account[]>, reload: () => void) {
  let active = false;
  createEffect(
    () => accounts(),
    (list) => {
      active = list.some(isBusy);
    },
  );
  onSettled(() => {
    const timer = setInterval(() => {
      if (active || overview().fetchingAll) reload();
    }, 1000);
    return () => clearInterval(timer);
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
