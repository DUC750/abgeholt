/**
 * Zeilengrenze für Rezepte (#133): Rezeptdateien dürfen bis 800 Zeilen haben (scripts/recipe-size.ts), alles andere
 * bleibt bei der gemeinsamen Grenze von 400 Zeilen (checks.json, fileSize aus firsttris/workflows); die Grenze für
 * Funktionen (80 Zeilen) gilt für Rezepte weiter. Die gemeinsame Prüfung ist hier nicht installiert: Der Test liest,
 * welche Dateien checks.json ihr gibt, mit den Globs, wie sie dort stehen.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { countLines, oversizedRecipes, RECIPE_MAX_LINES } from "./recipe-size.ts";

type GlobConfig = { include: string[]; exclude?: string[]; max?: number };
const checks = JSON.parse(readFileSync(join(import.meta.dirname, "..", "checks.json"), "utf8")) as {
  fileSize: GlobConfig;
  functions: GlobConfig;
  let: Partial<GlobConfig>;
  cycles: Partial<GlobConfig>;
};

const codeFiles = ["recipes/de/amazon/recipe.ts", "src/server/service/runs.ts", "scripts/app.ts"];

/** Ohne eigenes `include` übernehmen let und cycles das von fileSize (firsttris/workflows, checks/config.ts) */
const inheritedInclude = (config: Partial<GlobConfig>) => ({
  ...config,
  include: config.include ?? checks.fileSize.include,
});

const selects = (config: GlobConfig, file: string) =>
  config.include.some((glob) => new Bun.Glob(glob).match(file)) &&
  !(config.exclude ?? []).some((glob) => new Bun.Glob(glob).match(file));

const lines = (n: number) => `${Array.from({ length: n }, (_, i) => `// ${i + 1}`).join("\n")}\n`;

describe("Zeilengrenze für Rezepte", () => {
  it("eine Rezeptdatei mit 801 Zeilen schlägt an, eine mit 800 nicht, sonst wüchsen Rezepte unbegrenzt", () => {
    expect(RECIPE_MAX_LINES).toBe(800);
    expect(countLines(lines(800))).toBe(800);
    expect(
      oversizedRecipes({
        "recipes/de/gross/recipe.ts": countLines(lines(801)),
        "recipes/global/passt/recipe.ts": countLines(lines(800)),
      }),
    ).toEqual([{ file: "recipes/de/gross/recipe.ts", lines: 801 }]);
  });

  it("Rezepte stehen nicht unter der gemeinsamen Grenze von 400 Zeilen, sonst schlägt ein Rezept mit 401 Zeilen dort weiter an", () => {
    expect(selects(checks.fileSize, "recipes/de/gross/recipe.ts")).toBe(false);
    expect(selects(checks.fileSize, "recipes/global/gross/recipe.ts")).toBe(false);
  });

  it("eine Datei unter src/ oder scripts/ mit 401 Zeilen schlägt weiter an, sonst gälte die neue Grenze für alles", () => {
    expect(checks.fileSize.max ?? 400).toBe(400);
    const files = ["src/server/service/runs.ts", "src/ui/pages/Accounts.tsx", "scripts/app.ts"];
    for (const file of files) expect(selects(checks.fileSize, file)).toBe(true);
    expect(oversizedRecipes({ "src/server/service/runs.ts": 401 })).toEqual([]);
  });

  it("die Grenze für Funktionen (80 Zeilen) gilt für Rezepte weiter, sonst fielen Rezepte mit der Datei aus ihr heraus", () => {
    expect(checks.functions.max ?? 80).toBe(80);
    expect(selects(checks.functions, "recipes/de/gross/recipe.ts")).toBe(true);
    expect(selects(checks.functions, "src/server/service/runs.ts")).toBe(true);
  });

  it("Rezepte bleiben in der Prüfung auf neue let, sonst fiele ein neues let in einem Rezept nicht mehr auf", () => {
    const config = inheritedInclude(checks.let);
    for (const file of codeFiles) expect(selects(config, file)).toBe(true);
  });

  it("Rezepte bleiben in der Prüfung auf Importringe, sonst änderte die Zeilengrenze auch diese Prüfung", () => {
    const config = inheritedInclude(checks.cycles);
    for (const file of codeFiles) expect(selects(config, file)).toBe(true);
  });
});
