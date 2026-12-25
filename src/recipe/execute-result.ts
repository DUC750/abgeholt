/** Ergebnis eines ausgeführten Rezepts (execute.ts) */
import { errorMessage, RecipeStepError } from "./contract.ts";

/** Ein Fehler eines Abrufs; `messageCode` nur bei Abgeholts eigenen, die die Oberfläche übersetzt */
export type RunError = { step: string; message: string; invoiceId?: string; messageCode?: string };

/** Gefunden, geladen, übersprungen: auch nach „Anmeldung nötig“ mitten im Abruf, was bis dahin geschah */
type Counts = { found: number; downloaded: number; skipped: number };

export type ExecuteResult =
  | ({ status: "ok"; errors: [] } & Counts)
  | ({ status: "login_required" | "failed"; errors: RunError[] } & Counts);

export function stepError(error: unknown, unknownStep: string): { step: string; message: string } {
  if (error instanceof RecipeStepError)
    return { step: error.step, message: errorMessage(error.cause) };
  return { step: unknownStep, message: errorMessage(error) };
}

/**
 * LoginRequiredError aus dem Rezept, direkt oder in einem Schritt. Am Namen erkannt, nicht mit instanceof: Eigene
 * Rezepte importieren eine Kopie des Vertrags (src/server/service/own-recipes.ts), deren Klasse eine andere ist.
 */
export function isLoginRequired(error: unknown): boolean {
  const cause = error instanceof RecipeStepError ? error.cause : error;
  return cause instanceof Error && cause.name === "LoginRequiredError";
}

export function failed(
  found: number,
  downloaded: number,
  skipped: number,
  errors: RunError[],
): ExecuteResult {
  return { status: "failed", found, downloaded, skipped, errors };
}

export function loginRequired(
  found: number,
  downloaded: number,
  skipped: number,
  errors: RunError[],
): ExecuteResult {
  return { status: "login_required", found, downloaded, skipped, errors };
}
