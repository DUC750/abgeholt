/** Abgebrochene Abrufe: nach Ablauf der Frist, beim Beenden und nach einem Absturz. */
import { eq, inArray } from "drizzle-orm";
import type { ExecuteResult } from "../../recipe/execute.ts";
import { type RunTexts, runTexts } from "../../recipe/run-texts.ts";
import { runs } from "../db/schema.ts";
import type { Ctx } from "./context.ts";

type AbortCode = "run_timeout" | "run_interrupted";

/** Grund für `AbortController.abort`; die Meldung ist der Code (error-codes.ts) */
export const abortReason = (code: AbortCode) => new DOMException(code, "AbortError");

const abortError = (t: RunTexts, step: string, code: AbortCode) => ({
  step,
  message: code === "run_timeout" ? t.timedOut : t.interrupted,
  messageCode: code,
});

/**
 * Ergebnis eines abgebrochenen Abrufs: „failed“ mit dem Grund zuerst, im Schritt, in dem er traf. Echte Fehler von
 * vorher bleiben. War schon alles geholt, bleibt es „ok“.
 */
export function abortedResult(
  scope: { recipe: { id: string }; signal: AbortSignal },
  result: ExecuteResult,
): ExecuteResult {
  if (result.status === "ok") return result;
  const t = runTexts(scope.recipe.id);
  const code = (scope.signal.reason as DOMException).message as AbortCode;
  const causedByAbort = (e: { message: string }) => e.message === code || e.message === t.aborted;
  const step = result.errors.find(causedByAbort)?.step ?? t.unknownStep;
  return {
    ...result,
    status: "failed",
    errors: [abortError(t, step, code), ...result.errors.filter((e) => !causedByAbort(e))],
  };
}

/** Beim Start: Läufe, die noch „running“ oder „waiting“ sind, führt niemand mehr aus. */
export function failInterruptedRuns(c: Ctx) {
  const open = c.db
    .select({ id: runs.id, recipeId: runs.recipeId })
    .from(runs)
    .where(inArray(runs.status, ["running", "waiting"]))
    .all();
  for (const run of open) {
    const t = runTexts(run.recipeId);
    c.db
      .update(runs)
      .set({
        status: "failed",
        errors: JSON.stringify([abortError(t, t.unknownStep, "run_interrupted")]),
        finishedAt: c.iso(),
      })
      .where(eq(runs.id, run.id))
      .run();
  }
}
