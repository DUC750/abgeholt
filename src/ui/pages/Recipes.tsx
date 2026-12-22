import { Code, Globe, MapPin, Plug, Plus, Search, Sparkles, Trash2, Wrench } from "lucide";
import { createMemo, createSignal, Errored, For, Loading, Show } from "solid-js";
import { recipePathFromId } from "../../recipe/recipe-path.ts";
import { api, type Recipe } from "../api.ts";
import { countryName, hue, matches, shortDescription } from "../catalog.ts";
import { Badge } from "../components/badge.tsx";
import { Button } from "../components/button.tsx";
import { cn } from "../components/cn.ts";
import { Dialog } from "../components/dialog.tsx";
import { Icon } from "../components/icon.tsx";
import { loginMethodLabel } from "../login-method.ts";
import { createAccountFor } from "../navigation.ts";
import { m } from "../paraglide/messages.js";
import { getLocale } from "../paraglide/runtime.js";
import { CreateRecipe } from "./CreateRecipe.tsx";
import { Markdown } from "./Markdown.tsx";
import {
  ConfirmDialog,
  createAction,
  ErrorMessage,
  LoadingArea,
  LoadingText,
  PageHeader,
} from "./Shared.tsx";
import { Submission } from "./Submission.tsx";

type Filter = "all" | "used" | "own" | "browser" | "api";

const FILTERS: { value: Filter; name: () => string }[] = [
  { value: "all", name: m.filter_all },
  { value: "used", name: m.filter_used },
  { value: "own", name: m.filter_own },
  { value: "browser", name: m.kind_browser },
  { value: "api", name: m.kind_api },
];

/** Wert des Länderfilters für Rezepte ohne Land (recipes/global/); ein Land hat zwei Buchstaben */
const GLOBAL = "global";

/** Land eines Rezepts in der Sprache der Oberfläche, „Global“ ohne Land */
const countryLabel = (country: string | null) =>
  country === null || country === GLOBAL ? m.country_global() : countryName(country, getLocale());

// i18n-ignore: Adresse des Repos
const SOURCE_URL = "https://github.com/Speicherstadt/abgeholt/tree/main/recipes/";

export const Recipes = () => {
  const recipes = createMemo(() => api.recipes());
  const accounts = createMemo(() => api.accounts());
  const [query, setQuery] = createSignal("");
  const [filter, setFilter] = createSignal<Filter>("all");
  const [country, setCountry] = createSignal("");
  const [openRecipe, setOpenRecipe] = createSignal<Recipe | null>(null);
  const [createFor, setCreateFor] = createSignal<string | null>(null);

  /** Länder, für die es Rezepte gibt, nach Namen; Global zuletzt */
  const countries = () =>
    [...new Set(recipes().data.map((r) => r.country ?? GLOBAL))].sort((a, b) =>
      a === GLOBAL ? 1 : b === GLOBAL ? -1 : countryLabel(a).localeCompare(countryLabel(b)),
    );
  const accountCount = (id: string) => accounts().filter((a) => a.recipeId === id).length;
  const filtered = () =>
    recipes()
      .data.filter((r) => matches(r, query()))
      .filter((r) =>
        filter() === "used"
          ? accountCount(r.id) > 0
          : filter() === "own"
            ? r.origin === "own"
            : filter() === "all"
              ? true
              : r.kind === filter(),
      )
      .filter((r) => !country() || (r.country ?? GLOBAL) === country())
      .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <PageHeader
        title={m.recipes_title()}
        description={m.recipes_intro()}
        actions={
          <Button onClick={() => setCreateFor(query())}>
            <Icon icon={Plus} />
            {m.recipe_create()}
          </Button>
        }
      />
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label class="relative flex-1">
          <span class="sr-only">{m.catalog_search()}</span>
          <Icon
            icon={Search}
            class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            value={query()}
            placeholder={m.catalog_search_placeholder()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            class="h-9 w-full min-w-0 rounded-md border border-control-border bg-background ps-9 pe-3 outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-foreground max-md:h-11"
          />
        </label>
        {/* Die Meldung steht einmal, bei den Karten; hier bleibt die leere Auswahl */}
        <Errored fallback={<CountrySelect countries={[]} onChange={setCountry} />}>
          <Loading fallback={<CountrySelect countries={[]} onChange={setCountry} />}>
            <CountrySelect countries={countries()} onChange={setCountry} />
          </Loading>
        </Errored>
        <fieldset
          aria-label={m.catalog_filter()}
          class="grid grid-cols-5 gap-0.5 rounded-md border border-border bg-background p-0.5"
        >
          <For each={FILTERS}>
            {(f) => (
              <button
                type="button"
                aria-pressed={filter() === f.value ? "true" : "false"}
                onClick={() => setFilter(f.value)}
                class={cn(
                  "h-7 min-w-0 rounded-sm px-1 text-meta leading-tight transition-colors focus-visible:outline-2 focus-visible:outline-foreground max-md:h-10 md:whitespace-nowrap md:px-3",
                  filter() === f.value
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {f.name()}
              </button>
            )}
          </For>
        </fieldset>
      </div>
      <LoadingArea fallback={<LoadingText />}>
        <For each={recipes().errors}>
          {(e) => <ErrorMessage text={m.recipe_not_loaded({ id: e.id, message: e.message })} />}
        </For>
        <Show when={filtered().length === 0 && query().trim()}>
          <p class="text-muted-foreground" role="status">
            {m.catalog_no_matches({ query: query().trim() })}
          </p>
        </Show>
        <ul class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <For each={filtered()}>
            {(recipe) => (
              <li>
                <Card
                  recipe={recipe}
                  accountCount={accountCount(recipe.id)}
                  onOpen={() => setOpenRecipe(recipe)}
                />
              </li>
            )}
          </For>
          <li>
            <button
              type="button"
              onClick={() => setCreateFor(query())}
              class="flex h-full min-h-32 w-full flex-col items-start justify-center gap-1.5 rounded-lg border border-dashed border-border p-4 text-start transition-colors hover:border-foreground/30 hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-foreground"
            >
              <span class="flex items-center gap-2 font-semibold">
                <Icon icon={Sparkles} />
                {m.catalog_missing_title()}
              </span>
              <span class="text-muted-foreground">{m.catalog_missing_text()}</span>
            </button>
          </li>
        </ul>
      </LoadingArea>
      <Show when={openRecipe()}>
        {(r) => (
          <Details
            recipe={r()}
            accountCount={accountCount(r().id)}
            onClose={() => setOpenRecipe(null)}
          />
        )}
      </Show>
      <Show when={createFor() !== null}>
        <CreateRecipe portal={createFor() ?? ""} onClose={() => setCreateFor(null)} />
      </Show>
    </>
  );
};

/** Filter nach Land, schlicht wie die Suche daneben; nur Länder, für die es Rezepte gibt */
const CountrySelect = (props: { countries: string[]; onChange: (country: string) => void }) => (
  <label class="flex">
    <span class="sr-only">{m.catalog_country()}</span>
    <select
      onChange={(e) => props.onChange(e.currentTarget.value)}
      class="h-9 w-full min-w-0 rounded-md border border-control-border bg-background px-3 outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-foreground max-md:h-11"
    >
      <option value="">{m.catalog_country_all()}</option>
      <For each={props.countries}>{(c) => <option value={c}>{countryLabel(c)}</option>}</For>
    </select>
  </label>
);

/** Kachel mit dem Anfangsbuchstaben, in einem Farbton je Rezept */
const Tile = (props: { recipe: Recipe; large?: boolean }) => (
  <span
    aria-hidden="true"
    style={{
      "background-color": `oklch(var(--tile-background) ${hue(props.recipe.id)})`,
      color: `oklch(var(--tile-foreground) ${hue(props.recipe.id)})`,
    }}
    class={cn(
      "flex shrink-0 items-center justify-center rounded-lg font-semibold",
      props.large ? "size-12 text-brand" : "size-10 text-title",
    )}
  >
    {props.recipe.name.slice(0, 1).toUpperCase()}
  </span>
);

const RecipeBadges = (props: { recipe: Recipe; accountCount: number; full?: boolean }) => (
  <span class="flex flex-wrap items-center gap-1.5">
    <Badge>
      <Icon icon={props.recipe.kind === "api" ? Plug : Globe} size={12} />
      {props.recipe.kind === "api" ? m.kind_api() : m.kind_browser()}
    </Badge>
    <Badge>
      <Icon icon={MapPin} size={12} />
      {countryLabel(props.recipe.country)}
    </Badge>
    <Show when={props.recipe.origin === "own"}>
      <Badge tone="warning">
        <Icon icon={Wrench} size={12} />
        {m.catalog_own()}
      </Badge>
    </Show>
    <Show when={props.accountCount > 0}>
      <Badge tone="success">{m.filter_used()}</Badge>
    </Show>
    <Show when={props.full && props.recipe.autoLogin}>
      <Badge>{m.catalog_auto_login()}</Badge>
    </Show>
  </span>
);

const Card = (props: { recipe: Recipe; accountCount: number; onOpen: () => void }) => (
  <button
    type="button"
    onClick={props.onOpen}
    class="flex h-full w-full flex-col gap-3 rounded-lg border border-border p-4 text-start transition-colors hover:border-foreground/30 hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-foreground"
  >
    <span class="flex items-start gap-3">
      <Tile recipe={props.recipe} />
      <span class="flex min-w-0 flex-1 flex-col gap-1">
        <span class="truncate font-semibold text-title">{props.recipe.name}</span>
        <RecipeBadges recipe={props.recipe} accountCount={props.accountCount} />
      </span>
    </span>
    <span class="line-clamp-2 text-muted-foreground">{shortDescription(props.recipe.readme)}</span>
  </button>
);

/** Anmeldewege des Rezepts: was Abgeholt selbst kann und was nur im Login-Fenster geht */
const LoginMethods = (props: { recipe: Recipe }) => {
  const labels = (mode: "auto" | "window") =>
    props.recipe.loginMethods
      .filter((o) => o.mode === mode)
      .map((o) => loginMethodLabel(o.method))
      .join(", ");
  return (
    <div class="text-meta text-muted-foreground">
      <Show when={labels("auto")}>
        <p>{m.catalog_login_auto({ methods: labels("auto") })}</p>
      </Show>
      <Show when={labels("window")}>
        <p>{m.catalog_login_window({ methods: labels("window") })}</p>
      </Show>
      <Show when={props.recipe.loginMethods.length === 0}>
        <p>{m.catalog_login_window_all()}</p>
      </Show>
    </div>
  );
};

const Details = (props: { recipe: Recipe; accountCount: number; onClose: () => void }) => {
  const isOwn = () => props.recipe.origin === "own";
  const [source, setSource] = createSignal<string | null>(null);
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const sourceAction = createAction();
  return (
    <Dialog
      open
      width="wide"
      title={props.recipe.name}
      onClose={props.onClose}
      actions={
        <>
          <Show
            when={isOwn()}
            fallback={
              <a
                class="me-auto self-center text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                href={`${SOURCE_URL}${recipePathFromId(props.recipe.id)}`}
                target="_blank"
                rel="noopener"
              >
                {m.catalog_source()}
              </a>
            }
          >
            <div class="me-auto flex gap-2">
              <Button
                variant="outline"
                disabled={sourceAction.running()}
                onClick={() =>
                  void sourceAction.run(async () =>
                    setSource(source() ? null : (await api.recipeSource(props.recipe.id)).source),
                  )
                }
              >
                <Icon icon={Code} />
                {source() ? m.catalog_source_hide() : m.catalog_source()}
              </Button>
              <Button variant="outline" onClick={() => setConfirmDelete(true)}>
                <Icon icon={Trash2} />
                {m.delete()}
              </Button>
            </div>
          </Show>
          <Button variant="outline" onClick={props.onClose}>
            {m.close()}
          </Button>
          <Button onClick={() => createAccountFor(props.recipe.id)}>
            <Icon icon={Plus} />
            {m.account_add()}
          </Button>
        </>
      }
    >
      <div class="flex flex-col gap-4">
        <div class="flex items-center gap-3">
          <Tile recipe={props.recipe} large />
          <div class="flex min-w-0 flex-col gap-1">
            <RecipeBadges recipe={props.recipe} accountCount={props.accountCount} full />
            <span class="font-mono text-meta text-muted-foreground" translate="no">
              {props.recipe.id} · v{props.recipe.version}
            </span>
          </div>
        </div>
        <Show when={isOwn()}>
          <p class="rounded-md bg-warning-surface px-3 py-2 text-warning">{m.catalog_own_hint()}</p>
        </Show>
        <ErrorMessage text={sourceAction.error()} />
        <Show when={isOwn()}>
          <Submission id={props.recipe.id} />
        </Show>
        <Show when={props.recipe.kind === "browser"}>
          <LoginMethods recipe={props.recipe} />
        </Show>
        <Show when={props.recipe.hosts.length > 0}>
          <p class="text-meta text-muted-foreground">
            {m.catalog_hosts()}{" "}
            <span class="font-mono" translate="no">
              {props.recipe.hosts.join(", ")}
            </span>
          </p>
        </Show>
        <Show
          when={source()}
          fallback={
            <Show when={props.recipe.readme}>{(readme) => <Markdown text={readme()} />}</Show>
          }
        >
          {(q) => (
            <pre
              class="max-h-[60dvh] overflow-auto rounded-md bg-muted p-3 font-mono text-meta"
              translate="no"
            >
              {q()}
            </pre>
          )}
        </Show>
      </div>
      <Show when={confirmDelete()}>
        <ConfirmDialog
          title={m.catalog_delete_title({ name: props.recipe.name })}
          text={m.catalog_delete_text()}
          confirmLabel={m.delete()}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await api.deleteRecipe(props.recipe.id);
            location.reload();
          }}
        />
      </Show>
    </Dialog>
  );
};

/** Der Weg zum eigenen Rezept: Agent verbinden, Auftrag geben, im Fenster anmelden */
