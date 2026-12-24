/** Anzeigenamen und Auswahlmöglichkeiten der Dokumentenarten aus den Rezeptangaben. */
import type { Recipe } from "./api.ts";
import { m } from "./paraglide/messages.js";
import { getLocale, type Locale } from "./paraglide/runtime.js";

export type DocumentKindOption = { id: string; label: string };

/** Name einer Art: Rechnung übersetzt, deklarierte Arten im Label des Rezepts, Unbekanntes roh */
export function documentKindLabel(
  id: string,
  recipes: Recipe[],
  locale: Locale = getLocale(),
): string {
  if (id === "invoice") return m.document_kind_invoice({}, { locale });
  const spec = recipes.flatMap((recipe) => recipe.documentKinds).find((kind) => kind.id === id);
  if (!spec) return id;
  return locale === "en" ? spec.label.en : spec.label.de;
}

/** Rechnung zuerst, der Rest nach Anzeigename */
function sortedOptions(ids: Iterable<string>, recipes: Recipe[], locale: Locale) {
  const options = [...new Set(ids)].map((id) => ({
    id,
    label: documentKindLabel(id, recipes, locale),
  }));
  return options.sort((a, b) => {
    if (a.id === "invoice") return -1;
    if (b.id === "invoice") return 1;
    return a.label.localeCompare(b.label, locale, { sensitivity: "base" });
  });
}

/** Alle dem Nutzer bekannten Arten: Rechnung, deklarierte Arten und schon gewählte (auch veraltete) */
export function documentKindOptions(
  recipes: Recipe[],
  selected: string[] = [],
): DocumentKindOption[] {
  const declared = recipes.flatMap((recipe) => recipe.documentKinds.map((kind) => kind.id));
  return sortedOptions(["invoice", ...declared, ...selected], recipes, getLocale());
}

/** Arten, die in geladenen Dokumenten vorkommen (für den Filter) */
export function documentKindFilterOptions(
  kinds: string[],
  recipes: Recipe[],
): DocumentKindOption[] {
  return sortedOptions(kinds, recipes, getLocale());
}
