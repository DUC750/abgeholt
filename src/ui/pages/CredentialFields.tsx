/** Automatische Anmeldung im Kontodialog: Zugangsdaten hier eingeben oder aus einer Quelle holen. */
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { type Account, api, type CredentialSource, type Recipe } from "../api.ts";
import { Input } from "../components/input.tsx";
import { Select } from "../components/select.tsx";
import { m } from "../paraglide/messages.js";
import { getLocale } from "../paraglide/runtime.js";
import { Markdown } from "./Markdown.tsx";
import { Empty, LoadingArea, LoadingText } from "./Shared.tsx";

/** Felder ohne Rechtschreibprüfung und Großschreibung: Namen, Tokens, Codes */
export const RAW_INPUT = { spellcheck: "false", autocapitalize: "off" } as const;

type Mode = "stored" | "source";

/** Zugangsdaten-Felder der Änderung aus dem Formular; nur für Rezepte mit automatischer Anmeldung. */
export function credentialFrom(form: FormData, autoLogin: boolean) {
  if (!autoLogin) return {};
  const mode = form.get("credentialMode");
  if (mode === "stored") return { credentialMode: "stored" as const };
  const template = form.get("credentialTemplate");
  // Ohne Wahl oder ohne Vorlage im Formular (nicht geladen, keine da) bleibt am Konto alles, wie es ist
  if (mode !== "source" || template === null) return {};
  return {
    credentialMode: "source" as const,
    credentialTemplate: String(template),
    credentialRef: String(form.get("credentialRef") ?? "").trim(),
  };
}

const StoredFields = (props: { savedHint: (name: string) => string | undefined }) => (
  <>
    <p class="text-muted-foreground">{m.credential_stored_hint()}</p>
    <Input
      label={m.field_user()}
      name="secret:login.username"
      autocomplete="off"
      {...RAW_INPUT}
      hint={props.savedHint("login.username")}
    />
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
  </>
);

/**
 * Wie CREDENTIAL_REF_PATTERN in src/server/credential-sources.ts, als pattern-Attribut (v-Flag: - maskiert);
 * Leerzeichen am Rand erlaubt, weil credentialFrom den Verweis vor dem Senden kürzt.
 */
const CREDENTIAL_REF_PATTERN = "\\s*[A-Za-z0-9._:][A-Za-z0-9._:\\-]{0,199}\\s*";

const local = (text: { de: string; en: string }) => (getLocale() === "en" ? text.en : text.de);

/** Vorlage und Verweis für „Aus einer Quelle“; der Verweis wird aus den hosts des Rezepts nur vorgeschlagen. */
const SourceFields = (props: {
  templates: CredentialSource[];
  account: Account | null;
  recipe: Recipe | undefined;
}) => {
  const [templateId, setTemplateId] = createSignal(props.account?.credentialTemplate ?? "");
  const [ref, setRef] = createSignal(props.account?.credentialRef ?? props.recipe?.hosts[0] ?? "");
  // Beim Anlegen folgt der Vorschlag dem gewählten Rezept; beim Bearbeiten bleibt der bestätigte Verweis stehen
  createEffect(
    () => (props.account ? null : (props.recipe ?? null)),
    (recipe) => {
      if (recipe) setRef(recipe.hosts[0] ?? "");
    },
  );
  const activeId = () => templateId() || props.templates[0]?.id || "";
  const active = () => props.templates.find((t) => t.id === activeId());
  return (
    <>
      <p class="text-muted-foreground">{m.credential_source_hint()}</p>
      <Select
        label={m.credential_source_select()}
        name="credentialTemplate"
        hint={active()?.description ? local(active()!.description!) : undefined}
        onChange={(e) => setTemplateId(e.currentTarget.value)}
      >
        <For each={props.templates}>
          {(s) => (
            <option value={s.id} selected={s.id === activeId()}>
              {s.name}
            </option>
          )}
        </For>
      </Select>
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
    </>
  );
};

/** Die Wahl „Hier eingeben“ oder „Aus einer Quelle“; die Überschrift darüber ist die des Kastens */
const ModeChoice = (props: {
  mode: Mode;
  sourceLocked: boolean;
  onChange: (mode: Mode) => void;
}) => {
  const option = (value: Mode, label: () => string, locked: () => boolean) => (
    <label class="flex items-center gap-2 max-md:min-h-11">
      <input
        type="radio"
        class="size-4 shrink-0 accent-primary max-md:size-5"
        name="credentialMode"
        value={value}
        checked={props.mode === value}
        disabled={locked()}
        onChange={() => props.onChange(value)}
      />
      <span class={locked() ? "text-muted-foreground" : undefined}>{label()}</span>
    </label>
  );
  return (
    <div role="radiogroup" aria-label={m.credential_mode_label()} class="flex flex-wrap gap-x-6">
      {option("stored", m.credential_mode_stored, () => false)}
      {option("source", m.credential_mode_source, () => props.sourceLocked)}
    </div>
  );
};

/** Ein Kasten für Rezepte mit automatischer Anmeldung, die Wahl als erstes Feld. */
export const CredentialFields = (props: {
  account: Account | null;
  recipe: Recipe | undefined;
}) => {
  const templates = createMemo(() => api.credentialSources());
  const [mode, setMode] = createSignal<Mode>(props.account?.credentialMode ?? "stored");
  // Ein Konto, das schon eine Quelle nutzt, behält seine Wahl, auch wenn gerade keine Vorlage da ist
  const usesSource = () => props.account?.credentialMode === "source";
  const savedHint = (name: string) =>
    props.account?.secretNames.includes(name) ? m.saved_deletable() : undefined;
  return (
    <fieldset class="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-4">
      <legend class="px-1 font-medium">{m.auto_login_title()}</legend>
      <p class="text-muted-foreground">{m.auto_login_hint()}</p>
      <LoadingArea
        fallback={<ModeChoice mode={mode()} sourceLocked={!usesSource()} onChange={setMode} />}
      >
        <ModeChoice
          mode={mode()}
          sourceLocked={templates().length === 0 && !usesSource()}
          onChange={setMode}
        />
        <Show when={templates().length === 0}>
          <Empty>{usesSource() ? m.credential_source_missing() : m.credential_source_none()}</Empty>
        </Show>
      </LoadingArea>
      <Show when={mode() === "source"} fallback={<StoredFields savedHint={savedHint} />}>
        <LoadingArea repeat fallback={<LoadingText />}>
          <Show when={templates().length > 0}>
            <SourceFields templates={templates()} account={props.account} recipe={props.recipe} />
          </Show>
        </LoadingArea>
      </Show>
    </fieldset>
  );
};
