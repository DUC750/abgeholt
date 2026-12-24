/** Rezeptliste für Anzeigenamen, ohne die Seite am Laden zu blockieren; Fehler fallen auf rohe Kennungen zurück. */
import { createSignal, onSettled } from "solid-js";
import { api, type Recipe } from "./api.ts";

export function createRecipes() {
  const [recipes, setRecipes] = createSignal<Recipe[]>([]);
  onSettled(() => {
    void api
      .recipes()
      .then((result) => setRecipes(result.data))
      .catch(() => {});
  });
  return recipes;
}
