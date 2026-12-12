/**
 * Die Kontenliste: je Konto eine Zeile mit Name, Anmeldung, letztem Abruf und Aktionen; gibt es Ziele, dahinter je
 * Ziel eine Spalte mit Haken (AccountTargets.tsx). Am Handy stapeln sich die Zeilen.
 */
import type { JSX } from "@solidjs/web";
import { History, KeyRound, LogIn, Pencil, RefreshCw } from "lucide";
import { type Accessor, For, Show } from "solid-js";
import type { Account, Recipe, Webhook } from "../api.ts";
import { formatDateTime } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { m } from "../paraglide/messages.js";
import { LoginState, RunSummary } from "./AccountDialogs.tsx";
import {
  MobileTargets,
  TargetCells,
  TargetFooter,
  TargetHeads,
  type TargetSelection,
} from "./AccountTargets.tsx";
import { HeldInvoices } from "./HeldInvoices.tsx";
import { Panel, RunBadge } from "./Shared.tsx";
/** Läuft für das Konto gerade etwas, das ein zweites Abrufen stören würde? */
export const isBusy = (a: Account) =>
  a.lastRun?.status === "running" || a.lastRun?.status === "waiting" || a.login?.status === "open";

export type Step = "code" | "login" | "retry" | "fetch";

/** Kennung der Zeile eines Kontos; sie bekommt den Fokus, wenn eine Antwort ihre Fläche entfernt (#84) */
export const accountRowId = (id: string) => `account-${id}`;

/**
 * Der nächste sinnvolle Schritt für ein Konto. Nach „Anmeldung nötig“ ist das „Anmelden“, außer die Sitzung ist
 * schon neuer als der gescheiterte Abruf: Dann „Erneut abrufen“.
 */
const nextStep = (a: Account, browser: boolean): Step => {
  const run = a.lastRun;
  if (run?.status === "waiting" && run.prompt) return "code";
  if (browser && run?.status === "login_required")
    return a.sessionSavedAt && a.sessionSavedAt > run.startedAt ? "retry" : "login";
  if (browser && !a.sessionSavedAt && !run) return "login";
  if (run?.status === "failed" || run?.status === "login_required") return "retry";
  return "fetch";
};

const STEP_TEXT: Record<Step, () => string> = {
  code: m.enter_code,
  login: m.sign_in,
  retry: m.fetch_again,
  fetch: m.fetch,
};

const STEP_ICON = { code: KeyRound, login: LogIn, retry: RefreshCw, fetch: RefreshCw };

/**
 * Fokusrahmen der Zeile (nach einer Antwort auf die Frage, #84), am sichtbaren Ausschnitt gezeichnet: Die Hülle liegt
 * über der ganzen Zeile samt Frage, darin steht der Rahmen sticky am linken Rand der Liste und ist höchstens so breit
 * wie ihr sichtbarer Teil (die Liste ist Container, 100cqw). So bleibt er beim seitlichen Scrollen auf allen vier
 * Seiten geschlossen, über der stehenden Spalte und unabhängig von Innenabständen. Die Hülle füllt den Kasten der
 * Zeile samt ihrer Trennlinie unten: divide-y an der Liste gibt jeder Zeile außer der letzten eine 1-px-Linie
 * (border-bottom), die außerhalb des Innenkastens liegt.
 */
const FocusRing = () => (
  <span
    aria-hidden="true"
    class="pointer-events-none absolute inset-0 z-[2] hidden group-focus-visible:block [li:not(:last-child)>&]:-bottom-px"
  >
    <span
      data-focus-ring
      class="sticky start-0 block h-full w-[min(100%,100cqw)] border-2 border-foreground"
    />
  </span>
);

const AccountRow = (props: {
  account: Accessor<Account>;
  recipe: Recipe | undefined;
  locked: boolean;
  onStep: (s: Step) => void;
  onLogin: () => void;
  onShowLog: () => void;
  onEdit: () => void;
  onRelease: (send: boolean) => void;
  /** Haken je Ziel: Zellen am Computer, „Geht an“ am Handy */
  targets?: JSX.Element;
  mobileTargets?: JSX.Element;
}) => {
  const a = () => props.account();
  const browser = () => props.recipe?.kind === "browser";
  const step = () => nextStep(a(), browser());
  return (
    <li
      id={accountRowId(a().id)}
      tabindex={-1}
      class="group relative grid gap-x-6 gap-y-2 px-4 py-3 outline-none md:col-span-full md:grid-cols-subgrid md:items-center"
    >
      <div class="flex min-w-0 flex-col md:sticky md:start-0 md:z-[1] md:-ms-4 md:self-stretch md:justify-center md:bg-background md:ps-4">
        <span class="truncate font-medium">{a().name}</span>
        <span class="truncate text-meta text-muted-foreground">
          {props.recipe?.name ?? a().recipeId} ·{" "}
          {props.recipe?.kind === "api" ? m.kind_api() : m.kind_browser()}
        </span>
      </div>
      <div class="min-w-0">
        <LoginState account={a()} browser={browser()} />
      </div>
      <div class="flex min-w-0 flex-col gap-0.5">
        <Show
          when={a().lastRun}
          fallback={<span class="text-muted-foreground">{m.never_fetched()}</span>}
        >
          {(run) => (
            <>
              <span class="flex flex-wrap items-center gap-2">
                <RunBadge status={run().status} />
                <span class="text-meta text-muted-foreground tabular-nums">
                  {formatDateTime(run().startedAt)}
                </span>
              </span>
              <span class="line-clamp-2 break-words">
                <RunSummary run={run()} />
              </span>
            </>
          )}
        </Show>
      </div>
      {props.targets}
      {/* Vier feste Plätze für Symbole: in jeder Zeile stehen die Knöpfe genau untereinander */}
      <div class="grid grid-cols-[repeat(4,auto)] justify-start gap-1 md:justify-end">
        <Button
          size="sm"
          variant="icon"
          aria-label={m.step_for({ step: STEP_TEXT[step()](), name: a().name })}
          title={STEP_TEXT[step()]()}
          class={
            step() === "fetch"
              ? undefined
              : "bg-warning-surface text-warning hover:bg-warning-surface hover:opacity-80"
          }
          disabled={props.locked || (step() !== "code" && isBusy(a()))}
          onClick={() => props.onStep(step())}
        >
          <Icon
            icon={STEP_ICON[step()]}
            class={a().lastRun?.status === "running" ? "animate-spin" : undefined}
          />
        </Button>
        <Show
          when={browser() && step() !== "login"}
          fallback={<span aria-hidden="true" class="size-8 max-md:size-11" />}
        >
          <Button
            size="sm"
            variant="icon"
            aria-label={m.sign_in_again_for({ name: a().name })}
            title={m.sign_in_again()}
            disabled={props.locked || isBusy(a())}
            onClick={props.onLogin}
          >
            <Icon icon={LogIn} />
          </Button>
        </Show>
        <Button
          size="sm"
          variant="icon"
          aria-label={m.log_for({ name: a().name })}
          title={m.log()}
          onClick={props.onShowLog}
        >
          <Icon icon={History} />
        </Button>
        <Button
          size="sm"
          variant="icon"
          aria-label={m.edit_for({ name: a().name })}
          title={m.edit()}
          onClick={props.onEdit}
        >
          <Icon icon={Pencil} />
        </Button>
      </div>
      <Show when={a().heldInvoices}>
        {(question) => (
          <HeldInvoices
            account={a()}
            question={question()}
            disabled={props.locked}
            onAnswer={props.onRelease}
          />
        )}
      </Show>
      {props.mobileTargets}
      <FocusRing />
    </li>
  );
};

/** Spalten am Computer; mit Zielen feste Mindestbreiten, damit die Liste seitlich scrollt statt zu quetschen */
const columns = (targets: number) =>
  targets === 0
    ? undefined
    : `minmax(11rem,1.2fr) minmax(9rem,1fr) minmax(13rem,1.6fr) repeat(${targets},minmax(8rem,auto)) auto`;

export const AccountList = (props: {
  accounts: Accessor<Account[]>;
  recipes: Recipe[];
  targets: Webhook[];
  selection: TargetSelection;
  locked: boolean;
  onStep: (a: Account, s: Step) => void;
  onShowLog: (a: Account) => void;
  onEdit: (a: Account) => void;
  onRelease: (a: Account, send: boolean) => void;
}) => (
  <Panel
    class={
      props.targets.length > 0
        ? "@container md:grid md:overflow-x-auto"
        : "@container md:grid md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.6fr)_auto]"
    }
    style={{ "grid-template-columns": columns(props.targets.length) }}
  >
    <div class="hidden items-end gap-x-6 border-b border-border px-4 py-2 text-meta text-muted-foreground md:col-span-full md:grid md:grid-cols-subgrid">
      <span
        aria-hidden="true"
        class="sticky start-0 z-[1] -ms-4 flex items-end self-stretch bg-background ps-4"
      >
        {m.column_name()}
      </span>
      <span aria-hidden="true">{m.column_sign_in()}</span>
      <span aria-hidden="true">{m.column_last_fetch()}</span>
      <TargetHeads targets={props.targets} selection={props.selection} />
      <span aria-hidden="true" class="text-end">
        {m.column_actions()}
      </span>
    </div>
    <ul
      class="divide-y divide-border md:col-span-full md:grid md:grid-cols-subgrid"
      aria-label={m.accounts_title()}
    >
      <For each={props.accounts()} keyed={(a) => a.id}>
        {(account) => (
          <AccountRow
            account={account}
            recipe={props.recipes.find((r) => r.id === account().recipeId)}
            locked={props.locked}
            onStep={(s) => props.onStep(account(), s)}
            onLogin={() => props.onStep(account(), "login")}
            onShowLog={() => props.onShowLog(account())}
            onEdit={() => props.onEdit(account())}
            onRelease={(send) => props.onRelease(account(), send)}
            targets={
              <TargetCells
                account={account()}
                targets={props.targets}
                selection={props.selection}
              />
            }
            mobileTargets={
              <Show when={props.targets.length > 0}>
                <MobileTargets
                  account={account()}
                  targets={props.targets}
                  selection={props.selection}
                />
              </Show>
            }
          />
        )}
      </For>
    </ul>
    <Show when={props.targets.length > 0}>
      <TargetFooter targets={props.targets} />
    </Show>
  </Panel>
);
