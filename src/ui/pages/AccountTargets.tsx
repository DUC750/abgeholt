/**
 * Welches Konto an welches Ziel geht (#64), von beiden Seiten: „Geht an“ in der Kontenliste öffnet die Ziele eines
 * Kontos, „ändern“ unter Weitergabe die Konten eines Ziels. Ein Klick speichert sofort. Fielen dabei wartende oder
 * gescheiterte Zustellungen weg, fragt erst eine Rückfrage mit der Anzahl (der Server antwortet dann mit 409).
 */
import type { JSX } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { type Account, api, type Webhook } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { type Discard, discardText } from "../discard-text.ts";
import { m } from "../paraglide/messages.js";
import { afterAllClick, receives, triState } from "../target-selection.ts";
import { ConfirmDialog, createAction, ErrorMessage, StatusMessage } from "./Shared.tsx";
import { TriCheckbox } from "./TargetAccounts.tsx";

type Save = (discardOpen: boolean) => Promise<unknown>;

/** Die Rückfrage des Servers (409): wie viele Zustellungen wegfielen, davon wie viele von Rechnungen ohne Konto */
const discardOf = (error: unknown): Discard | null => {
  const e = error as { messageCode?: string; params?: { count?: number; withoutAccount?: number } };
  if (e?.messageCode !== "target_discards_open_deliveries") return null;
  return { count: e.params?.count ?? 0, withoutAccount: e.params?.withoutAccount ?? 0 };
};

/**
 * Speichern der Haken. Solange ein Klick gespeichert wird oder die Rückfrage offen ist, sind die Haken gesperrt:
 * schnelle Klicks hintereinander gehen so nicht durcheinander. Gesperrt bleibt es, bis der neue Stand geladen ist:
 * Der nächste Klick rechnet sonst mit den alten Haken.
 */
function createTargetSelection(onSaved: Data["onSaved"]) {
  // Scheitert nur das Neuladen, ist trotzdem gespeichert; den Ladefehler zeigt die Seite
  const reload = () => onSaved().catch(() => undefined);
  const action = createAction();
  const [saved, setSaved] = createSignal(false);
  const [confirm, setConfirm] = createSignal<{
    target: Webhook;
    discard: Discard;
    save: Save;
  } | null>(null);
  const run = (target: Webhook, save: Save) => {
    setSaved(false);
    void action.run(async () => {
      try {
        await save(false);
      } catch (error) {
        const discard = discardOf(error);
        if (discard === null) {
          await reload();
          throw error;
        }
        setConfirm({ target, discard, save });
        return;
      }
      await reload();
      setSaved(true);
    });
  };
  return {
    locked: () => action.running() || confirm() !== null,
    error: action.error,
    saved,
    /** Beim Öffnen eines Dialogs: die Rückmeldung des vorigen vergessen */
    reset: () => {
      setSaved(false);
      action.setError(null);
    },
    // Dieselben Regeln wie im Dialog (target-selection.ts). Ein einzelnes Konto geht als Paar-Aufruf an den Server,
    // der daraus mit derselben Regel die neue Auswahl macht: so bleibt der Klick atomar
    toggleAll: (target: Webhook) =>
      run(target, (discardOpen) =>
        api.updateWebhook(target.id, { accounts: afterAllClick(target.accounts), discardOpen }),
      ),
    toggleAccount: (target: Webhook, accountId: string) =>
      run(target, (discardOpen) =>
        api.setWebhookAccount(target.id, accountId, {
          selected: !receives(target.accounts, accountId),
          discardOpen,
        }),
      ),
    Confirm: () => (
      <Show when={confirm()}>
        {(c) => (
          <ConfirmDialog
            title={m.target_accounts_discard_title()}
            text={discardText(c().discard, c().target.name)}
            confirmLabel={m.target_accounts_discard_confirm()}
            onCancel={() => {
              setConfirm(null);
              // Nach einem Fehler beim Verwerfen kann sich etwas geändert haben (etwa das Ziel gelöscht)
              void reload();
            }}
            onConfirm={async () => {
              // Schlägt es fehl, bleibt die Rückfrage offen und zeigt den Fehler (ConfirmDialog)
              await c().save(true);
              await reload();
              setConfirm(null);
              setSaved(true);
            }}
          />
        )}
      </Show>
    ),
  };
}

type TargetSelection = ReturnType<typeof createTargetSelection>;

/** Rahmen beider Dialoge: Hinweis, Haken, Rückmeldung; jeder Klick ist schon gespeichert, darum nur „Schließen“ */
const SelectionDialog = (props: {
  title: string;
  hint: string;
  selection: TargetSelection;
  onClose: () => void;
  children: JSX.Element;
}) => (
  <Dialog
    open
    title={props.title}
    onClose={props.onClose}
    actions={
      <Button variant="outline" onClick={props.onClose}>
        {m.close()}
      </Button>
    }
  >
    <div class="flex flex-col gap-3">
      <p class="text-muted-foreground">{props.hint}</p>
      <ErrorMessage text={props.selection.error()} />
      <div class="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border">
        {props.children}
      </div>
      <StatusMessage text={props.selection.saved() ? m.selection_saved() : null} />
    </div>
  </Dialog>
);

const ROW = "flex min-h-9 items-center gap-2 px-3 max-md:min-h-11";

/** Die Ziele eines Kontos, je Ziel ein Haken */
const AccountTargetsDialog = (props: {
  account: Account;
  targets: Webhook[];
  selection: TargetSelection;
  onClose: () => void;
}) => (
  <SelectionDialog
    title={m.account_targets_title({ account: props.account.name })}
    hint={m.account_targets_hint()}
    selection={props.selection}
    onClose={props.onClose}
  >
    <For each={props.targets} keyed={(t) => t.id}>
      {(t) => (
        <TriCheckbox
          state={receives(t().accounts, props.account.id) ? "all" : "none"}
          class={ROW}
          locked={props.selection.locked()}
          onToggle={(e) => {
            e.preventDefault();
            props.selection.toggleAccount(t(), props.account.id);
          }}
        >
          <span class="min-w-0 flex-1 truncate">{t().name}</span>
          <Show when={!t().enabled}>
            <span class="text-meta text-muted-foreground">{m.target_off()}</span>
          </Show>
        </TriCheckbox>
      )}
    </For>
  </SelectionDialog>
);

/** Die Konten eines Ziels: der Haken „alle“ mit drei Zuständen und je Konto ein Haken */
const TargetAccountsDialog = (props: {
  target: Webhook;
  accounts: Account[];
  selection: TargetSelection;
  onClose: () => void;
}) => (
  <SelectionDialog
    title={m.target_accounts_dialog_title({ target: props.target.name })}
    hint={m.target_accounts_dialog_hint()}
    selection={props.selection}
    onClose={props.onClose}
  >
    <TriCheckbox
      state={triState(props.target.accounts)}
      class={ROW}
      locked={props.selection.locked()}
      onToggle={(e) => {
        e.preventDefault();
        props.selection.toggleAll(props.target);
      }}
    >
      {m.target_accounts_field_all()}
    </TriCheckbox>
    <For each={props.accounts} keyed={(a) => a.id}>
      {(a) => (
        <TriCheckbox
          state={receives(props.target.accounts, a().id) ? "all" : "none"}
          class={`${ROW} ps-9`}
          locked={props.selection.locked()}
          onToggle={(e) => {
            e.preventDefault();
            props.selection.toggleAccount(props.target, a().id);
          }}
        >
          <span class="min-w-0 truncate">{a().name}</span>
        </TriCheckbox>
      )}
    </For>
  </SelectionDialog>
);

type Data = {
  accounts: () => Account[];
  targets: () => Webhook[];
  /** Lädt neu; fertig, wenn der neue Stand da ist */
  onSaved: () => Promise<unknown>;
};

/** Offen ist eine Kennung, damit der Dialog nach jedem Haken den neuen Stand zeigt */
function createSelectionDialog(
  data: Data,
  entries: () => { id: string }[],
  Content: (props: { id: string; selection: TargetSelection; onClose: () => void }) => JSX.Element,
) {
  const selection = createTargetSelection(data.onSaved);
  const [openId, setOpenId] = createSignal<string | null>(null);
  const close = () => {
    // Was im Dialog schon zu lesen war, muss nicht noch auf die Seite; ein laufendes Speichern meldet sich dort
    if (!selection.locked()) selection.reset();
    setOpenId(null);
  };
  return {
    open: (id: string) => {
      selection.reset();
      setOpenId(id);
    },
    /** Für die Seite: ein Fehler, den kein Dialog zeigt (schon geschlossen, oder sein Eintrag anderswo gelöscht) */
    error: () => {
      const error = selection.error();
      return error !== null && entries().some((e) => e.id === openId()) ? null : error;
    },
    Dialogs: () => (
      <>
        <Show when={openId()}>
          {(id) => <Content id={id()} selection={selection} onClose={close} />}
        </Show>
        <selection.Confirm />
      </>
    ),
  };
}

/** Die Ziele eines Kontos zum Öffnen */
export const createAccountTargets = (data: Data) =>
  createSelectionDialog(data, data.accounts, (props) => (
    <Show when={data.accounts().find((a) => a.id === props.id)}>
      {(account) => (
        <AccountTargetsDialog
          account={account()}
          targets={data.targets()}
          selection={props.selection}
          onClose={props.onClose}
        />
      )}
    </Show>
  ));

/** Die Konten eines Ziels zum Öffnen */
export const createTargetAccounts = (data: Data) =>
  createSelectionDialog(data, data.targets, (props) => (
    <Show when={data.targets().find((t) => t.id === props.id)}>
      {(target) => (
        <TargetAccountsDialog
          target={target()}
          accounts={data.accounts()}
          selection={props.selection}
          onClose={props.onClose}
        />
      )}
    </Show>
  ));
