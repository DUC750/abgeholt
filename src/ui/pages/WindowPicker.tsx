/**
 * Einstellungen › Darstellung: ob sich die Oberfläche als eigenes Fenster (App-Modus) oder als Tab im Browser öffnet.
 * Nur in der App auf dem Rechner; als Server öffnet Abgeholt keine Oberfläche. Speichert gleich bei der Auswahl.
 */
import { createMemo, refresh, Show } from "solid-js";
import { api, type WindowSettings } from "../api.ts";
import { m } from "../paraglide/messages.js";
import { createAction, ErrorMessage, LoadingArea } from "./Shared.tsx";

const OPTIONS: { value: WindowSettings["open"]; name: () => string }[] = [
  { value: "app", name: m.open_app },
  { value: "browser", name: m.open_browser },
];

export const WindowPicker = () => {
  const setting = createMemo(() => api.windowSettings());
  const save = createAction();
  return (
    <LoadingArea>
      <Show when={setting().local}>
        <div class="flex flex-col gap-1.5">
          <ErrorMessage text={save.error()} />
          <label class="flex flex-col gap-1.5">
            <span class="font-medium">{m.open_label()}</span>
            <select
              class="h-9 w-full min-w-0 rounded-md border border-control-border bg-background px-3 max-md:h-11"
              disabled={save.running()}
              onChange={async (event) => {
                const value = event.currentTarget.value as WindowSettings["open"];
                if (await save.run(() => api.saveWindowSettings(value))) refresh(setting);
              }}
            >
              {OPTIONS.map((w) => (
                <option value={w.value} selected={setting().open === w.value}>
                  {w.name()}
                </option>
              ))}
            </select>
          </label>
          <p class="text-meta text-muted-foreground">{m.open_hint()}</p>
        </div>
      </Show>
    </LoadingArea>
  );
};
