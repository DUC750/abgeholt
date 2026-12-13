/**
 * Zeilengrenze für Rezepte (#133): Eine Rezeptdatei unter `recipes/` darf bis 800 Zeilen haben statt 400. Ein Rezept
 * bleibt eine Datei, die nur den Vertrag importiert (scripts/modulgrenzen.ts); beim Prüfen eines Rezepts liest man so
 * eine Datei, und die darf länger sein als eine in `src/`. Für `src/` und `scripts/` gilt weiter die gemeinsame
 * Grenze von 400 Zeilen (checks.json, fileSize aus firsttris/workflows), die nur eine Grenze je Projekt kennt; die
 * Grenze für Funktionen (80 Zeilen) gilt auch für Rezepte. Läuft mit `bun run lint` und in der CI.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const RECIPE_MAX_LINES = 800;

/** Zeilen wie `wc -l` und die gemeinsame Prüfung sie zählen: ein Zeilenumbruch am Ende ist keine eigene Zeile */
export function countLines(code: string): number {
  if (code === "") return 0;
  return code.split("\n").length - (code.endsWith("\n") ? 1 : 0);
}

/** Rezeptdateien über der Grenze; andere Dateien prüft die gemeinsame Prüfung */
export function oversizedRecipes(lines: Record<string, number>): { file: string; lines: number }[] {
  return Object.entries(lines)
    .filter(([file, count]) => file.startsWith("recipes/") && count > RECIPE_MAX_LINES)
    .map(([file, count]) => ({ file, lines: count }));
}

function recipeFiles(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return recipeFiles(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

if (import.meta.main) {
  const root = process.cwd();
  const lines = Object.fromEntries(
    recipeFiles(join(root, "recipes")).map((path) => [
      relative(root, path),
      countLines(readFileSync(path, "utf8")),
    ]),
  );
  const found = oversizedRecipes(lines);
  for (const { file, lines: count } of found)
    console.error(`${file}  ${count} Zeilen, ein Rezept hat höchstens ${RECIPE_MAX_LINES}`);
  if (found.length > 0) {
    console.error(`\nRezeptgröße: ${found.length} Rezept(e) zu lang (scripts/recipe-size.ts)`);
    process.exit(1);
  }
  console.log("Rezeptgröße: in Ordnung");
}
