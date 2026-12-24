/** Häkchengruppe der Dokumentenarten in den Dialogen der Ziele. */
import { createUniqueId, For, untrack } from "solid-js";
import { documentKindOptions } from "./document-kinds.ts";
import { m } from "./paraglide/messages.js";
import { createRecipes } from "./recipes.ts";

/** Standard für neue Ziele und Vorlagen: nur Rechnungen */
export const DEFAULT_TARGET_KINDS = ["invoice"];

export const DocumentKindsField = (props: {
  selected: string[];
  onChange: (next: string[]) => void;
}) => {
  const hintId = createUniqueId();
  const recipes = createRecipes();
  // Einmalige Auswahl festhalten: Die Zeilen bleiben beim Häkchenwechsel stehen und behalten so den Fokus
  const baseline = untrack(() => [...props.selected]);
  const options = () => documentKindOptions(recipes(), baseline);
  const toggle = (id: string, checked: boolean) => {
    props.onChange(
      checked
        ? [...new Set([...props.selected, id])]
        : props.selected.filter((kind) => kind !== id),
    );
  };
  return (
    <fieldset class="flex flex-col gap-1" aria-describedby={hintId}>
      <legend class="mb-1 font-medium">{m.target_kinds_field()}</legend>
      <div class="flex flex-col overflow-hidden rounded-lg border border-border">
        <For each={options()} keyed={(option) => option.id}>
          {(option) => (
            <label class="flex min-h-9 items-center gap-2 border-b border-border px-3 last:border-b-0 max-md:min-h-11">
              <input
                type="checkbox"
                value={option().id}
                class="size-4 accent-primary max-md:size-5"
                checked={props.selected.includes(option().id)}
                onChange={(event) => toggle(option().id, event.currentTarget.checked)}
              />
              {option().label}
            </label>
          )}
        </For>
      </div>
      <p id={hintId} class="text-meta text-muted-foreground">
        {m.target_kinds_field_hint()}
      </p>
    </fieldset>
  );
};
