/**
 * Welche Konten ein Ziel bekommt (#64), Bausteine für die Dialoge der Ziele und die Seite Weitergabe. Die Auswahl
 * eines Ziels ist „all“ (alle Konten, auch künftige) oder eine Liste von Kennungen; der Haken oben je Ziel hat drei
 * Zustände: voll = alle, Strich = einige, leer = keins.
 */
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";
import { type Account, api } from "../api.ts";
import { m } from "../paraglide/messages.js";
import {
  afterAccountClick,
  afterAllClick,
  receives,
  type Selection,
  type Tri,
  triState,
} from "../target-selection.ts";
import { LoadingArea } from "./Shared.tsx";

/** Für die Seite Weitergabe und den Dialog: „alle Konten“, die Namen oder „Kein Konto ausgewählt“ */
export const selectionNames = (s: Selection, accounts: Account[]) => {
  if (s === "all") return m.target_accounts_all_accounts();
  if (s.length === 0) return m.target_accounts_none_selected();
  return accounts
    .filter((a) => s.includes(a.id))
    .map((a) => a.name)
    .join(", ");
};

/**
 * Kästchen mit drei Zuständen; der Strich ist das native `indeterminate` (Screenreader sagen „teilweise“). Wird
 * der Zustand vom Server gesetzt, ruft `onToggle` preventDefault auf: dann bleibt das Kästchen, bis die Antwort da ist,
 * und nach einer abgebrochenen Rückfrage, wie es war.
 */
export const TriCheckbox = (props: {
  state: Tri;
  /** Gesperrt, solange ein Klick gespeichert wird; anders als disabled bleibt der Tastaturfokus auf dem Haken */
  locked?: boolean;
  onToggle: (event: MouseEvent) => void;
  /** Klassen der umgebenden Beschriftung; der sichtbare Text steht in children */
  class?: string;
  children?: JSX.Element;
}) => (
  <label class={props.class ?? "flex items-center gap-1.5"}>
    <input
      type="checkbox"
      class="size-4 shrink-0 accent-primary aria-disabled:opacity-50 max-md:size-5"
      checked={props.state === "all"}
      prop:indeterminate={props.state === "some"}
      aria-disabled={props.locked ? "true" : undefined}
      onClick={(event) => {
        if (props.locked) event.preventDefault();
        else props.onToggle(event);
      }}
    />
    {props.children}
  </label>
);

/**
 * Feld „Konten“ im Dialog „Ziel hinzufügen“: Haken „alle“ (Vorgabe voll) und je Konto ein Haken. Der Zustand liegt
 * hier; `selection()` gibt ihn zum Speichern, null heißt: nichts angehakt, nicht speichern.
 */
export function createAccountsField() {
  const [selection, setSelection] = createSignal<Selection>("all");
  return {
    selection: () => (triState(selection()) === "none" ? null : selection()),
    Field: () => <AccountsField selection={selection()} onChange={setSelection} />,
  };
}

/** `onChange` bekommt eine Funktion des vorigen Stands: schnelle Klicks hintereinander gehen so nicht verloren */
const AccountsField = (props: {
  selection: Selection;
  onChange: (next: (s: Selection) => Selection) => void;
}) => {
  const accounts = createMemo(() => api.accounts());
  const ids = () => accounts().map((a) => a.id);
  return (
    <fieldset class="flex flex-col gap-1">
      <legend class="mb-1 font-medium">{m.target_accounts_field()}</legend>
      <LoadingArea repeat>
        <div class="flex flex-col overflow-hidden rounded-lg border border-border">
          <TriCheckbox
            state={triState(props.selection)}
            class="flex min-h-9 items-center gap-2 px-3 max-md:min-h-11"
            onToggle={() => props.onChange(afterAllClick)}
          >
            {m.target_accounts_field_all()}
          </TriCheckbox>
          <For each={accounts()} keyed={(a) => a.id}>
            {(a) => (
              <label class="flex min-h-9 items-center gap-2 border-t border-border px-3 ps-9 max-md:min-h-11">
                <input
                  type="checkbox"
                  class="size-4 accent-primary max-md:size-5"
                  checked={receives(props.selection, a().id)}
                  onChange={() => props.onChange((s) => afterAccountClick(s, a().id, ids()))}
                />
                {a().name}
              </label>
            )}
          </For>
        </div>
        <p class="text-meta text-muted-foreground">
          {accounts().length === 0
            ? m.target_accounts_no_accounts()
            : m.target_accounts_field_hint()}
        </p>
        <Show when={triState(props.selection) === "none"}>
          <p class="text-meta text-danger">{m.target_accounts_required()}</p>
        </Show>
      </LoadingArea>
    </fieldset>
  );
};

/** „Ziel bearbeiten“: die Auswahl nur ansehen; „ändern“ öffnet stattdessen die Haken des Ziels */
export const AccountsSummary = (props: { selection: Selection; onChange: () => void }) => {
  const accounts = createMemo(() => api.accounts());
  return (
    <div class="flex flex-col gap-1">
      <span class="font-medium">{m.target_accounts_field()}</span>
      <LoadingArea repeat>
        <p>
          {selectionNames(props.selection, accounts())}{" "}
          <button
            type="button"
            class="text-muted-foreground underline underline-offset-4 max-md:-my-2.5 max-md:min-h-11 max-md:min-w-11"
            onClick={props.onChange}
          >
            {m.target_accounts_change()}
          </button>
        </p>
      </LoadingArea>
    </div>
  );
};
