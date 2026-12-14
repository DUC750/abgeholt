/**
 * Welche Konten ein Ziel bekommt (#64), Bausteine für die Kontenliste, die Dialoge der Ziele und die Seite
 * Weitergabe. Die Auswahl eines Ziels ist „all“ (alle Konten, auch künftige) oder eine Liste von Kennungen; der Haken
 * oben je Ziel hat drei Zustände: voll = alle, Strich = einige, leer = keins.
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

/** Kurz, für Fußzeile und Handy: „alle Konten“, „2 Konten“, „kein Konto“ */
export const selectionCount = (s: Selection) =>
  s === "all"
    ? m.target_accounts_all_accounts()
    : s.length === 0
      ? m.target_accounts_none()
      : m.target_accounts_count({ count: s.length });

/** Lang, für die Seite Weitergabe und den Dialog: „alle Konten“, die Namen oder „Kein Konto ausgewählt“ */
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
  /** Name für Screenreader, wenn der sichtbare Text allein nicht reicht */
  label?: string;
  disabled?: boolean;
  onToggle: (event: MouseEvent) => void;
  /** Klassen der umgebenden Beschriftung; der sichtbare Text steht in children */
  class?: string;
  children?: JSX.Element;
}) => (
  <label class={props.class ?? "flex items-center gap-1.5"}>
    <input
      type="checkbox"
      class="size-4 shrink-0 accent-primary max-md:size-5"
      aria-label={props.label}
      checked={props.state === "all"}
      prop:indeterminate={props.state === "some"}
      disabled={props.disabled}
      onClick={(event) => props.onToggle(event)}
    />
    {props.children}
  </label>
);

/** Legende über der Kontenliste, solange es Ziele gibt */
export const SelectionLegend = () => (
  // inert statt disabled: die Kästchen sehen aus wie die echten Haken, lassen sich aber nicht bedienen
  <ul
    class="flex flex-wrap gap-x-5 gap-y-1 text-meta text-muted-foreground"
    aria-hidden="true"
    inert
  >
    <For
      each={
        [
          ["all", m.target_accounts_legend_all()],
          ["some", m.target_accounts_legend_some()],
          ["none", m.target_accounts_legend_none()],
        ] as const
      }
    >
      {(entry) => (
        <li>
          <TriCheckbox state={entry[0]} onToggle={(e) => e.preventDefault()}>
            {entry[1]}
          </TriCheckbox>
        </li>
      )}
    </For>
  </ul>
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

/** „Ziel bearbeiten“: die Auswahl nur ansehen, geändert wird sie in der Kontenliste */
export const AccountsSummary = (props: { selection: Selection }) => {
  const accounts = createMemo(() => api.accounts());
  return (
    <div class="flex flex-col gap-1">
      <span class="font-medium">{m.target_accounts_field()}</span>
      <LoadingArea repeat>
        <p>
          {selectionNames(props.selection, accounts())}{" "}
          <a href="#accounts" class="text-muted-foreground underline underline-offset-4">
            {m.target_accounts_change()}
          </a>
        </p>
      </LoadingArea>
    </div>
  );
};
