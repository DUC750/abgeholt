/**
 * CI: Tests und Screenshots laufen mit derselben Bun-Version wie Build und package.json, und eine geänderte README
 * eines Rezepts löst die Tests aus (sie steht im Katalog und in den Tests).
 */
import { readdir, readFile } from "node:fs/promises";
import { Glob, YAML } from "bun";
import { describe, expect, it } from "vitest";

const DIR = ".github/workflows";
const read = (file: string) => readFile(file, "utf8");

/** Wie GitHub bei `paths`: das letzte passende Muster entscheidet, `!` schließt aus */
const triggers = (patterns: string[], path: string) =>
  patterns.reduce((hit, pattern) => {
    const negated = pattern.startsWith("!");
    // `**.md` trifft bei GitHub auch in Unterordnern, bei Bun erst als `**/*.md`
    const glob = (negated ? pattern.slice(1) : pattern).replace(/^\*\*\./, "**/*.");
    return new Glob(glob).match(path) ? !negated : hit;
  }, false);

describe("Workflows", () => {
  it("nutzen überall die Bun-Version aus package.json", async () => {
    const { packageManager } = JSON.parse(await read("package.json")) as { packageManager: string };
    const minor = packageManager.replace("bun@", "").split(".").slice(0, 2).join(".");
    const texts = await Promise.all((await readdir(DIR)).map((f) => read(`${DIR}/${f}`)));
    const used = texts.flatMap((text) =>
      [...text.matchAll(/(?:bun-version: |--global bun@)([\d.x]+)/g)].map((m) => m[1]),
    );
    expect(used.length).toBeGreaterThan(3);
    expect(used.map((v) => v?.replace(/\.x$/, ""))).toEqual(used.map(() => minor));
  });

  it.each(["push", "pull_request"])(
    "CI bei %s: README eines Rezepts ja, reine Doku nein",
    async (event) => {
      const ci = YAML.parse(await read(`${DIR}/ci.yml`)) as {
        on: Record<string, { paths?: string[]; "paths-ignore"?: string[] }>;
      };
      const filter = ci.on[event];
      const ignored = filter?.["paths-ignore"];
      const patterns = ignored ? ["**", ...ignored.map((p) => `!${p}`)] : (filter?.paths ?? []);
      for (const path of [
        "recipes/de/amazon/README.md",
        "recipes/global/cloudflare/README.md",
        "src/ui/App.tsx",
        ".github/workflows/ci.yml",
        "package.json",
      ])
        expect(triggers(patterns, path), path).toBe(true);
      for (const path of ["README.md", "AGENTS.md", "docs/index.md", "docs/a.png", "LICENSE"])
        expect(triggers(patterns, path), path).toBe(false);
    },
  );
});
