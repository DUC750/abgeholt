/**
 * Auswahl des Rezepts beim Anlegen eines Kontos (#204): Suche über einer Liste, nichts vorausgewählt. Die Liste ist
 * ein natives <select size>, damit Tastatur und Screenreader ohne eigene Logik funktionieren. Beim Bearbeiten steht
 * das Rezept fest und gesperrt da.
 */
import { createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import type { Recipe } from "../api.ts";
import { matches } from "../catalog.ts";
import { Input } from "../components/input.tsx";
import { Select } from "../components/select.tsx";
import { m } from "../paraglide/messages.js";

/** Passt das Rezept zur Portal-Suche? Name, Kennung und Adressen, ohne den Text der README */
const isPortal = (r: Recipe, query: string) =>
  matches({ id: r.id, name: r.name, readme: r.hosts.join(" ") }, query);

/**
 * Die offene Liste: am Handy 44 px je Portal; das gewählte bleibt auch ohne Fokus sichtbar (styles.css gibt jeder
 * Option die Flächenfarbe und verdeckt damit die Markierung des Browsers).
 */
const LIST = [
  "[&>select]:h-auto [&>select]:py-1 max-md:[&>select]:h-auto max-md:[&_option]:py-3.5",
  "[&_option:checked]:bg-foreground [&_option:checked]:text-background",
].join(" ");

export const RecipePicker = (props: {
  /** Nach Namen sortiert */
  recipes: Recipe[];
  value: string;
  locked: boolean;
  onChange: (id: string) => void;
}) => {
  const [query, setQuery] = createSignal("");
  const found = () => props.recipes.filter((r) => isPortal(r, query()));
  const id = createUniqueId();
  // Ein aus dem Katalog vorgemerktes Rezept steht sichtbar in der Liste, nicht außerhalb des Ausschnitts
  onSettled(() => {
    document
      .querySelector(`#${CSS.escape(id)} option:checked`)
      ?.scrollIntoView({ block: "nearest" });
  });
  const search = (next: string) => {
    setQuery(next);
    // Was die Suche ausblendet, bleibt nicht unsichtbar gewählt
    const chosen = props.recipes.find((r) => r.id === props.value);
    if (chosen && !isPortal(chosen, next)) props.onChange("");
  };
  return (
    <div id={id} class="flex flex-col gap-2">
      <Show when={!props.locked}>
        <Input
          label={m.portal_search()}
          type="search"
          autocomplete="off"
          spellcheck="false"
          onInput={(e) => search(e.currentTarget.value)}
          // Enter schickt sonst das halb ausgefüllte Formular ab
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
        />
      </Show>
      <Select
        label={m.field_recipe()}
        name="recipeId"
        required
        size={props.locked ? undefined : 6}
        // Als offene Liste ohne den Pfeil, den styles.css jedem Auswahlfeld gibt
        data-custom-select={props.locked ? undefined : true}
        class={props.locked ? undefined : LIST}
        disabled={props.locked}
        onChange={(e) => props.onChange(e.currentTarget.value)}
      >
        <For each={found()}>
          {(r) => (
            <option value={r.id} selected={r.id === props.value}>
              {r.name} ({r.kind === "api" ? m.kind_api() : m.kind_browser()})
            </option>
          )}
        </For>
      </Select>
      <p role="status" class="text-muted-foreground empty:sr-only">
        {found().length === 0 && query().trim() ? m.portal_none({ query: query().trim() }) : ""}
      </p>
    </div>
  );
};
