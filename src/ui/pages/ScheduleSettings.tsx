/** Einstellungen › Automatisch abrufen: täglich zur Uhrzeit alle Konten, nachgeholt, wenn der Rechner aus war. */
import { createMemo, createSignal, refresh, Show } from "solid-js";
import { api, formatDateTime, type Schedule } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Input } from "../components/input.tsx";
import { m } from "../paraglide/messages.js";
import {
  createAction,
  ErrorMessage,
  LoadingArea,
  LoadingText,
  StatusMessage,
  Unreadable,
} from "./Shared.tsx";

export const ScheduleSettings = () => {
  const plan = createMemo(() => api.schedule());
  return (
    <LoadingArea fallback={<LoadingText />}>
      <ScheduleForm plan={plan()} onSaved={() => refresh(plan)} />
    </LoadingArea>
  );
};

const ScheduleForm = (props: { plan: Schedule; onSaved: () => void }) => {
  // Nur einmal befüllt: Das Nachladen nach dem Speichern überschreibt nicht, was inzwischen getippt ist. Gelesen wird
  // erst im Signal, der Zeitplan kann noch laden (sonst wirft Solid im Entwicklungsmodus)
  const [enabled, setEnabled] = createSignal((prev?: boolean) => prev ?? props.plan.enabled);
  const [time, setTime] = createSignal((prev?: string) => prev ?? props.plan.time);
  const [notice, setNotice] = createSignal<string | null>(null);
  const save = createAction();
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setNotice(null);
    if (await save.run(() => api.saveSchedule(enabled(), time()))) {
      setNotice(m.mailbox_saved());
      props.onSaved();
    }
  };
  return (
    <form class="flex flex-col gap-4" onSubmit={submit}>
      <Unreadable when={props.plan.unreadable} />
      <label class="flex min-h-9 items-center gap-3">
        <input
          type="checkbox"
          class="size-4 accent-primary"
          checked={enabled()}
          onChange={(e) => setEnabled(e.currentTarget.checked)}
        />
        <span class="font-medium">{m.schedule_on()}</span>
      </label>
      <Input
        label={m.schedule_time()}
        type="time"
        required
        class="max-w-40"
        value={time()}
        disabled={!enabled()}
        onInput={(e) => setTime(e.currentTarget.value)}
      />
      <Show when={props.plan.lastRun}>
        {(last) => (
          <p class="text-meta text-muted-foreground">
            {m.schedule_last({ time: formatDateTime(last()) })}
          </p>
        )}
      </Show>
      <ErrorMessage text={save.error()} />
      <StatusMessage text={notice()} />
      <div>
        <Button type="submit" disabled={save.running()}>
          {m.save()}
        </Button>
      </div>
    </form>
  );
};
