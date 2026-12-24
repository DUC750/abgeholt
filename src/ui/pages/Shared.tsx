/** Kleine Bausteine, die mehrere Seiten teilen. */
import type { JSX } from "@solidjs/web";
import { Copy } from "lucide";
import { createEffect, createSignal, Errored, Loading, onSettled, Show } from "solid-js";
import { Badge } from "../components/badge.tsx";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Icon } from "../components/icon.tsx";
import { errorText, ServerUnreachableError } from "../errors.ts";
import { m } from "../paraglide/messages.js";

/** Fehler einer Aktion; role=alert, damit Screenreader ihn sofort ansagen */
export const ErrorMessage = (props: { text: string | null }) => (
  <Show when={props.text}>
    <p role="alert" class="rounded-md border border-danger px-3 py-2 text-danger">
      {props.text}
    </p>
  </Show>
);

/** Gespeichert, aber nicht lesbar (secret.key fehlt oder passt nicht) */
export const Unreadable = (props: { when: boolean | undefined }) => (
  <ErrorMessage text={props.when ? m.settings_unreadable() : null} />
);

/**
 * Rückmeldung nach einer Aktion; die Live-Region bleibt stehen, nur der Text wechselt. `reserve` hält über einer Liste
 * die Zeile frei, damit sie nicht springt, wenn der Text kommt
 */
export const StatusMessage = (props: { text: string | null; reserve?: boolean }) => (
  <p role="status" class={["text-success", props.reserve ? "-my-4 min-h-6" : "empty:sr-only"]}>
    {props.text ?? ""}
  </p>
);

export const Empty = (props: { children: JSX.Element }) => (
  <p class="rounded-lg border border-dashed border-border px-4 py-10 text-center text-muted-foreground">
    {props.children}
  </p>
);

/** Kopf einer Seite: Titel, ein Satz zur Einordnung, rechts die Aktionen (höchstens eine primary) */
export const PageHeader = (props: {
  title: string;
  description?: string;
  actions?: JSX.Element;
}) => (
  <div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
    <div class="flex min-w-0 max-w-2xl flex-col gap-1">
      <h1 class="font-semibold text-page tracking-tight">{props.title}</h1>
      <Show when={props.description}>
        <p class="text-muted-foreground">{props.description}</p>
      </Show>
    </div>
    <Show when={props.actions}>
      <div class="flex flex-wrap gap-2">{props.actions}</div>
    </Show>
  </div>
);

export const Section = (props: {
  title: string;
  /** Kennung der Überschrift, damit sie den Fokus bekommen kann */
  id?: string;
  action?: JSX.Element;
  children: JSX.Element;
}) => (
  <section class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id={props.id} tabindex={props.id ? -1 : undefined} class="font-semibold text-title">
        {props.title}
      </h2>
      {props.action}
    </div>
    {props.children}
  </section>
);

/** Umrandete Fläche für Listen und Formulare */
export const Panel = (props: {
  children: JSX.Element;
  class?: string;
  style?: JSX.CSSProperties;
}) => (
  <div
    class={`rounded-lg border border-border bg-background ${props.class ?? ""}`}
    style={props.style}
  >
    {props.children}
  </div>
);

export const LoadingText = () => <p class="text-muted-foreground">{m.loading()}</p>;

/** Die Bereiche, die gerade „nicht erreichbar“ zeigen: Ein „Erneut versuchen“ lädt alle neu */
const unreachableAreas = new Set<() => void>();

/** Wann zuletzt „Erneut versuchen“ gedrückt wurde */
const [retriedAt, setRetriedAt] = createSignal(0);

const retryAll = () => {
  setRetriedAt(performance.now());
  for (const retry of [...unreachableAreas]) retry();
};

/** Fehler eines Ladebereichs; bei „nicht erreichbar“ mit „Erneut versuchen“ (#131) */
const LoadError = (props: { error: unknown; repeat?: boolean; reset: () => void }) => {
  const mark = () => {
    if (!(props.error instanceof ServerUnreachableError)) return undefined;
    return props.repeat ? "repeat" : "first";
  };
  onSettled(() => {
    const retry = props.reset;
    unreachableAreas.add(retry);
    return () => void unreachableAreas.delete(retry);
  });
  // `reset` lädt nur den Aufruf neu, an dem der Bereich gescheitert ist. Zeigt sich danach ein weiterer, der schon vor
  // dem Klick fehlschlug (etwa die Konten neben den Rezepten), wird auch er neu geladen
  createEffect(
    () => props.error,
    (error) => {
      if (error instanceof ServerUnreachableError && error.at < retriedAt()) {
        queueMicrotask(props.reset);
      }
    },
  );
  return (
    <div data-unreachable={mark()} class="flex flex-col items-start gap-2">
      <ErrorMessage text={errorText(props.error)} />
      <Show when={mark()}>
        <Button size="sm" variant="outline" onClick={retryAll}>
          {m.retry()}
        </Button>
      </Show>
    </div>
  );
};

/**
 * Ladebereich mit Fehlergrenze (#131): Scheitert das Laden, steht statt „Lädt …“ die Meldung des Fehlers, etwa
 * „nicht erreichbar“, und die übrige App läuft weiter. „Nicht erreichbar“ steht je Dialog und Tab nur einmal: ein
 * Bereich mit `repeat` blendet es aus, wenn ein anderer ohne `repeat` es schon sagt (components/styles.css)
 */
export const LoadingArea = (props: {
  fallback?: JSX.Element;
  repeat?: boolean;
  children: JSX.Element;
}) => (
  <Errored
    fallback={(error, reset) => <LoadError error={error()} repeat={props.repeat} reset={reset} />}
  >
    <Loading fallback={props.fallback}>{props.children}</Loading>
  </Errored>
);

const runStatus = {
  running: { tone: "warning", text: m.status_running },
  waiting: { tone: "warning", text: m.status_waiting },
  ok: { tone: "success", text: m.status_ok },
  failed: { tone: "danger", text: m.status_failed },
  login_required: { tone: "warning", text: m.status_login_required },
} as const;

export const RunBadge = (props: { status: keyof typeof runStatus }) => (
  <Badge tone={runStatus[props.status].tone}>{runStatus[props.status].text()}</Badge>
);

const deliveryStatus = {
  pending: { tone: "warning", text: m.delivery_pending },
  sent: { tone: "success", text: m.delivery_sent },
  failed: { tone: "danger", text: m.delivery_failed },
} as const;

export const DeliveryBadge = (props: { status: keyof typeof deliveryStatus }) => (
  <Badge tone={deliveryStatus[props.status].tone}>{deliveryStatus[props.status].text()}</Badge>
);

/**
 * Eine Aktion mit Fehler und „läuft“: Solange sie läuft, ist der Knopf gesperrt (kein Doppelklick);
 * ein Fehler steht danach in `error`. Gibt zurück, ob sie geklappt hat.
 */
export function createAction() {
  const [running, setRunning] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    if (running()) return false;
    setError(null);
    setRunning(true);
    try {
      await fn();
      return true;
    } catch (caught) {
      setError(errorText(caught));
      return false;
    } finally {
      setRunning(false);
    }
  };
  return { running, error, setError, run };
}

/** Rückfrage vor etwas, das sich nicht rückgängig machen lässt (Löschen, Entfernen) */
export const ConfirmDialog = (props: {
  title: string;
  text: string;
  confirmLabel: string;
  /** Vorgabe danger (Löschen, Entfernen); primary für eine Rückfrage ohne Verlust, etwa vor vielen Mails */
  confirmVariant?: "danger" | "primary";
  onConfirm: () => Promise<unknown>;
  onCancel: () => void;
}) => {
  const confirmAction = createAction();
  return (
    <Dialog
      open
      title={props.title}
      onClose={props.onCancel}
      actions={
        <>
          <Button variant="outline" onClick={props.onCancel}>
            {m.cancel()}
          </Button>
          <Button
            variant={props.confirmVariant ?? "danger"}
            disabled={confirmAction.running()}
            onClick={() => void confirmAction.run(props.onConfirm)}
          >
            {props.confirmLabel}
          </Button>
        </>
      }
    >
      <div class="flex flex-col gap-3">
        <ErrorMessage text={confirmAction.error()} />
        <p>{props.text}</p>
      </div>
    </Dialog>
  );
};

/** Entfernen mit Rückfrage, für SettingsActions */
const RemoveWithConfirm = (props: {
  label: string;
  question: string;
  onRemove: () => Promise<unknown>;
  onRemoved: () => void;
}) => {
  const [confirm, setConfirm] = createSignal(false);
  return (
    <>
      <Button variant="ghost" class="text-danger sm:ms-auto" onClick={() => setConfirm(true)}>
        {props.label}
      </Button>
      <Show when={confirm()}>
        <ConfirmDialog
          title={props.label}
          text={props.question}
          confirmLabel={m.remove()}
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            await props.onRemove();
            setConfirm(false);
            props.onRemoved();
          }}
        />
      </Show>
    </>
  );
};

/**
 * Knopfleiste einer Einstellung mit Zugang (Postfach, Versand per E-Mail): Speichern (außer es gibt nichts zu
 * speichern, `noSave`), und wenn etwas gespeichert ist, Testen und Entfernen mit Rückfrage.
 */
export const SettingsActions = (props: {
  noSave?: boolean;
  saved: boolean;
  saving: boolean;
  testing: boolean;
  testLabel: string;
  testingLabel: string;
  removeLabel: string;
  removeQuestion: string;
  onTest: () => void;
  onRemove: () => Promise<unknown>;
  onRemoved: () => void;
}) => (
  <div class="flex flex-wrap gap-2 pt-1">
    <Show when={!props.noSave}>
      <Button type="submit" disabled={props.saving}>
        {m.save()}
      </Button>
    </Show>
    <Show when={props.saved}>
      <Button variant="outline" disabled={props.testing} onClick={props.onTest}>
        {props.testing ? props.testingLabel : props.testLabel}
      </Button>
      <RemoveWithConfirm
        label={props.removeLabel}
        question={props.removeQuestion}
        onRemove={props.onRemove}
        onRemoved={props.onRemoved}
      />
    </Show>
  </div>
);

/** Text zum Kopieren (Token, Befehl, Auftrag) mit Knopf daneben */
export const CopyField = (props: {
  label: string;
  text: string;
  /** Satz statt Token oder Befehl: normale Schrift, Umbruch zwischen Wörtern */
  prose?: boolean;
  copied: boolean;
  onCopy: () => void;
}) => (
  <div class="flex w-full flex-col gap-1.5">
    <span class="font-medium">{props.label}</span>
    <div class="flex items-start gap-2">
      <Show
        when={props.prose}
        fallback={
          <code
            class="min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-2 font-mono text-meta"
            translate="no"
          >
            {props.text}
          </code>
        }
      >
        <p class="min-w-0 flex-1 rounded-md bg-muted px-3 py-2">{props.text}</p>
      </Show>
      <Button
        size="sm"
        variant="icon"
        aria-label={props.copied ? m.copied() : m.copy()}
        title={props.copied ? m.copied() : m.copy()}
        onClick={props.onCopy}
      >
        <Icon icon={Copy} />
      </Button>
    </div>
  </div>
);
