import { describe, expect, it } from "vitest";
import { importe, pruefeDatei, pruefeRezeptdateien } from "./modulgrenzen.ts";

const regeln = (datei: string, text: string) => pruefeDatei(datei, text).map((f) => f.regel);

describe("importe", () => {
  it("findet statische, Typ-, Re-Export- und dynamische Imports mit Zeile", () => {
    const text = `import { a } from "./a.ts";\nimport type { B } from "../b.ts";\nexport { c } from "c";\nconst d = await import("./d.ts");\n`;
    expect(importe(text)).toEqual([
      { ziel: "./a.ts", zeile: 1, nurTyp: false },
      { ziel: "../b.ts", zeile: 2, nurTyp: true },
      { ziel: "c", zeile: 3, nurTyp: false },
      { ziel: "./d.ts", zeile: 4, nurTyp: false },
    ]);
  });
});

describe("Modulgrenzen", () => {
  it("Rezepte in Länderordnern: nur der Vertrag und Typen aus playwright", () => {
    for (const datei of ["recipes/de/x/recipe.ts", "recipes/global/x/recipe.ts"]) {
      expect(
        regeln(datei, `import { defineApiRecipe } from "../../../src/recipe/contract.ts";`),
      ).toEqual([]);
      expect(regeln(datei, `import type { Page } from "playwright";`)).toEqual([]);
      expect(regeln(datei, `import { openDb } from "../../../src/server/db/index.ts";`)).toEqual([
        "Rezepte importieren aus dem Projekt nur src/recipe/contract.ts",
      ]);
      // Der Pfad von vor den Länderordnern zeigt eine Ebene zu kurz
      expect(
        regeln(datei, `import { defineApiRecipe } from "../../src/recipe/contract.ts";`),
      ).toEqual(["Rezepte importieren aus dem Projekt nur src/recipe/contract.ts"]);
      expect(regeln(datei, `import { chromium } from "playwright";`)).toEqual([
        "Rezepte importieren von außen nur Typen aus playwright",
      ]);
      expect(regeln(datei, `import { readFile } from "node:fs/promises";`)).toEqual([
        "Rezepte importieren von außen nur Typen aus playwright",
      ]);
    }
  });

  it("src/recipe kennt den Server nicht, der Server die Oberfläche nicht", () => {
    expect(
      regeln("src/recipe/execute.ts", `import { x } from "../server/service.ts";`),
    ).toHaveLength(1);
    expect(regeln("src/server/api.ts", `import { x } from "../ui/api.ts";`)).toHaveLength(1);
    expect(
      regeln("src/server/service.ts", `import { executeRecipe } from "../recipe/execute.ts";`),
    ).toEqual([]);
  });

  it("die Oberfläche holt vom Server nur Typen", () => {
    expect(regeln("src/ui/api.ts", `import type { Service } from "../server/service.ts";`)).toEqual(
      [],
    );
    expect(
      regeln("src/ui/api.ts", `import { createService } from "../server/service.ts";`),
    ).toEqual(["Die Oberfläche holt vom Server nur Typen (import type)"]);
  });

  it("die Oberfläche nutzt recipe-path.ts als Code, das darum nichts importiert", () => {
    expect(
      regeln(
        "src/ui/demo/daten.ts",
        `import { recipeIdFromPath } from "../../recipe/recipe-path.ts";`,
      ),
    ).toEqual([]);
    expect(
      regeln("src/ui/demo/daten.ts", `import { loadRecipes } from "../../recipe/loader.ts";`),
    ).toEqual(["Die Oberfläche holt vom Server nur Typen (import type)"]);
    expect(regeln("src/recipe/recipe-path.ts", `import { z } from "zod";`)).toEqual([
      "src/recipe/recipe-path.ts nutzt auch die Oberfläche und importiert darum nichts",
    ]);
  });
});

describe("Rezepte ohne versteckten Code (GHSA-grff-jm39-4mvf)", () => {
  it("meldet import() ohne festen Pfad und require() in Rezepten", () => {
    const datei = "recipes/de/x/recipe.ts";
    const regel = "Rezepte laden keinen Code über import() ohne festen Pfad oder require()";
    const dynamisch = ["const part = 'helper';", "await import(`./$", "{part}.js`);"].join("");
    expect(regeln(datei, dynamisch)).toEqual([regel]);
    expect(regeln(datei, "await import(name);")).toEqual([regel]);
    expect(regeln(datei, "const fs = require('node:fs');")).toEqual([regel]);
    // Mit festem Pfad greift die Regel für den Pfad selbst
    expect(regeln(datei, 'await import("node:fs");')).toEqual([
      "Rezepte importieren von außen nur Typen aus playwright",
    ]);
    expect(regeln("src/server/x.ts", "await import(name);")).toEqual([]);
  });

  it("sieht import() und require() auch mit Leerzeichen, Kommentar oder Umbruch davor, auch unter anderem Namen", () => {
    const datei = "recipes/de/x/recipe.ts";
    for (const code of [
      "await import (name);",
      "await import/**/(name);",
      "await import\n(name);",
      "require ('./helper.js');",
      "const r = import.meta.require; r('./helper.js');",
      "const q = require; q('./helper.js');",
      'await import ("../../../src/server/secrets.ts");',
      'import/**/"node:fs";',
    ]) {
      expect(regeln(datei, code), code).not.toEqual([]);
    }
  });

  it("sieht require als Wert, CommonJS und Namen in Anführungszeichen", () => {
    const datei = "recipes/de/x/recipe.ts";
    for (const code of [
      'require.call(null, "./helper.js");',
      "laden(require);",
      'const [r] = [require]; r("./helper.js");',
      'const { require: r } = module; r("./helper.js"); module.exports = {};',
      'x(); import { "a b" as b } from "../../../src/server/secrets.ts"; b;',
    ]) {
      expect(regeln(datei, code), code).not.toEqual([]);
    }
  });

  it("meldet nichts bei diesen Wörtern in Text, Regex und Kommentar", () => {
    const datei = "recipes/de/x/recipe.ts";
    for (const code of [
      "export const muster = /(?:require|need)s? login/;",
      'export const hinweis = "Portal meldet: require 2FA";',
      "// Kein import.meta nötig\nexport const x = 1;",
      "export const hilfe = \"So geht es:\\nexport 'Alle Rechnungen' wählen\";",
      "export async function f(x) { await using y = x; }",
    ]) {
      expect(regeln(datei, code), code).toEqual([]);
    }
  });

  it("Rezeptordner enthalten nur recipe.ts und README.md, auch bei anderer Schreibung von recipes/", () => {
    expect(
      pruefeRezeptdateien([
        "recipes/README.md",
        "recipes/de/x/recipe.ts",
        "recipes/de/x/README.md",
        "src/x.js",
      ]),
    ).toEqual([]);
    expect(
      pruefeRezeptdateien([
        "recipes/de/x/helper.js",
        "recipes/de/x/sub/recipe.ts",
        "recipes/de/recipe.ts",
        "Recipes/de/x/recipe.ts",
        "RECIPES/README.md",
      ]).map((f) => f.datei),
    ).toEqual([
      "recipes/de/x/helper.js",
      "recipes/de/x/sub/recipe.ts",
      "recipes/de/recipe.ts",
      "Recipes/de/x/recipe.ts",
      "RECIPES/README.md",
    ]);
  });
});
