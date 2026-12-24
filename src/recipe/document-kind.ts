/** Dokumentenarten: `invoice` ist die Vorgabe, weitere Arten deklariert jedes Rezept selbst. */
import type { DocumentKindSpec, Recipe } from "./contract.ts";

export const DEFAULT_DOCUMENT_KIND = "invoice";

/** Kennung einer Dokumentenart: beginnt mit Kleinbuchstaben, danach Kleinbuchstaben, Ziffern und -, höchstens 32 Zeichen */
export const DOCUMENT_KIND_ID = /^[a-z][a-z0-9-]{0,31}$/;

/** Die deklarierten Arten eines Rezepts, ohne die eingebaute Rechnung */
function declaredDocumentKinds(recipe: Pick<Recipe, "documentKinds">): DocumentKindSpec[] {
  return recipe.documentKinds ?? [];
}

/** Ist die Art eine Rechnung oder eine vom Rezept deklarierte Art? */
export function isKnownDocumentKind(
  recipe: Pick<Recipe, "documentKinds">,
  kind: unknown,
): kind is string {
  if (typeof kind !== "string") return false;
  if (kind === DEFAULT_DOCUMENT_KIND) return true;
  return declaredDocumentKinds(recipe).some((k) => k.id === kind);
}

/** Die Art eines Dokuments; fehlt sie, ist es eine Rechnung. */
export const documentKindOf = (invoice: { documentKind?: string }) =>
  invoice.documentKind ?? DEFAULT_DOCUMENT_KIND;
