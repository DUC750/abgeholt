/** Hell, dunkel oder System als drei Knöpfe, wie in Soll; unter Einstellungen */
import { Monitor, Moon, Sun } from "lucide";
import { For } from "solid-js";
import { cn } from "./components/cn.ts";
import { Icon } from "./components/icon.tsx";
import { m } from "./paraglide/messages.js";
import { chooseTheme, THEMES, type Theme, theme } from "./theme.ts";

const NAMES: Record<Theme, () => string> = {
  system: m.theme_system,
  light: m.theme_light,
  dark: m.theme_dark,
};
const ICONS = { system: Monitor, light: Sun, dark: Moon } as const;

export const ThemePicker = (props: { class?: string }) => (
  <fieldset
    aria-label={m.theme_label()}
    class={cn(
      "grid grid-cols-3 gap-0.5 rounded-md border border-border bg-background p-0.5",
      props.class,
    )}
  >
    <For each={THEMES}>
      {(value) => (
        <button
          type="button"
          aria-pressed={theme() === value ? "true" : "false"}
          aria-label={NAMES[value]()}
          title={NAMES[value]()}
          class={cn(
            "flex h-7 items-center justify-center rounded-sm transition-colors focus-visible:outline-2 focus-visible:outline-foreground max-md:h-10",
            theme() === value
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
          onClick={() => chooseTheme(value)}
        >
          <Icon icon={ICONS[value]} size={15} />
        </button>
      )}
    </For>
  </fieldset>
);
