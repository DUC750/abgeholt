/** Rezepte, wie die App sie geladen hat. Teil von createService (../service.ts). */
import { countryOfRecipe } from "../../recipe/recipe-path.ts";
import type { Ctx } from "./context.ts";

export function listRecipes(c: Ctx) {
  const { recipes } = c;
  return [...recipes.values()].map(({ recipe, readme }) => ({
    id: recipe.id,
    name: recipe.name,
    version: recipe.version,
    kind: recipe.kind,
    secrets: recipe.secrets ?? [],
    /** Zusätzliche Dokumentarten neben Rechnungen (`invoice`), mit Anzeigename deutsch und englisch */
    documentKinds: recipe.documentKinds ?? [],
    /** Kann sich mit hinterlegten Zugangsdaten selbst anmelden */
    autoLogin: recipe.kind === "browser" && typeof recipe.login === "function",
    readme,
    /** own: im Datenordner, von dir oder deinem Agenten; überdeckt ein eingebautes gleicher Kennung */
    origin: (c.state.own.has(recipe.id) ? "own" : "builtin") as "own" | "builtin",
    hosts: recipe.hosts ?? [],
    /** Land aus dem Ordner bzw. der Kennung (`amazon-de` → `de`); null für ein globales Rezept */
    country: countryOfRecipe(recipe.id),
  }));
}

/** Ladefehler: eingebaute beim Start, eigene beim letzten Laden */
export function recipeErrors(c: Ctx) {
  return [...(c.options.recipeErrors ?? []), ...c.state.ownErrors];
}
