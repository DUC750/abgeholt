/**
 * Prüft die Grenzen zwischen den Teilen von Abgeholt (Idee aus Haben, scripts/modulgrenzen):
 *
 * - Rezepte (`recipes/<land>/<name>/`, `recipes/global/<name>/`) kommen aus der Community: Sie importieren aus dem
 *   Projekt nur den Vertrag (`src/recipe/contract.ts`) und von außen nur Typen aus `playwright`. Alles andere gibt die
 *   App über `ctx`.
 * - `src/recipe/` (Ausführung) kennt weder Server noch Oberfläche.
 * - `src/server/` kennt die Oberfläche nicht.
 * - `src/ui/` holt vom Server nur Typen (`import type`), nie Code; einzige Ausnahme ist `src/recipe/recipe-path.ts`
 *   (Kennung und Ordner eines Rezepts, ohne Imports), damit Demo und Katalog dieselbe Regel nutzen wie der Server.
 *
 * - Rezeptordner enthalten nur `recipe.ts` und `README.md`, und Rezepte laden keinen Code über `import()` ohne festen
 *   Pfad oder `require()`.
 *
 * Tests sind ausgenommen. Läuft mit `bun run lint`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { runnableSource } from "../src/recipe/normalized-source.ts";

export type Fund = { datei: string; zeile: number; ziel: string; regel: string };

type Import = { ziel: string; zeile: number; nurTyp: boolean };

/** Alle Imports einer Datei: statische, Re-Exporte und dynamische */
export function importe(text: string): Import[] {
  const funde: Import[] = [];
  const muster =
    /(?:^|\n)\s*(import|export)\s+(type\s+)?(?:[^"';]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of text.matchAll(muster)) {
    const ziel = m[3] ?? m[4] ?? "";
    const zeile = text.slice(0, m.index + (m[0].startsWith("\n") ? 1 : 0)).split("\n").length;
    funde.push({ ziel, zeile, nurTyp: Boolean(m[2]) });
  }
  return funde;
}

/** Ziel eines relativen Imports, relativ zur Wurzel; Pakete bleiben, wie sie sind */
function aufloesen(datei: string, ziel: string): string {
  return ziel.startsWith(".") ? normalize(join(dirname(datei), ziel)) : ziel;
}

/** Reine Funktionen ohne Imports, die auch die Oberfläche als Code nutzen darf */
const RECIPE_PATH = "src/recipe/recipe-path.ts";

const LOADS_CODE = "Rezepte laden keinen Code über import() ohne festen Pfad oder require()";

function pruefeText(datei: string, text: string, imports = importe(text)): Fund[] {
  const funde: Fund[] = [];
  for (const imp of imports) {
    const ziel = aufloesen(datei, imp.ziel);
    const fund = (regel: string) => funde.push({ datei, zeile: imp.zeile, ziel: imp.ziel, regel });
    const projekt =
      !ziel.startsWith("node:") && (ziel.startsWith("src/") || ziel.startsWith("recipes/"));

    if (datei.startsWith("recipes/")) {
      if (projekt && ziel !== "src/recipe/contract.ts")
        fund("Rezepte importieren aus dem Projekt nur src/recipe/contract.ts");
      if (!projekt && !(ziel === "playwright" && imp.nurTyp))
        fund("Rezepte importieren von außen nur Typen aus playwright");
    } else if (datei === RECIPE_PATH) {
      fund("src/recipe/recipe-path.ts nutzt auch die Oberfläche und importiert darum nichts");
    } else if (datei.startsWith("src/recipe/")) {
      if (ziel.startsWith("src/server/") || ziel.startsWith("src/ui/"))
        fund("src/recipe kennt weder Server noch Oberfläche");
    } else if (datei.startsWith("src/server/")) {
      if (ziel.startsWith("src/ui/")) fund("Der Server kennt die Oberfläche nicht");
    } else if (datei.startsWith("src/ui/")) {
      const code = !imp.nurTyp && ziel !== RECIPE_PATH;
      if ((ziel.startsWith("src/server/") || ziel.startsWith("src/recipe/")) && code) {
        fund("Die Oberfläche holt vom Server nur Typen (import type)");
      }
    }
  }
  if (datei.startsWith("recipes/")) {
    // Ein Import ohne festen Pfad (import(`./${x}.js`)) oder require lädt Code, den diese Prüfung nicht sieht
    for (const m of text.matchAll(/\bimport\(\s*(?!["'][^"'`$]*["']\s*\))|\brequire\(/g)) {
      funde.push({
        datei,
        zeile: text.slice(0, m.index).split("\n").length,
        ziel: m[0],
        regel: LOADS_CODE,
      });
    }
  }
  return funde;
}

/**
 * Rezepte zusätzlich so, wie sie ausgeführt werden (normalized-source.ts). Was nur dort auffällt, trägt die Zeile 1.
 */
export function pruefeDatei(datei: string, text: string): Fund[] {
  const funde = pruefeText(datei, text);
  if (!datei.startsWith("recipes/")) return funde;
  const run = runnableSource(text);
  const ausgefuehrt = [
    ...pruefeText(
      datei,
      run.code,
      run.imports.map((ziel) => ({ ziel, zeile: 1, nurTyp: false })),
    ),
    ...run.loaders.map((ziel) => ({ datei, zeile: 1, ziel, regel: LOADS_CODE })),
  ];
  const bekannt = new Set(funde.map((f) => f.regel));
  return [
    ...funde,
    ...ausgefuehrt.filter((f) => !bekannt.has(f.regel)).map((f) => ({ ...f, zeile: 1 })),
  ];
}

/**
 * Rezeptordner enthalten nur recipe.ts und README.md, damit kein Code darin liegt, den die übrigen Prüfungen nicht
 * sehen (etwa eine .js-Datei); Groß- und Kleinschreibung zählen nicht, weil macOS und Windows sie nicht
 * unterscheiden: Ein Ordner „Recipes/“ landet dort im selben Ordner wie „recipes/“ (GHSA-grff-jm39-4mvf).
 * Pfade relativ zur Wurzel, mit „/“.
 */
export function pruefeRezeptdateien(pfade: string[]): Fund[] {
  const funde: Fund[] = [];
  for (const pfad of pfade) {
    const teile = pfad.split("/");
    if (teile[0]?.toLowerCase() !== "recipes") continue;
    const fund = (regel: string) => funde.push({ datei: pfad, zeile: 1, ziel: pfad, regel });
    if (teile[0] !== "recipes") {
      fund("Rezepte liegen nur unter recipes/ in genau dieser Schreibung");
      continue;
    }
    const name = teile.at(-1) ?? "";
    const erlaubt = teile.length === 4 ? ["recipe.ts", "README.md"] : ["README.md"];
    if (teile.length > 4 || !erlaubt.includes(name)) {
      fund("In recipes/ liegen nur recipes/<land>/<name>/recipe.ts und README.md");
    }
  }
  return funde;
}

/** Alle Dateien unter der Wurzel, deren erster Ordner „recipes“ in beliebiger Schreibung heißt */
function rezeptdateien(wurzel: string): string[] {
  const alle = (ordner: string): string[] =>
    readdirSync(join(wurzel, ordner)).flatMap((name) => {
      const pfad = `${ordner}/${name}`;
      return statSync(join(wurzel, pfad)).isDirectory() ? alle(pfad) : [pfad];
    });
  return readdirSync(wurzel)
    .filter(
      (name) => name.toLowerCase() === "recipes" && statSync(join(wurzel, name)).isDirectory(),
    )
    .flatMap(alle);
}

const UEBERSPRUNGEN = new Set(["node_modules", "paraglide"]);

function dateien(ordner: string): string[] {
  return readdirSync(ordner).flatMap((name) => {
    const pfad = join(ordner, name);
    if (UEBERSPRUNGEN.has(name)) return [];
    if (statSync(pfad).isDirectory()) return dateien(pfad);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [pfad] : [];
  });
}

if (import.meta.main) {
  const wurzel = process.cwd();
  const funde = [
    ...["src", "recipes"]
      .flatMap((o) => dateien(join(wurzel, o)))
      .flatMap((d) => pruefeDatei(relative(wurzel, d), readFileSync(d, "utf8"))),
    ...pruefeRezeptdateien(rezeptdateien(wurzel)),
  ];
  for (const f of funde) console.error(`${f.datei}:${f.zeile}  ${f.ziel}: ${f.regel}`);
  if (funde.length > 0) {
    console.error(`\nModulgrenzen: ${funde.length} Verstoß/Verstöße (scripts/modulgrenzen.ts)`);
    process.exit(1);
  }
  console.log("Modulgrenzen: in Ordnung");
}
