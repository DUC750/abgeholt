/** Rezepte, wie die App sie geladen hat. Teil von createService (../service.ts). */
import {
  canLogInAutomatically,
  defaultLoginMethod,
  offeredLoginMethods,
} from "../../recipe/login-methods.ts";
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
    /** Kann sich mit hinterlegten Zugangsdaten selbst anmelden */
    autoLogin: canLogInAutomatically(recipe),
    /** Anmeldewege des Portals; leer: nur im Login-Fenster, das Rezept nennt keine */
    loginMethods: offeredLoginMethods(recipe),
    /** Weg eines Kontos, an dem keiner gewählt ist */
    defaultLoginMethod: defaultLoginMethod(offeredLoginMethods(recipe))?.method ?? null,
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
