/**
 * Zeilengrenze für Rezepte (#133, aus der Prüfung): Das Skript selbst, so wie `bun run lint` und die CI es aufrufen.
 * Es läuft in einem leeren Ordner mit erfundenen Rezepten; die Dateien bestehen nur aus Kommentarzeilen.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const script = join(import.meta.dirname, "recipe-size.ts");
const lines = (n: number) => `${Array.from({ length: n }, (_, i) => `// ${i + 1}`).join("\n")}\n`;
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** Legt die Dateien in einem leeren Ordner an und ruft dort das Skript auf */
function runIn(files: Record<string, string>) {
  const folder = mkdtempSync(join(tmpdir(), "recipe-size-"));
  folders.push(folder);
  for (const [file, code] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), code);
  }
  return spawnSync(process.execPath, [script], { cwd: folder, encoding: "utf8" });
}

describe("bun scripts/recipe-size.ts", () => {
  it("ein Rezept mit 801 Zeilen in einem Unterordner: Exit-Code 1 mit der Datei, sonst bliebe die CI grün", () => {
    const run = runIn({
      "recipes/de/gross/recipe.ts": lines(801),
      "recipes/de/passt/recipe.ts": lines(800),
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("recipes/de/gross/recipe.ts");
    expect(run.stderr).not.toContain("recipes/de/passt/recipe.ts");
  });

  it("ein Rezept mit 800 Zeilen und ein langer Test daneben: Exit-Code 0, sonst zählten Tests als Rezept", () => {
    const run = runIn({
      "recipes/de/passt/recipe.ts": lines(800),
      "recipes/de/passt/recipe.test.ts": lines(900),
    });
    expect(run.status).toBe(0);
  });

  it("bun run lint und die CI rufen das Skript auf, sonst prüfte niemand die Grenze", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.lint).toContain("bun scripts/recipe-size.ts");
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toMatch(/^\s*- run: .*bun scripts\/recipe-size\.ts/m);
  });
});
