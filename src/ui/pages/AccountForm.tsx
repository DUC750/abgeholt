/** Formular „Konto anlegen“ und „Konto bearbeiten“, mit Geheimnissen und Zugangsdaten. */
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";
import { type Account, api, type Recipe } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Input } from "../components/input.tsx";
import { Select } from "../components/select.tsx";
import { m } from "../paraglide/messages.js";
import { LoginFields, RAW_INPUT } from "./AccountLogin.tsx";
import { Markdown } from "./Markdown.tsx";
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

/** Anmeldeweg aus dem Formular; ohne Feld (nur ein Weg) bleibt alles, wie es ist, ein leeres vergisst die Wahl */
function loginMethodFrom(form: FormData) {
  const loginMethod = form.get("loginMethod");
  return loginMethod === null ? {} : { loginMethod: String(loginMethod) || null };
}

/** Zugangsdaten-Felder der Änderung; ein Weg im Login-Fenster zeigt keine, dann bleiben die gespeicherten */
function credentialFrom(form: FormData) {
  if (!form.has("credentialMode")) return {};
  if (form.get("credentialMode") !== "source") return { credentialMode: "stored" as const };
  return {
    credentialMode: "source" as const,
    credentialTemplate: String(form.get("credentialTemplate") ?? ""),
    credentialRef: String(form.get("credentialRef") ?? "").trim(),
  };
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

export const AccountForm = (props: {
  recipes: Recipe[];
  account: Account | null;
  /** Aus dem Katalog vorgewählt */
  recipeId?: string;
  onDone: () => void;
}) => {
  /** Nach Namen sortiert, wie die Seite „Rezepte“; ihr erstes Rezept ist die Vorauswahl */
  const byName = createMemo(() => [...props.recipes].sort((a, b) => a.name.localeCompare(b.name)));
  const [recipeId, setRecipeId] = createSignal(
    props.account?.recipeId ?? props.recipeId ?? byName()[0]?.id ?? "",
  );
  const recipe = () => props.recipes.find((r) => r.id === recipeId());
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const save = createAction();

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const secrets = Object.fromEntries(
      [...form.entries()]
        .filter(([k]) => k.startsWith("secret:"))
        .map(([k, v]) => [k.slice("secret:".length), String(v)]),
    );
    const name = String(form.get("name")).trim();
    const credential = { ...loginMethodFrom(form), ...credentialFrom(form) };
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
        <Select
          label={m.field_recipe()}
          name="recipeId"
          disabled={Boolean(props.account)}
          onChange={(e) => setRecipeId(e.currentTarget.value)}
        >
          <For each={byName()}>
            {(r) => (
              <option value={r.id} selected={r.id === recipeId()}>
                {r.name} ({r.kind === "api" ? m.kind_api() : m.kind_browser()})
              </option>
            )}
          </For>
        </Select>
        <Input
          label={m.field_name()}
          name="name"
          required
          {...RAW_INPUT}
          value={props.account?.name ?? recipe()?.name ?? ""}
        />
        <Show when={recipe()?.kind === "browser" ? recipe() : undefined}>
          {(browserRecipe) => <LoginFields account={props.account} recipe={browserRecipe()} />}
        </Show>
        <For each={recipe()?.secrets ?? []}>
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
