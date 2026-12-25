/** Was ein laufender Abruf vom Nutzer braucht: Codes (Dialog oder Postfach) und Meldungen am Desktop. */
import { eq } from "drizzle-orm";
import type { executeRecipe } from "../../recipe/execute.ts";
import { waitForCode } from "../../recipe/mail-code.ts";
import type { RunTexts } from "../../recipe/run-texts.ts";
import { accounts, runs } from "../db/schema.ts";
import { imapSource } from "../mail.ts";
import type { Ctx } from "./context.ts";
import { mailboxForUse } from "./mail.ts";

type ExecuteOptions = Parameters<typeof executeRecipe>[0];

function setStatus(c: Ctx, runId: string, status: "running" | "waiting") {
  c.db.update(runs).set({ status }).where(eq(runs.id, runId)).run();
}

/** Frage an den Nutzer (Dialog in der UI); der Abruf steht so lange auf „waiting“ */
export function askCodeFor(c: Ctx, runId: string, t: RunTexts): ExecuteOptions["askCode"] {
  const { prompts } = c.state;
  return (label, signal) =>
    new Promise<string>((resolve, reject) => {
      // Abgebrochener Abruf: nicht mehr fragen, sonst stünde er wieder auf „waiting“
      if (signal.aborted) return reject(new Error(t.aborted));
      const timer = setTimeout(
        () => {
          prompts.delete(runId);
          setStatus(c, runId, "running");
          reject(new Error(t.noAnswer(label)));
        },
        c.options.askTimeoutMs ?? 10 * 60_000,
      );
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        prompts.delete(runId);
        reject(new Error(t.aborted));
      });
      prompts.set(runId, {
        id: crypto.randomUUID(),
        kind: "code",
        label,
        answer: (code) => {
          clearTimeout(timer);
          prompts.delete(runId);
          setStatus(c, runId, "running");
          resolve(code);
        },
      });
      setStatus(c, runId, "waiting");
      notifyAccount(c, runId, `Code nötig: ${label}`);
    });
}

/** Desktop-Meldung für den Abruf `runId`, mit dem Namen des Kontos */
export function notifyAccount(c: Ctx, runId: string, text: string) {
  if (!c.options.notify) return;
  const row = c.db
    .select({ name: accounts.name })
    .from(runs)
    .innerJoin(accounts, eq(accounts.id, runs.accountId))
    .where(eq(runs.id, runId))
    .get();
  c.options.notify(`Abgeholt: ${row?.name ?? "Konto"}`, text);
}

/** Code aus dem hinterlegten Postfach; null ohne Postfach oder bei einem Fehler (dann fragt der Abruf) */
export function mailCodeFor(c: Ctx, log: string[], t: RunTexts): ExecuteOptions["mailCode"] {
  return async (mailOptions, signal) => {
    // Etwas vor jetzt: die Mail kann schon unterwegs sein, und die Uhren gehen auseinander
    const since = new Date(c.now().getTime() - 60_000);
    try {
      // Bei Microsoft erneuert das ein abgelaufenes Access-Token; scheitert das, steht die Meldung im Protokoll
      const mail = await mailboxForUse(c);
      if (!mail) return null;
      return await waitForCode((c.options.mailSource ?? imapSource)(mail), mailOptions, {
        since,
        signal,
      });
    } catch (error) {
      log.push(`✉ ${t.mailbox(error instanceof Error ? error.message : String(error))}`);
      return null;
    }
  };
}
