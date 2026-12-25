/** Marken, die in runnableSource für die freien Namen require und import.meta stehen */
const MARKERS = { require: "__abgeholt_require__", "import.meta": "__abgeholt_import_meta__" };
/** Was nach Code aussieht, der ohne ESM-Export als CommonJS an require kommt */
const COMMONJS = /\b(?:module|exports|arguments|this)\b/;

/**
 * Bun übersetzt eine Datei mit dieser ersten Zeile nicht und kann sie als CommonJS aufrufen, mit require unter
 * beliebigem Namen
 */
const TRANSPILED = /^\uFEFF?(?:#![^\n]*\n)?\/\/ @bun/;

/**
 * Buns Übersetzer für Rezepte, ohne Makros: Ein Import mit { type: "macro" } liefe sonst schon beim Prüfen. `false`
 * schaltet sie ab, auch wenn die Typen von Bun nur eine Liste kennen.
 */
export function recipeTranspiler(define?: Record<string, string>) {
  return new Bun.Transpiler({ loader: "ts", define, macro: false as never });
}

export interface RunnableSource {
  /** Ohne Kommentare und mit einheitlichen Abständen */
  code: string;
  /** Ziele der Imports mit festem Pfad und der Re-Exporte; Texte im Rezept zählen nicht */
  imports: string[];
  /**
   * Freie Verwendungen von require, import.meta oder CommonJS, egal in welcher Schreibweise; „// @bun“; bei
   * unlesbarem Text die Meldung des Parsers
   */
  loaders: string[];
}

/**
 * Der Quelltext eines Rezepts, wie Bun ihn ausführt. Die Prüfungen auf Imports waren reine Textmuster; „import (x)“,
 * ein Kommentar oder ein Umbruch vor der Klammer, „require.call“ oder ein Name in Anführungszeichen gingen an ihnen
 * vorbei (GHSA-grff-jm39-4mvf). Hier liest Buns Parser den Text. Lässt er sich nicht übersetzen, bleibt er, wie er
 * ist, und die Meldung zählt als Fund.
 */
export function runnableSource(source: string): RunnableSource {
  const pragma = TRANSPILED.test(source) ? ["// @bun"] : [];
  try {
    const plain = recipeTranspiler();
    const { exports } = plain.scan(source);
    const imports = plain
      .scanImports(source)
      .filter((i) => i.kind !== "require-call") // require steht in loaders
      .map((i) => i.path);
    const code = recipeTranspiler(MARKERS).transformSync(source);
    const loaders = Object.entries(MARKERS)
      .filter(([, marker]) => code.includes(marker))
      .map(([name]) => name);
    if (exports.length === 0 && COMMONJS.test(code)) loaders.push("CommonJS");
    return { code, imports, loaders: [...pragma, ...loaders] };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { code: source, imports: [], loaders: [...pragma, reason] };
  }
}
