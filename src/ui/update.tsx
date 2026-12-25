/**
 * Hinweis auf eine neue Version (#204): in der Seitenleiste und unter „Über Abgeholt“, dort auch der Schalter. Ein
 * einfaches Signal wie in overview.ts, damit die Navigation nie auf das Laden wartet.
 */
import { createSignal, onSettled, Show } from "solid-js";
import { api, type UpdateStatus } from "./api.ts";
import { createAction, ErrorMessage } from "./pages/Shared.tsx";
import { m } from "./paraglide/messages.js";

const [status, setStatus] = createSignal<UpdateStatus | null>(null);

const refreshUpdate = () =>
  api.updateStatus().then(setStatus, () => {
    // Server kurz weg: der letzte Stand bleibt
  });

/** Stündlich nachfragen (beim eigenen Server, nicht bei GitHub); gibt die Funktion zum Aufhören zurück */
export const watchUpdate = () => {
  void refreshUpdate();
  const timer = setInterval(refreshUpdate, 3600_000);
  return () => clearInterval(timer);
};

export const UpdateLink = (props: { class?: string }) => (
  <Show when={status()?.newer}>
    {(newer) => (
      <a
        href={newer().url}
        target="_blank"
        rel="noopener"
        class={`font-medium underline underline-offset-4 hover:text-muted-foreground ${props.class ?? ""}`}
      >
        {m.update_available({ version: newer().version })}
      </a>
    )}
  </Show>
);

/** Schalter unter „Über Abgeholt“; aus dem Repo und in der Demo gibt es nichts zu prüfen */
export const UpdateSettings = () => {
  onSettled(() => void refreshUpdate());
  const save = createAction();
  // Gleich anzeigen, was angeklickt ist, sonst springt der Haken bis zur Antwort zurück
  const toggle = async (enabled: boolean) => {
    const before = status();
    if (!before) return;
    setStatus({ ...before, enabled });
    if (!(await save.run(async () => setStatus(await api.saveUpdateSettings(enabled)))))
      setStatus(before);
  };
  return (
    <Show when={status()?.supported}>
      <div class="flex flex-col gap-1.5">
        <UpdateLink />
        <label class="flex min-h-9 items-center gap-3">
          <input
            type="checkbox"
            class="size-4 accent-primary"
            checked={status()?.enabled}
            disabled={save.running()}
            onChange={(event) => void toggle(event.currentTarget.checked)}
          />
          <span class="font-medium">{m.update_check()}</span>
        </label>
        <p class="text-meta text-muted-foreground">{m.update_hint()}</p>
        <ErrorMessage text={save.error()} />
      </div>
    </Show>
  );
};
