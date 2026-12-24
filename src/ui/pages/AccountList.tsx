/**
 * Die Kontenliste: je Konto eine Zeile mit Name, Anmeldung, Zielen, letztem Abruf und Aktionen. Ist die Liste schmal
 * (Handy, Tablet), stapeln sich die Angaben; seitlich scrollen muss man nie.
 */
import { History, KeyRound, LogIn, Pencil, RefreshCw } from "lucide";
import { type Accessor, For, Show } from "solid-js";
import type { Account, Recipe, Webhook } from "../api.ts";
import { formatDateTime } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { m } from "../paraglide/messages.js";
import { receives } from "../target-selection.ts";
import { LoginState, RunSummary } from "./AccountDialogs.tsx";
import { HeldInvoices } from "./HeldInvoices.tsx";
import { Panel, RunBadge } from "./Shared.tsx";
/** Läuft für das Konto gerade etwas, das ein zweites Abrufen stören würde? */
export const isBusy = (a: Account) =>
  a.lastRun?.status === "running" || a.lastRun?.status === "waiting" || a.login?.status === "open";

export type Step = "code" | "secrets" | "login" | "retry" | "fetch";

/** Kennung der Zeile eines Kontos; sie bekommt den Fokus, wenn eine Antwort ihre Fläche entfernt (#84) */
export const accountRowId = (id: string) => `account-${id}`;

/**
 * Der nächste sinnvolle Schritt für ein Konto. Nach „Anmeldung nötig“ ist das „Anmelden“, außer die Sitzung ist
 * schon neuer als der gescheiterte Abruf: Dann „Erneut abrufen“.
 */
const nextStep = (a: Account, browser: boolean): Step => {
  const run = a.lastRun;
  if (run?.status === "waiting" && run.prompt) return "code";
  if (a.secretsUnreadable) return "secrets";
  if (browser && a.sessionUnreadable) return "login";
  if (browser && run?.status === "login_required")
    return a.sessionSavedAt && a.sessionSavedAt > run.startedAt ? "retry" : "login";
  if (browser && !a.sessionSavedAt && !run) return "login";
  if (run?.status === "failed" || run?.status === "login_required") return "retry";
  return "fetch";
};

const STEP_TEXT: Record<Step, () => string> = {
  code: m.enter_code,
  secrets: m.enter_again,
  login: m.sign_in,
  retry: m.fetch_again,
  fetch: m.fetch,
};

const STEP_ICON = {
  code: KeyRound,
  secrets: KeyRound,
  login: LogIn,
  retry: RefreshCw,
  fetch: RefreshCw,
};

/**
 * Fokusrahmen der Zeile (nach einer Antwort auf die Frage, #84), als eigenes Element über der ganzen Zeile samt Frage
 * und Trennlinie: divide-y gibt jeder Zeile außer der letzten eine 1-px-Linie (border-bottom), die außerhalb des
 * Innenkastens liegt.
 */
const FocusRing = () => (
  <span
    data-focus-ring
    aria-hidden="true"
    class="pointer-events-none absolute inset-0 hidden border-2 border-foreground group-focus-visible:block [li:not(:last-child)>&]:-bottom-px"
  />
);

type RowActions = {
  onStep: (s: Step) => void;
  onShowLog: () => void;
  onEdit: () => void;
};

/** Der nächste Schritt als Knopf mit Wort, alles Seltene dahinter im Menü */
const AccountActions = (
  props: { account: Account; browser: boolean; locked: boolean } & RowActions,
) => {
  const step = () => nextStep(props.account, props.browser);
  return (
    <div class="flex items-center gap-1 @md:col-start-2 @md:row-span-4 @md:row-start-1 @4xl:col-auto @4xl:row-auto @4xl:justify-end">
      <Button
        size="sm"
        variant={step() === "fetch" ? "outline" : "attention"}
        class="min-w-36"
        aria-label={m.step_for({ step: STEP_TEXT[step()](), name: props.account.name })}
        locked={props.locked || (step() !== "code" && isBusy(props.account))}
        onClick={() => (step() === "secrets" ? props.onEdit() : props.onStep(step()))}
      >
        <Icon
          icon={STEP_ICON[step()]}
          class={props.account.lastRun?.status === "running" ? "animate-spin" : undefined}
        />
        {STEP_TEXT[step()]()}
      </Button>
      <Menu label={m.more_for({ name: props.account.name })}>
        <Show when={props.browser && step() !== "login"}>
          <MenuItem
            icon={LogIn}
            label={m.sign_in_again_for({ name: props.account.name })}
            disabled={props.locked || isBusy(props.account)}
            onSelect={() => props.onStep("login")}
          >
            {m.sign_in_again()}
          </MenuItem>
        </Show>
        <MenuItem
          icon={History}
          label={m.log_for({ name: props.account.name })}
          onSelect={props.onShowLog}
        >
          {m.log()}
        </MenuItem>
        <MenuItem
          icon={Pencil}
          label={m.edit_for({ name: props.account.name })}
          onSelect={props.onEdit}
        >
          {m.edit()}
        </MenuItem>
      </Menu>
    </div>
  );
};

/** „Geht an“: die Ziele des Kontos als Knopf, der ihre Auswahl öffnet; kein Ziel fällt auf */
const GoesTo = (props: { account: Account; targets: Webhook[]; onEdit: () => void }) => {
  const names = () =>
    props.targets
      .filter((t) => receives(t.accounts, props.account.id))
      .map((t) => (t.enabled ? t.name : `${t.name} (${m.target_off()})`))
      .join(", ");
  return (
    <div class="min-w-0 @md:col-start-1 @4xl:col-auto">
      <button
        type="button"
        class="max-w-full text-start max-md:-my-2.5 max-md:min-h-11"
        aria-label={m.goes_to_change({
          targets: names() || m.goes_to_none(),
          account: props.account.name,
        })}
        title={m.target_accounts_change()}
        onClick={props.onEdit}
      >
        <span class="text-muted-foreground @4xl:hidden">{m.target_accounts_goes_to()}: </span>
        <span
          class={[
            "break-words underline decoration-control-border decoration-dotted underline-offset-4 hover:decoration-solid",
            { "text-warning": names() === "" },
          ]}
        >
          {names() || m.goes_to_none()}
        </span>
      </button>
    </div>
  );
};

const LastRun = (props: { account: Account }) => (
  <div class="flex min-w-0 flex-col gap-0.5 @md:col-start-1 @4xl:col-auto">
    <span class="sr-only">{m.column_last_fetch()}:</span>
    <Show
      when={props.account.lastRun}
      fallback={<span class="text-muted-foreground">{m.never_fetched()}</span>}
    >
      {(run) => (
        <>
          <span class="flex flex-wrap items-center gap-x-2">
            <RunBadge status={run().status} />
            <span class="text-meta text-muted-foreground tabular-nums">
              {formatDateTime(run().startedAt)}
            </span>
          </span>
          <span class="break-words">
            <RunSummary run={run()} />
          </span>
        </>
      )}
    </Show>
  </div>
);

const AccountRow = (
  props: {
    account: Accessor<Account>;
    recipe: Recipe | undefined;
    targets: Webhook[];
    locked: boolean;
    onEditTargets: () => void;
    onRelease: (send: boolean) => void;
  } & RowActions,
) => {
  const a = () => props.account();
  const browser = () => props.recipe?.kind === "browser";
  return (
    <li
      id={accountRowId(a().id)}
      tabindex={-1}
      class="group relative grid gap-x-4 gap-y-1.5 px-4 py-3 outline-none @md:grid-cols-[minmax(0,1fr)_auto] @4xl:col-span-full @4xl:grid-cols-subgrid @4xl:items-center"
    >
      <div class="flex min-w-0 flex-col @md:col-start-1 @4xl:col-auto">
        <span class="truncate font-medium" title={a().name}>
          {a().name}
        </span>
        <span class="truncate text-meta text-muted-foreground">
          {props.recipe?.name ?? a().recipeId} ·{" "}
          {props.recipe?.kind === "api" ? m.kind_api() : m.kind_browser()}
        </span>
      </div>
      <div class="min-w-0 @md:col-start-1 @4xl:col-auto">
        <span class="sr-only">{m.column_sign_in()}: </span>
        <LoginState account={a()} browser={browser()} />
      </div>
      <Show when={props.targets.length > 0}>
        <GoesTo account={a()} targets={props.targets} onEdit={props.onEditTargets} />
      </Show>
      <LastRun account={a()} />
      <AccountActions
        account={a()}
        browser={browser()}
        locked={props.locked}
        onStep={props.onStep}
        onShowLog={props.onShowLog}
        onEdit={props.onEdit}
      />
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
      <FocusRing />
    </li>
  );
};

/** Spalten, sobald die Liste breit genug ist (@4xl); „Geht an“ nur, wenn es Ziele gibt */
const COLUMNS = {
  withTargets: "@4xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.7fr)_auto]",
  plain: "@4xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.7fr)_auto]",
};

export const AccountList = (props: {
  accounts: Accessor<Account[]>;
  recipes: Recipe[];
  targets: Webhook[];
  locked: boolean;
  onStep: (a: Account, s: Step) => void;
  onShowLog: (a: Account) => void;
  onEdit: (a: Account) => void;
  onEditTargets: (a: Account) => void;
  onRelease: (a: Account, send: boolean) => void;
}) => (
  <Panel class="@container">
    <div
      class={[
        "@4xl:grid @4xl:gap-x-4",
        props.targets.length > 0 ? COLUMNS.withTargets : COLUMNS.plain,
      ]}
    >
      {/* Für Screenreader steht die Bezeichnung in jeder Zeile am Wert */}
      <div
        aria-hidden="true"
        class="hidden border-b border-border px-4 py-2 text-meta text-muted-foreground @4xl:col-span-full @4xl:grid @4xl:grid-cols-subgrid"
      >
        <span>{m.column_name()}</span>
        <span>{m.column_sign_in()}</span>
        <Show when={props.targets.length > 0}>
          <span>{m.target_accounts_goes_to()}</span>
        </Show>
        <span>{m.column_last_fetch()}</span>
        <span class="text-end">{m.column_actions()}</span>
      </div>
      <ul
        class="divide-y divide-border @4xl:col-span-full @4xl:grid @4xl:grid-cols-subgrid"
        aria-label={m.accounts_title()}
      >
        <For each={props.accounts()} keyed={(a) => a.id}>
          {(account) => (
            <AccountRow
              account={account}
              recipe={props.recipes.find((r) => r.id === account().recipeId)}
              targets={props.targets}
              locked={props.locked}
              onStep={(s) => props.onStep(account(), s)}
              onShowLog={() => props.onShowLog(account())}
              onEdit={() => props.onEdit(account())}
              onEditTargets={() => props.onEditTargets(account())}
              onRelease={(send) => props.onRelease(account(), send)}
            />
          )}
        </For>
      </ul>
    </div>
  </Panel>
);
