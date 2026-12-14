/**
 * Details eines eigenen Rezepts › Testen und einreichen: Testlauf aus der Oberfläche, dann die Prüfung vor dem
 * Einreichen (README, bestandener Testlauf des aktuellen Stands, Funde persönlicher Daten) und der Pull Request über
 * die Anmeldung bei GitHub mit einem Code. Einreichen geht nur hier, nie über MCP oder ein API-Token.
 */
import { Check, ExternalLink, FlaskConical, GitPullRequest, X } from "lucide";
import { createMemo, createSignal, For, onCleanup, refresh, Show } from "solid-js";
import { api, formatDate, type RecipeTest } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { m } from "../paraglide/messages.js";
import { createAction, ErrorMessage, LoadingArea } from "./Shared.tsx";

const CheckItem = (props: { ok: boolean; text: string }) => (
  <li class="flex items-start gap-2">
    <Icon
      icon={props.ok ? Check : X}
      size={16}
      class={props.ok ? "mt-0.5 shrink-0 text-success" : "mt-0.5 shrink-0 text-danger"}
    />
    <span>{props.text}</span>
  </li>
);

export const Submission = (props: { id: string }) => {
  const state = createMemo(() => api.submission(props.id));
  const [reviewed, setReviewed] = createSignal(false);
  const start = createAction();
  // Solange GitHub auf die Bestätigung wartet oder eingereicht wird: alle zwei Sekunden den Stand holen
  const timer = setInterval(() => {
    const e = state().state;
    if (e?.status === "code" || e?.status === "running") refresh(state);
  }, 2000);
  onCleanup(() => clearInterval(timer));
  const retry = () =>
    void start.run(async () => {
      await api.startSubmission(props.id, reviewed());
      refresh(state);
    });

  return (
    <section class="flex flex-col gap-4 rounded-lg border border-border p-4">
      <h3 class="font-semibold">{m.submit_title()}</h3>
      <TestRun id={props.id} onTested={() => refresh(state)} />
      <LoadingArea>
        <ul class="flex flex-col gap-1.5">
          <CheckItem
            ok={state().readme}
            text={state().readme ? m.submit_readme_present() : m.submit_readme_missing()}
          />
          <CheckItem
            ok={state().testRun !== null}
            text={
              state().testRun
                ? m.submit_test_passed({
                    date: formatDate(state().testRun!.at),
                    found: state().testRun!.found,
                    samples: state().testRun!.samples,
                  })
                : m.submit_test_missing()
            }
          />
          <CheckItem
            ok={state().findings.length === 0}
            text={state().findings.length === 0 ? m.submit_no_findings() : m.submit_findings()}
          />
        </ul>
        <Show when={state().findings.length > 0}>
          <ul class="flex flex-col gap-1 rounded-md bg-warning-surface px-3 py-2 text-meta text-warning">
            <For each={state().findings}>
              {(f) => (
                <li translate="no">
                  {f.file}:{f.line} · {f.kind} · {f.text}
                </li>
              )}
            </For>
          </ul>
          <label class="flex items-start gap-2">
            <input
              type="checkbox"
              class="mt-0.5 size-4 accent-primary"
              checked={reviewed()}
              onChange={(e) => setReviewed(e.currentTarget.checked)}
            />
            <span>{m.submit_findings_reviewed()}</span>
          </label>
        </Show>
        <ErrorMessage text={start.error()} />
        <Show
          when={state().state}
          fallback={
            <div class="flex flex-col items-start gap-2">
              <p class="text-meta text-muted-foreground">
                {m.submit_hint({ title: state().title })}
              </p>
              <Button
                disabled={
                  start.running() ||
                  !state().readme ||
                  !state().testRun ||
                  (state().findings.length > 0 && !reviewed())
                }
                onClick={retry}
              >
                <Icon icon={GitPullRequest} />
                {m.submit_start()}
              </Button>
            </div>
          }
        >
          {(e) => <SubmissionStatus e={e() as FlatSubmission} onRetry={retry} />}
        </Show>
      </LoadingArea>
    </section>
  );
};

/** Stand der Einreichung, flach: je nach status sind die übrigen Felder gesetzt */
type FlatSubmission = {
  status: "code" | "running" | "done" | "error";
  code?: string;
  url?: string;
  step?: string;
  pr?: string;
  message?: string;
};

const SubmissionStatus = (props: { e: FlatSubmission; onRetry: () => void }) => (
  <div class="flex flex-col items-start gap-2" role="status">
    <Show when={props.e.status === "code"}>
      <p>{m.submit_code()}</p>
      <code
        class="rounded-md bg-muted px-3 py-2 font-mono text-title tracking-widest"
        translate="no"
      >
        {props.e.code}
      </code>
      <a
        href={props.e.url}
        target="_blank"
        rel="noopener"
        class="inline-flex items-center gap-1.5 underline underline-offset-4"
      >
        {props.e.url}
        <Icon icon={ExternalLink} size={14} />
      </a>
    </Show>
    <Show when={props.e.status === "running"}>
      <p>{m.submit_running({ step: props.e.step ?? "" })}</p>
    </Show>
    <Show when={props.e.status === "done"}>
      <p class="text-success">{m.submit_done()}</p>
      <a href={props.e.pr} target="_blank" rel="noopener" class="underline underline-offset-4">
        {props.e.pr}
      </a>
    </Show>
    <Show when={props.e.status === "error"}>
      <p class="text-danger">{props.e.message}</p>
      <Button variant="outline" onClick={props.onRetry}>
        {m.submit_retry()}
      </Button>
    </Show>
  </div>
);

/** Ergebnis des Testlaufs in der Sprache der Oberfläche */
const testOutcomeText: Record<RecipeTest["outcome"], () => string> = {
  passed: m.submit_test_outcome_passed,
  login_required: m.submit_test_outcome_login_required,
  no_invoice: m.submit_test_outcome_no_invoice,
  failed: m.submit_test_outcome_failed,
};

const TestRun = (props: { id: string; onTested: () => void }) => {
  const [test, setTest] = createSignal<RecipeTest | null>(null);
  const testAction = createAction();
  return (
    <div class="flex flex-col items-start gap-2">
      <Button
        variant="outline"
        disabled={testAction.running()}
        onClick={() =>
          void testAction.run(async () => {
            setTest(await api.testRecipe(props.id));
            props.onTested();
          })
        }
      >
        <Icon icon={FlaskConical} />
        {testAction.running() ? m.submit_testing() : m.submit_test()}
      </Button>
      <ErrorMessage text={testAction.error()} />
      <Show when={test()}>
        {(t) => (
          <div class="flex flex-col gap-1 text-meta">
            <p
              class={t().status === "ok" && t().samples.length > 0 ? "text-success" : "text-danger"}
            >
              {testOutcomeText[t().outcome]()}
            </p>
            <For each={t().errors}>
              {(e) => <p class="text-danger">{m.submit_test_error(e)}</p>}
            </For>
          </div>
        )}
      </Show>
    </div>
  );
};
