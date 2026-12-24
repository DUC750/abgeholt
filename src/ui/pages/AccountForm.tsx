/** Formular „Konto anlegen“ und „Konto bearbeiten“, mit Geheimnissen und Zugangsdaten. */
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";
import { type Account, api, type Recipe } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Input } from "../components/input.tsx";
import { Select } from "../components/select.tsx";
import { m } from "../paraglide/messages.js";
import { CredentialFields, credentialFrom, RAW_INPUT } from "./CredentialFields.tsx";
import { Markdown } from "./Markdown.tsx";
import { RecipePicker } from "./RecipePicker.tsx";
import { ConfirmDialog, createAction, ErrorMessage } from "./Shared.tsx";

/** Tag als YYYY-MM-DD in Ortszeit, `daysBack` Tage vor heute */
function localDay(daysBack = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysBack);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Startdatum aus der Auswahl „Rechnungen abholen“; ein Jahr wie beim ersten Abruf ohne Startdatum (365 Tage) */
function startDateFrom(form: FormData) {
  const choice = form.get("start");
  if (choice === "today") return localDay();
  if (choice === "date") return String(form.get("startDate"));
  return localDay(365);
}

/**
 * Auswahl „Rechnungen abholen“, nur beim Anlegen: ab wann der erste Abruf holt und spätere nie früher. Der Hinweis
 * steht unter dem Datumsfeld, wenn es da ist, damit sein „hier“ auf das Datum zeigt; er gehört trotzdem zur Auswahl.
 */
const StartChoice = () => {
  const [choice, setChoice] = createSignal("year");
  const hintId = createUniqueId();
  return (
    <div class="flex flex-col gap-1.5">
      <Select
        label={m.start_label()}
        name="start"
        aria-describedby={hintId}
        onChange={(e) => setChoice(e.currentTarget.value)}
      >
        <option value="today">{m.start_today()}</option>
        <option value="year" selected>
          {m.start_year()}
        </option>
        <option value="date">{m.start_date()}</option>
      </Select>
      <Show when={choice() === "date"}>
        <Input
          class="mt-2.5"
          label={m.field_start_date()}
          name="startDate"
          type="date"
          required
          max={localDay()}
        />
      </Show>
      <p id={hintId} class="text-meta text-muted-foreground">
        {m.start_hint()}
      </p>
    </div>
  );
};

/** Was das gewählte Rezept für den Zugang braucht: Hinweis, automatische Anmeldung, Geheimnisse */
const AccessFields = (props: { account: Account | null; recipe: Recipe | undefined }) => (
  <>
    <Show when={props.recipe?.kind === "browser"}>
      <p class="text-muted-foreground">{m.browser_hint()}</p>
    </Show>
    <Show when={props.recipe?.autoLogin}>
      <CredentialFields account={props.account} recipe={props.recipe} />
    </Show>
    <For each={props.recipe?.secrets ?? []}>
      {(s) => (
        <Input
          label={s.label}
          name={`secret:${s.name}`}
          type="password"
          autocomplete="off"
          {...RAW_INPUT}
          required={!props.account}
          hint={props.account?.secretNames.includes(s.name) ? m.saved() : undefined}
        />
      )}
    </For>
  </>
);

export const AccountForm = (props: {
  recipes: Recipe[];
  account: Account | null;
  /** Aus dem Katalog vorgewählt */
  recipeId?: string;
  onDone: () => void;
}) => {
  /** Nach Namen sortiert, wie die Seite „Rezepte“ */
  const byName = createMemo(() => [...props.recipes].sort((a, b) => a.name.localeCompare(b.name)));
  const [recipeId, setRecipeId] = createSignal(props.account?.recipeId ?? props.recipeId ?? "");
  const recipe = () => props.recipes.find((r) => r.id === recipeId());
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const save = createAction();
  // Ein selbst gegebener Name bleibt, wenn sich die Wahl des Rezepts ändert; ein geleerter folgt wieder dem Rezept
  const [ownName, setOwnName] = createSignal<string>();

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const secrets = Object.fromEntries(
      [...form.entries()]
        .filter(([k]) => k.startsWith("secret:"))
        .map(([k, v]) => [k.slice("secret:".length), String(v)]),
    );
    const name = String(form.get("name")).trim();
    const credential = credentialFrom(form, recipe()?.autoLogin === true);
    const ok = await save.run(() =>
      props.account
        ? api.updateAccount(props.account.id, { name, secrets, ...credential })
        : api.createAccount({
            recipeId: recipeId(),
            name,
            secrets,
            ...credential,
            startDate: startDateFrom(form),
          }),
    );
    if (ok) props.onDone();
  };

  return (
    <Dialog
      open
      title={props.account ? m.account_edit() : m.account_add()}
      onClose={props.onDone}
      actions={
        <>
          <Show when={props.account}>
            <Button
              variant="ghost"
              class="me-auto text-danger"
              onClick={() => setConfirmDelete(true)}
            >
              {m.delete()}
            </Button>
          </Show>
          <Button variant="outline" onClick={props.onDone}>
            {m.cancel()}
          </Button>
          <Button type="submit" form="account-form" disabled={save.running()}>
            {m.save()}
          </Button>
        </>
      }
    >
      <form id="account-form" class="flex flex-col gap-4" onSubmit={submit}>
        <ErrorMessage text={save.error()} />
        <Show when={props.account?.secretsUnreadable}>
          <p class="text-danger">{m.account_secrets_unreadable()}</p>
        </Show>
        <RecipePicker
          recipes={byName()}
          value={recipeId()}
          locked={Boolean(props.account)}
          onChange={setRecipeId}
        />
        <Input
          label={m.field_name()}
          name="name"
          required
          {...RAW_INPUT}
          value={ownName() ?? props.account?.name ?? recipe()?.name ?? ""}
          onChange={(e) => setOwnName(e.currentTarget.value || undefined)}
        />
        <AccessFields account={props.account} recipe={recipe()} />
        <Show when={!props.account}>
          <StartChoice />
        </Show>
        <Show when={recipe()?.readme}>
          {(readme) => (
            <details class="rounded-lg border border-border px-4 py-3">
              <summary class="cursor-pointer font-medium">{m.requirements()}</summary>
              <Markdown text={readme()} class="mt-3 text-muted-foreground" />
            </details>
          )}
        </Show>
      </form>
      <Show when={confirmDelete() && props.account}>
        {(account) => (
          <ConfirmDialog
            title={m.account_delete_title()}
            text={m.account_delete_question({ name: account().name })}
            confirmLabel={m.delete()}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={async () => {
              await api.deleteAccount(account().id);
              props.onDone();
            }}
          />
        )}
      </Show>
    </Dialog>
  );
};
