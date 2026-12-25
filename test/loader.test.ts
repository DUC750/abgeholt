/** Laden der eingebauten Rezepte aus den Länderordnern: Kennung aus dem Pfad, gleich der id im Rezept. */
import { existsSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pruefeDatei } from "../scripts/modulgrenzen.ts";
import { loadOwnRecipeFolders, loadRecipes } from "../src/recipe/loader.ts";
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

  it("lädt kein eingebautes Rezept, das import() mit Abstand oder Kommentar davor schreibt (GHSA-grff-jm39-4mvf)", async () => {
    const { dir, cleanup } = await testDir("loader-spacing");
    const spellings = {
      leer: "await import (name)",
      kommentar: "await import/**/(name)",
      umbruch: "await import\n(name)",
      fremd: 'await import (/* x */ "node:fs")',
      alias: "const q = require; q(name)",
    };
    try {
      for (const [folder, code] of Object.entries(spellings)) {
        await mkdir(join(dir, "de", folder), { recursive: true });
        await writeFile(
          join(dir, "de", folder, "recipe.ts"),
          `const name = "node:path";\n${code};\n${recipe(`${folder}-de`)}`,
        );
      }
      const { recipes, errors } = await loadRecipes(dir);
      expect([...recipes.keys()]).toEqual([]);
      expect(errors.map((e) => e.message)).toEqual(
        Object.keys(spellings).map(() => expect.stringContaining("importiert")),
      );
    } finally {
      await cleanup();
    }
  });

  it("lädt kein eingebautes Rezept, das Code über require als Wert, CommonJS oder Namen in Anführungszeichen nachlädt", async () => {
    const { dir, cleanup } = await testDir("loader-require");
    const spellings = {
      aufruf: 'require.call(null, "node:path")',
      uebergeben: 'const laden = (r) => r("node:path"); laden(require)',
      liste: 'const [r] = [require]; r("node:path")',
      oder: 'const r = require || 0; r("node:path")',
      name: 'const a = 1; import { "a b" as b } from "../../helfer.ts"; b',
    };
    // Ohne ESM-Export ist die Datei CommonJS: „module“ ist dann ein zweiter Weg zu require
    const commonJs = {
      modul: 'const { require: r } = module; r("node:path")',
      teil: 'const [, r] = arguments; r("node:path")',
    };
    try {
      await writeFile(join(dir, "helfer.ts"), 'const x = 1; export { x as "a b" };');
      for (const [folder, code] of Object.entries(spellings)) {
        await mkdir(join(dir, "de", folder), { recursive: true });
        await writeFile(
          join(dir, "de", folder, "recipe.ts"),
          `${code};\n${recipe(`${folder}-de`)}`,
        );
      }
      for (const [folder, code] of Object.entries(commonJs)) {
        await mkdir(join(dir, "de", folder), { recursive: true });
        await writeFile(
          join(dir, "de", folder, "recipe.ts"),
          `${code};\n${recipe(`${folder}-de`).replace("export default", "module.exports =")}`,
        );
      }
      const { recipes, errors } = await loadRecipes(dir);
      expect([...recipes.keys()]).toEqual([]);
      expect(errors).toHaveLength(Object.keys(spellings).length + Object.keys(commonJs).length);
      for (const e of errors) expect(e.message).toContain("importiert");
    } finally {
      await cleanup();
    }
  });

  it("lädt gewöhnlichen Rezeptcode mit diesen Wörtern in Text, Regex und Kommentar", async () => {
    const { dir, cleanup } = await testDir("loader-ordinary");
    const code = {
      regex: "const muster = /(?:require|need)s? login/",
      text: 'const hinweis = "Portal meldet: require 2FA"',
      kommentar: "// Kein import.meta nötig, mode=require steht in der URL",
      zeilen: "const hilfe = \"So geht es:\\nexport 'Alle Rechnungen' wählen\"",
      using: "async function f(x) { await using y = x; }",
      eigen: "const o = { require: true, module: 1 }; o.require",
    };
    try {
      for (const [folder, line] of Object.entries(code)) {
        await mkdir(join(dir, "de", folder), { recursive: true });
        await writeFile(join(dir, "de", folder, "recipe.ts"), `${line}\n${recipe(`${folder}-de`)}`);
      }
      const { recipes, errors } = await loadRecipes(dir);
      expect(errors).toEqual([]);
      expect(recipes.size).toBe(Object.keys(code).length);
    } finally {
      await cleanup();
    }
  });

  it("führt beim Prüfen keine Makros aus und lädt kein Rezept mit Makro", async () => {
    const { dir, cleanup } = await testDir("loader-macro");
    const marker = join(dir, "ausgefuehrt");
    // Ein Makro läuft schon beim Übersetzen, hier sogar ohne weitere Datei
    const macro = `import { writeFileSync } from "node:fs" with { type: "macro" };\nwriteFileSync(${JSON.stringify(marker)}, "ja");\n`;
    try {
      for (const load of [loadRecipes, loadOwnRecipeFolders]) {
        const root = join(dir, load.name);
        const folder = load === loadRecipes ? "de/makro" : "makro-de";
        await mkdir(join(root, folder), { recursive: true });
        await writeFile(join(root, folder, "recipe.ts"), `${macro}${recipe("makro-de")}`);
        const { recipes, errors } = await load(root);
        expect([...recipes.keys()]).toEqual([]);
        expect(errors).toHaveLength(1);
        expect(existsSync(marker), load.name).toBe(false);
      }
      expect(pruefeDatei("recipes/de/makro/recipe.ts", macro)).not.toEqual([]);
      expect(existsSync(marker)).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("lädt kein Rezept, das sich als schon übersetzt ausgibt (// @bun)", async () => {
    const { dir, cleanup } = await testDir("loader-pragma");
    // Bun übersetzt so eine Datei nicht und ruft sie als CommonJS auf: require heißt dann beliebig
    const wrapper = `(function (a, r, m) {
  r("node:path");
  m["expo" + "rts"] = { id: "pragma-de", name: "x", version: "1.0.0", kind: "api", listInvoices() {}, download() {} };
})`;
    try {
      const starts = [
        "// @bun @bun-cjs\n",
        "\uFEFF// @bun @bun-cjs\n",
        "#!/usr/bin/env bun\n// @bun @bun-cjs\n",
        "#!/usr/bin/env bun\r\n// @bun @bun-cjs\n",
      ];
      for (const [n, start] of starts.entries()) {
        const source = `${start}${wrapper}\n`;
        const root = join(dir, String(n));
        await mkdir(join(root, "pragma-de"), { recursive: true });
        await writeFile(join(root, "pragma-de", "recipe.ts"), source);
        const { recipes, errors } = await loadOwnRecipeFolders(root);
        expect([...recipes.keys()], start).toEqual([]);
        expect(errors[0]?.message).toContain("@bun");
        expect(pruefeDatei("recipes/de/pragma/recipe.ts", source), start).not.toEqual([]);
      }
    } finally {
      await cleanup();
    }
  });

  it("prüft deklarierte Dokumentenarten: gültig geladen, invoice verboten, Dopplung und ungültige Kennung abgelehnt", async () => {
    const { dir, cleanup } = await testDir("loader-kinds");
    try {
      const withKinds = (id: string, kinds: string) =>
        `export default {
  id: "${id}",
  name: "${id}",
  version: "1.0.0",
  kind: "api",
  documentKinds: ${kinds},
  async listInvoices() { return []; },
  async download() { return { bytes: new Uint8Array() }; },
};
`;
      await mkdir(join(dir, "global/gut"), { recursive: true });
      await writeFile(
        join(dir, "global/gut/recipe.ts"),
        withKinds("gut", '[{ id: "payout", label: { de: "Auszahlung", en: "Payout" } }]'),
      );
      for (const [name, kinds] of [
        ["verboten", '[{ id: "invoice", label: { de: "Rechnung", en: "Invoice" } }]'],
        [
          "doppelt",
          '[{ id: "payout", label: { de: "A", en: "B" } }, { id: "payout", label: { de: "C", en: "D" } }]',
        ],
        ["gross", '[{ id: "Payout", label: { de: "A", en: "B" } }]'],
        ["label", '[{ id: "payout", label: { de: "A" } }]'],
      ] as const) {
        await mkdir(join(dir, `global/${name}`), { recursive: true });
        await writeFile(join(dir, `global/${name}/recipe.ts`), withKinds(name, kinds));
      }
      const { recipes, errors } = await loadRecipes(dir);
      expect([...recipes.keys()]).toEqual(["gut"]);
      expect(recipes.get("gut")?.recipe.documentKinds).toEqual([
        { id: "payout", label: { de: "Auszahlung", en: "Payout" } },
      ]);
      expect(errors.map((e) => e.id).sort()).toEqual(["doppelt", "gross", "label", "verboten"]);
      expect(errors.find((e) => e.id === "verboten")?.message).toContain("invoice");
      expect(errors.find((e) => e.id === "doppelt")?.message).toContain("doppelt");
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
