/**
 * README der eingebauten Rezepte in der Sprache ihres Landesordners (docs/mitwirken.md, „Language“): jedes Rezept
 * hat eine; unter `de/` endet sie deutsch mit „Zuletzt geprüft“, unter `global/` englisch mit „Last checked“.
 * Für andere Länder steht die Zeile noch nicht fest, dort zählt nur, dass es eine README gibt.
 * Der erste Absatz ist der Satz auf der Rezeptkarte: kurz, was man bekommt.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { shortDescription } from "../src/ui/catalog.ts";

const root = join(import.meta.dirname, "../recipes");
const folders = readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) =>
    readdirSync(join(root, d.name), { withFileTypes: true })
      .filter((r) => r.isDirectory())
      .map((r) => `${d.name}/${r.name}`),
  );

/** Letzte Zeile je Land, mit Datum JJJJ-MM-TT */
const LAST_LINE: Record<string, RegExp> = {
  de: /^Zuletzt geprüft: \d{4}-\d{2}-\d{2}$/,
  global: /^Last checked: \d{4}-\d{2}-\d{2}$/,
};

describe("README der Rezepte je Land", () => {
  it("findet die Rezepte des Repos", () => {
    expect(folders.length).toBeGreaterThanOrEqual(14);
    expect(folders.some((f) => f.startsWith("de/"))).toBe(true);
    expect(folders.some((f) => f.startsWith("global/"))).toBe(true);
  });

  it.each(folders)("%s beginnt mit einem kurzen Satz für die Rezeptkarte", (folder) => {
    const summary = shortDescription(readFileSync(join(root, folder, "README.md"), "utf8"));
    // Sagt bei rotem Test, was zu tun ist
    const hint = `${folder}/README.md: als ersten Absatz unter der Überschrift einen kurzen Satz ergänzen, was man bekommt (höchstens 80 Zeichen, mit Punkt). Jetzt: „${summary}“`;
    expect(summary.length, hint).toBeGreaterThan(0);
    // Passt am Handy in zwei Zeilen der Karte, ohne abgeschnitten zu werden
    expect(summary.length, hint).toBeLessThanOrEqual(80);
    expect(summary, hint).toMatch(/\.$/);
    // Was man bekommt, nicht der Weg durch die Menüs des Portals
    expect(summary, hint).not.toMatch(/[›→]/);
  });

  it.each(folders)("%s hat eine README mit der Zeile seines Landes am Ende", (folder) => {
    const path = join(root, folder, "README.md");
    expect(existsSync(path), `${folder}/README.md fehlt`).toBe(true);
    const pattern = LAST_LINE[folder.split("/")[0]!];
    if (!pattern) return;
    const lastLine = readFileSync(path, "utf8").trimEnd().split("\n").at(-1) ?? "";
    expect(lastLine).toMatch(pattern);
  });
});
