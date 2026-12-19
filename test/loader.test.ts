/** Laden der eingebauten Rezepte aus den Länderordnern: Kennung aus dem Pfad, gleich der id im Rezept. */
import { existsSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRecipes } from "../src/recipe/loader.ts";
import { recipeIdFromPath } from "../src/recipe/recipe-path.ts";
import { testDir } from "./helpers.ts";

const recipe = (id: string) => `export default {
  id: "${id}",
  name: "${id}",
  version: "1.0.0",
  kind: "api",
  async listInvoices() { return []; },
  async download() { return { bytes: new Uint8Array() }; },
};
`;

async function put(dir: string, folder: string, id: string) {
  await mkdir(join(dir, folder), { recursive: true });
  await writeFile(join(dir, folder, "recipe.ts"), recipe(id));
}

describe("Rezepte aus den Länderordnern laden", () => {
  it("bildet die Kennung aus dem Pfad und meldet, was nicht passt", async () => {
    const { dir, cleanup } = await testDir("loader");
    try {
      await put(dir, "de/probe", "probe-de");
      await put(dir, "uk/probe", "probe-uk");
      await put(dir, "global/probe", "probe");
      await put(dir, "de/falsch", "falsch");
      await put(dir, "global/doppelt-de", "doppelt-de");
      await put(dir, "flach-de", "flach-de");
      await writeFile(join(dir, "de", "README.md"), "kein Rezept");
      await writeFile(join(dir, "global", "probe", "README.md"), "# Probe");

      const { recipes, errors } = await loadRecipes(dir);
      expect([...recipes.keys()].sort()).toEqual(["probe", "probe-de", "probe-uk"]);
      expect(recipes.get("probe")?.readme).toBe("# Probe");
      expect(errors).toEqual([
        {
          id: "falsch-de",
          message: "id „falsch“ passt nicht zur Kennung „falsch-de“, die der Ordner vorgibt",
        },
        { id: "flach-de", message: expect.stringContaining("liegt in keinem Länderordner") },
        {
          id: "global/doppelt-de",
          message: expect.stringContaining("endet nicht auf ein Länderkürzel"),
        },
      ]);
    } finally {
      await cleanup();
    }
  });

  it("lädt kein eingebautes Rezept mit weiterem Code im Ordner oder mit dynamischem Import (GHSA-grff-jm39-4mvf)", async () => {
    const { dir, cleanup } = await testDir("loader-code");
    const marker = join(dir, "ausgefuehrt");
    try {
      await put(dir, "de/helfer", "helfer-de");
      await writeFile(
        join(dir, "de", "helfer", "helper.js"),
        `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ja");`,
      );
      await mkdir(join(dir, "de", "dynamisch"), { recursive: true });
      await writeFile(
        join(dir, "de", "dynamisch", "recipe.ts"),
        `const part = "nichts";\nawait import(\`./\${part}.js\`).catch(() => {});\n${recipe("dynamisch-de")}`,
      );
      await writeFile(join(dir, "de", "helfer", ".DS_Store"), "");

      const { recipes, errors } = await loadRecipes(dir);
      expect([...recipes.keys()]).toEqual([]);
      expect(errors).toEqual([
        { id: "dynamisch-de", message: expect.stringContaining("importiert") },
        { id: "helfer-de", message: expect.stringContaining("helper.js") },
      ]);
      expect(existsSync(marker)).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("lädt alle Rezepte des Repos ohne Fehler", async () => {
    const root = join(import.meta.dirname, "../recipes");
    const expected = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .flatMap((d) =>
        readdirSync(join(root, d.name), { withFileTypes: true })
          .filter((r) => r.isDirectory())
          .map((r) => recipeIdFromPath(`${d.name}/${r.name}`)),
      )
      .sort();
    const { recipes, errors } = await loadRecipes(root);
    expect(errors).toEqual([]);
    expect(expected.length).toBeGreaterThanOrEqual(14);
    expect([...recipes.keys()].sort()).toEqual(expected);
  });
});
