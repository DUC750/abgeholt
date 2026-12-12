/**
 * Rechtschreibprüfung in der Oberfläche (#131): Solid 2 entfernt das Attribut bei `spellcheck={false}` (Boolean),
 * statt `spellcheck="false"` zu setzen; die Felder bekämen dann rote Wellen. Deshalb steht der Wert als Text im Quelltext.
 * Ein reiner Quelltext-Test, weil das Attribut im gebauten DOM nur über den Browser zu sehen wäre und der Fehler
 * schon in der Schreibweise steckt.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const UI = "src/ui";
const BOOLEAN_FALSE = /spellcheck(\s*=\s*\{\s*false\s*\}|\s*:\s*false\b)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("Rechtschreibprüfung", () => {
  it("kein Feld der Oberfläche setzt spellcheck auf false als Boolean: Solid 2 entfernte das Attribut, und rote Wellen erschienen unter Adressen, Servern, Namen, Tokens und Codes", () => {
    const offending = sourceFiles(UI).filter((file) =>
      BOOLEAN_FALSE.test(readFileSync(file, "utf8")),
    );
    expect(offending).toEqual([]);
  });

  it('die Prüfung erkennt die Boolean-Form und lässt den Text spellcheck="false" durch', () => {
    expect(BOOLEAN_FALSE.test('spellcheck="false"')).toBe(false);
    expect(BOOLEAN_FALSE.test("{ spellcheck: 'false', autocapitalize: 'off' }")).toBe(false);
    expect(BOOLEAN_FALSE.test("spellcheck={false}")).toBe(true);
    expect(BOOLEAN_FALSE.test("{ spellcheck: false }")).toBe(true);
  });
});
