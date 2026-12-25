/** Ein Dienst mit einem Rezept in eigenem Datenordner, für Tests rund um Abrufe */
import { defineApiRecipe, type Recipe } from "../src/recipe/contract.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type ServiceOptions } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";

export const emptyRecipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  async listInvoices() {
    return [];
  },
  async download() {
    throw new Error("nichts zu laden");
  },
});

export async function runService(
  recipe: Recipe = emptyRecipe,
  options: Partial<ServiceOptions> = {},
) {
  const t = await testDir("runs");
  const db = openDb(`${t.dir}/abgeholt.db`);
  const service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([[recipe.id, { recipe, readme: null }]]),
    cipher: await loadCipher(t.dir),
    ...options,
  });
  return {
    db,
    dir: t.dir,
    service,
    async cleanup() {
      await service.idle();
      db.$client.close();
      await t.cleanup();
    },
  };
}
