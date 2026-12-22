/** Anmeldung im Kontoformular: Anmeldeweg wählen, darunter nur die Zugangsdaten, die er braucht. */
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { type Account, api, type Recipe } from "../api.ts";
import { Input } from "../components/input.tsx";
import { Select } from "../components/select.tsx";
import { loginMethodLabel } from "../login-method.ts";
import { m } from "../paraglide/messages.js";
import { getLocale } from "../paraglide/runtime.js";
import { Markdown } from "./Markdown.tsx";
import { LoadingArea, LoadingText } from "./Shared.tsx";

/** Felder ohne Rechtschreibprüfung und Großschreibung: Namen, Tokens, Codes */
export const RAW_INPUT = { spellcheck: "false", autocapitalize: "off" } as const;

type LoginMethod = Recipe["loginMethods"][number]["method"];

const StoredCredentials = (props: {
  method: LoginMethod;
  savedHint: (name: string) => string | undefined;
}) => (
  <fieldset class="flex flex-col gap-3 rounded-lg border border-border p-4">
    <legend class="px-1 font-medium">{m.auto_login_title()}</legend>
    <p class="text-muted-foreground">{m.auto_login_hint()}</p>
    <Input
      label={m.field_user()}
      name="secret:login.username"
      autocomplete="off"
      {...RAW_INPUT}
      hint={props.savedHint("login.username")}
    />
    <Show when={props.method === "password"}>
      <Input
        label={m.field_password()}
        name="secret:login.password"
        type="password"
        autocomplete="new-password"
        hint={props.savedHint("login.password")}
      />
      <Input
        label={m.field_totp()}
        name="secret:login.totp"
        type="password"
        autocomplete="off"
        {...RAW_INPUT}
        hint={props.savedHint("login.totp") ?? m.totp_hint()}
      />
    </Show>
  </fieldset>
);

/**
 * Wie CREDENTIAL_REF_PATTERN in src/server/credential-sources.ts, als pattern-Attribut (v-Flag: - maskiert);
 * Leerzeichen am Rand erlaubt, weil credentialFrom den Verweis vor dem Senden kürzt.
 */
const CREDENTIAL_REF_PATTERN = "\\s*[A-Za-z0-9._:][A-Za-z0-9._:\\-]{0,199}\\s*";

const local = (text: { de: string; en: string }) => (getLocale() === "en" ? text.en : text.de);

/** Vorlage und Verweis für „Aus einer Quelle“; der Verweis wird aus den hosts des Rezepts nur vorgeschlagen. */
const SourceTemplates = (props: { account: Account | null; recipe: Recipe | undefined }) => {
  const templates = createMemo(() => api.credentialSources());
  const [templateId, setTemplateId] = createSignal(props.account?.credentialTemplate ?? "");
  const [ref, setRef] = createSignal(props.account?.credentialRef ?? props.recipe?.hosts[0] ?? "");
  // Beim Anlegen folgt der Vorschlag dem gewählten Rezept; beim Bearbeiten bleibt der bestätigte Verweis stehen
  createEffect(
    () => (props.account ? null : (props.recipe ?? null)),
    (recipe) => {
      if (recipe) setRef(recipe.hosts[0] ?? "");
    },
  );
  const activeId = () => templateId() || templates()[0]?.id || "";
  const active = () => templates().find((t) => t.id === activeId());
  return (
    <div class="flex flex-col gap-3 rounded-lg border border-border p-4">
      <p class="text-muted-foreground">{m.credential_source_hint()}</p>
      <LoadingArea fallback={<LoadingText />}>
        <Show
          when={templates().length > 0}
          fallback={<p class="text-muted-foreground">{m.credential_source_none()}</p>}
        >
          <Select
            label={m.credential_source_select()}
            name="credentialTemplate"
            onChange={(e) => setTemplateId(e.currentTarget.value)}
          >
            <For each={templates()}>
              {(s) => (
                <option value={s.id} selected={s.id === activeId()}>
                  {s.name}
                </option>
              )}
            </For>
          </Select>
          <Show when={active()?.description}>
            {(description) => <p class="text-muted-foreground">{local(description())}</p>}
          </Show>
          <Input
            label={m.credential_source_ref()}
            name="credentialRef"
            required
            {...RAW_INPUT}
            pattern={CREDENTIAL_REF_PATTERN}
            value={ref()}
            hint={m.credential_source_ref_hint()}
            onInput={(event) => {
              event.currentTarget.setCustomValidity("");
              setRef(event.currentTarget.value);
            }}
            // Die Regel des Servers schon hier, damit die Meldung am Feld steht und nicht oben außer Sicht
            onInvalid={(event) => {
              if (event.currentTarget.validity.patternMismatch)
                event.currentTarget.setCustomValidity(m.error_credential_ref_invalid());
            }}
          />
          <Show when={active()?.readme}>
            {(readme) => (
              <details class="rounded-lg border border-border px-4 py-3">
                <summary class="cursor-pointer font-medium">
                  {m.credential_source_requirements()}
                </summary>
                <Markdown text={readme()} class="mt-3 text-muted-foreground" />
              </details>
            )}
          </Show>
        </Show>
      </LoadingArea>
    </div>
  );
};

/** Zugangsdaten für einen automatischen Weg: am Konto gespeichert oder aus einer Quelle. */
const CredentialFields = (props: {
  account: Account | null;
  recipe: Recipe;
  method: LoginMethod;
}) => {
  const [mode, setMode] = createSignal<"stored" | "source">(
    props.account?.credentialMode ?? "stored",
  );
  const savedHint = (name: string) =>
    props.account?.secretNames.includes(name) ? m.saved_deletable() : undefined;
  return (
    <>
      <Show when={props.method === "email-code"}>
        <p class="text-muted-foreground">{m.login_email_code_hint()}</p>
      </Show>
      <Show when={props.method === "sms-code"}>
        <p class="text-muted-foreground">{m.login_sms_code_hint()}</p>
      </Show>
      <Select
        label={m.credential_mode_label()}
        name="credentialMode"
        onChange={(e) => setMode(e.currentTarget.value === "source" ? "source" : "stored")}
      >
        <option value="stored" selected={mode() === "stored"}>
          {m.credential_mode_stored()}
        </option>
        <option value="source" selected={mode() === "source"}>
          {m.credential_mode_source()}
        </option>
      </Select>
      <Show
        when={mode() === "source"}
        fallback={<StoredCredentials method={props.method} savedHint={savedHint} />}
      >
        <SourceTemplates account={props.account} recipe={props.recipe} />
      </Show>
    </>
  );
};

/**
 * Auswahl „Anmeldung“ mit allen Wegen des Rezepts und den Feldern des gewählten. Bei nur einem Weg entfällt die
 * Auswahl, außer der gespeicherte Weg ist weggefallen: Dann soll der Nutzer den neuen bewusst speichern.
 */
export const LoginFields = (props: { account: Account | null; recipe: Recipe }) => {
  // Mit Rezept: Nach einem Wechsel des Rezepts gilt dessen Vorgabe, nicht die Wahl beim vorigen
  const [picked, setPicked] = createSignal<{ recipeId: string; method: string } | null>(null);
  const pickedHere = () => (picked()?.recipeId === props.recipe.id ? picked()!.method : null);
  const offered = () => props.recipe.loginMethods;
  const saved = () => props.account?.loginMethod ?? null;
  const find = (method: string | null) => offered().find((o) => o.method === method);
  const active = () => find(pickedHere()) ?? find(saved()) ?? find(props.recipe.defaultLoginMethod);
  const gone = () => {
    const method = saved();
    return method && !find(method) ? method : null;
  };
  return (
    <>
      <Show when={gone()}>
        {(method) => (
          <p class="rounded-md bg-warning-surface px-3 py-2 text-warning">
            {m.login_method_gone({ method: loginMethodLabel(method()) })}
          </p>
        )}
      </Show>
      <Show when={gone() && offered().length === 0}>
        <input type="hidden" name="loginMethod" value="" />
      </Show>
      <Show when={offered().length > 1 || (gone() && offered().length > 0)}>
        <Select
          label={m.login_method_label()}
          name="loginMethod"
          onChange={(e) => setPicked({ recipeId: props.recipe.id, method: e.currentTarget.value })}
        >
          <For each={offered()}>
            {(o) => (
              <option value={o.method} selected={o.method === active()?.method}>
                {o.mode === "window"
                  ? m.login_method_window_option({ method: loginMethodLabel(o.method) })
                  : loginMethodLabel(o.method)}
              </option>
            )}
          </For>
        </Select>
      </Show>
      <Show
        when={active()?.mode === "auto" ? active()?.method : undefined}
        fallback={
          <p class="text-muted-foreground">{active() ? m.login_window_only() : m.browser_hint()}</p>
        }
      >
        {(method) => (
          <>
            <p class="text-muted-foreground">{m.browser_hint()}</p>
            <CredentialFields account={props.account} recipe={props.recipe} method={method()} />
          </>
        )}
      </Show>
    </>
  );
};
