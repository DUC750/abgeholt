/** Abrufe: Rezept ausführen, Rechnungen speichern, Fragen an den Nutzer. Teil von createService (../service.ts). */
import { and, desc, eq } from "drizzle-orm";
import { executeRecipe } from "../../recipe/execute.ts";
import { waitForCode } from "../../recipe/mail-code.ts";
import { type RunTexts, runTexts } from "../../recipe/run-texts.ts";
import { accounts, deliveries, invoices, runs } from "../db/schema.ts";
import { imapSource } from "../mail.ts";
import { storeInvoiceFile } from "../storage.ts";
import { accountRow, loadSession, saveSession } from "./accounts.ts";
import { type Ctx, LOGIN_KEYS, runView, ServiceError } from "./context.ts";
import { resolveAccountCredentials } from "./credential-sources.ts";
import { processDueDeliveries } from "./deliveries.ts";
import { accountsWithQuestion, holdsInvoices, questionNoticeOnce } from "./held-invoices.ts";
import { mailboxForUse } from "./mail.ts";
import { enqueueDeliveries } from "./webhooks.ts";

type AccountRow = ReturnType<typeof accountRow>;

/**
 * Beginn eines Abrufs ohne ausdrückliches `since`: beim ersten Abruf das Startdatum des Kontos (ohne Startdatum ein
 * Jahr zurück), danach 31 Tage vor dem letzten erfolgreichen Abruf, aber nie vor dem Startdatum.
 */
function defaultSince(c: Ctx, account: AccountRow): string {
  const { db, now } = c;
  const lastOk = db
    .select({ startedAt: runs.startedAt })
    .from(runs)
    .where(and(eq(runs.accountId, account.id), eq(runs.status, "ok")))
    .orderBy(desc(runs.startedAt))
    .limit(1)
    .get();
  if (!lastOk && account.startDate) return account.startDate;
  const d = new Date(lastOk ? lastOk.startedAt : now());
  // Nach einem erfolgreichen Abruf 31 Tage zurück (Rechnungen erscheinen manchmal verspätet),
  // beim ersten Abruf ein Jahr; schon Abgeholtes überspringt der Abruf ohnehin
  d.setUTCDate(d.getUTCDate() - (lastOk ? 31 : 365));
  const since = d.toISOString().slice(0, 10);
  return account.startDate && account.startDate > since ? account.startDate : since;
}

type Recipe = ReturnType<Ctx["recipeOrThrow"]>;
type ExecuteOptions = Parameters<typeof executeRecipe>[0];
type ExecuteResult = Awaited<ReturnType<typeof executeRecipe>>;

/** Was ein laufender Abruf über sich weiß */
type Scope = {
  id: string;
  accountId: string;
  account: AccountRow;
  recipe: Recipe;
  since: string;
  log: string[];
};

/** Startet einen Abruf im Hintergrund und gibt ihn sofort zurück. */
export async function startRun(c: Ctx, accountId: string, input: { since?: string } = {}) {
  const { db, iso, recipeOrThrow } = c;
  const { running, logins } = c.state;
  const account = accountRow(c, accountId);
  if (running.has(accountId))
    throw new ServiceError(409, "run_already_running", "Für dieses Konto läuft schon ein Abruf");
  if (logins.get(accountId)?.status === "open")
    throw new ServiceError(409, "login_window_open", "Das Login-Fenster ist noch offen");
  const recipe = recipeOrThrow(account.recipeId);
  const id = crypto.randomUUID();
  const since = input.since ?? defaultSince(c, account);
  db.insert(runs)
    .values({
      id,
      accountId,
      recipeId: recipe.id,
      recipeVersion: recipe.version,
      status: "running",
      since,
      startedAt: iso(),
    })
    .run();
  const task = executeRun(c, { id, accountId, account, recipe, since, log: [] }).finally(() =>
    running.delete(accountId),
  );
  running.set(accountId, task);
  return getRun(c, id);
}

/** Führt das Rezept aus und schreibt das Ergebnis an den Abruf. */
async function executeRun(c: Ctx, scope: Scope) {
  const { account, accountId, recipe } = scope;
  const loaded = await readAccess(c, account).then(
    (access) => ({ ok: true as const, access }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  if (!loaded.ok) {
    finishRun(c, scope, failedResult(loaded.error, runTexts(scope.recipe.id)));
    return;
  }
  const { secrets, credentials } = loaded.access;
  const known = knownInvoiceIds(c, recipe.id);
  const result = await executeRecipe({
    recipe,
    secrets,
    credentials,
    session: await loadSession(c, account),
    onSession: (session) => saveSession(c, accountId, session),
    browser: c.options.browser,
    since: scope.since,
    isKnown: (invoiceId) => known.has(invoiceId),
    askCode: askCodeFor(c, scope.id, runTexts(scope.recipe.id)),
    mailCode: mailCodeFor(c, scope.log, runTexts(scope.recipe.id)),
    log: logFor(c, scope),
    fetch: c.options.fetch,
    onInvoice: storeInvoiceFor(c, scope, known),
  }).catch((error: unknown) => failedResult(error, runTexts(scope.recipe.id)));
  finishRun(c, scope, result);
}

/** Geheimnisse des Rezepts und Zugangsdaten für den automatischen Login */
export async function readAccess(c: Ctx, account: AccountRow) {
  const stored = await c.cipher.decrypt(account.secretsCiphertext);
  const secrets = Object.fromEntries(
    Object.entries(stored).filter(([k]) => !k.startsWith("login.")),
  );
  if (account.credentialMode === "source") {
    const resolved = await resolveAccountCredentials(c, account);
    return {
      secrets,
      credentials: {
        username: resolved.username,
        password: resolved.password,
        totpSecret: resolved.totpSecret,
      },
    };
  }
  const credentials = stored[LOGIN_KEYS.username]
    ? {
        username: stored[LOGIN_KEYS.username]!,
        password: stored[LOGIN_KEYS.password] ?? "",
        totpSecret: stored[LOGIN_KEYS.totp],
      }
    : null;
  return { secrets, credentials };
}

/** Schon abgeholte Rechnungs-IDs des Rezepts */
function knownInvoiceIds(c: Ctx, recipeId: string) {
  return new Set(
    c.db
      .select({ invoiceId: invoices.invoiceId })
      .from(invoices)
      .where(eq(invoices.recipeId, recipeId))
      .all()
      .map((r) => r.invoiceId),
  );
}

function setStatus(c: Ctx, runId: string, status: "running" | "waiting") {
  c.db.update(runs).set({ status }).where(eq(runs.id, runId)).run();
}

/** Frage an den Nutzer (Dialog in der UI); der Abruf steht so lange auf „waiting“ */
function askCodeFor(c: Ctx, runId: string, t: RunTexts): ExecuteOptions["askCode"] {
  const { prompts } = c.state;
  return (label, signal) =>
    new Promise<string>((resolve, reject) => {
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
function notifyAccount(c: Ctx, runId: string, text: string) {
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

/** Protokollzeile, sofort am Abruf gespeichert */
function logFor(c: Ctx, scope: Scope): ExecuteOptions["log"] {
  return (line) => {
    scope.log.push(line);
    c.db
      .update(runs)
      .set({ log: JSON.stringify(scope.log) })
      .where(eq(runs.id, scope.id))
      .run();
  };
}

/** Neue Rechnung: Datei ablegen, Zeile anlegen, Zustellungen einreihen (außer das neue Konto hält sie zurück, #84) */
function storeInvoiceFor(c: Ctx, scope: Scope, known: Set<string>): ExecuteOptions["onInvoice"] {
  const { db, dataDir, iso } = c;
  const { recipe, accountId } = scope;
  return async (ref, file) => {
    const stored = await storeInvoiceFile(dataDir, recipe.id, ref.id, file.kind, file.bytes);
    const invoiceRowId = crypto.randomUUID();
    db.transaction((tx) => {
      tx.insert(invoices)
        .values({
          id: invoiceRowId,
          recipeId: recipe.id,
          accountId,
          runId: scope.id,
          invoiceId: ref.id,
          date: ref.date,
          total: Number.isInteger(ref.total) ? ref.total : null,
          currency: ref.total !== undefined ? (ref.currency ?? "EUR") : null,
          title: ref.title ?? null,
          kind: file.kind,
          path: stored.path,
          sha256: stored.sha256,
          size: stored.size,
          originalFilename: file.filename ?? null,
          fetchedAt: iso(),
        })
        .run();
      if (!holdsInvoices(tx, accountId)) enqueueDeliveries(c, tx, invoiceRowId);
    });
    known.add(ref.id);
  };
}

function failedResult(error: unknown, t: RunTexts): ExecuteResult {
  return {
    status: "failed",
    found: 0,
    downloaded: 0,
    skipped: 0,
    errors: [
      { step: t.unknownStep, message: error instanceof Error ? error.message : String(error) },
    ],
  };
}

function finishRun(c: Ctx, scope: Scope, result: ExecuteResult) {
  c.state.prompts.delete(scope.id);
  c.db
    .update(runs)
    .set({
      status: result.status,
      found: result.found,
      downloaded: result.downloaded,
      skipped: result.skipped,
      errors: JSON.stringify(result.errors),
      log: JSON.stringify(scope.log),
      finishedAt: c.iso(),
    })
    .where(eq(runs.id, scope.id))
    .run();
  if (result.downloaded > 0) void processDueDeliveries(c).catch(console.error);
  // Steht die Frage „An die Ziele senden?“ (#84) und wurde noch nicht gemeldet: einmal je Konto melden
  const notice = questionNoticeOnce(c, scope.accountId);
  if (notice) notifyAccount(c, scope.id, notice);
  if (result.status === "login_required")
    notifyAccount(c, scope.id, "Anmeldung nötig: in Abgeholt auf „Anmelden“ klicken");
  if (result.status === "failed") {
    const e = result.errors[0];
    notifyAccount(
      c,
      scope.id,
      e ? `Abruf fehlgeschlagen, Schritt „${e.step}“: ${e.message}` : "Abruf fehlgeschlagen",
    );
  }
}

/** Antwort des Nutzers auf die offene Frage eines Abrufs. */
export function answerPrompt(c: Ctx, runId: string, input: { promptId: string; code: string }) {
  const { prompts } = c.state;
  const prompt = prompts.get(runId);
  if (!prompt || prompt.id !== input.promptId)
    throw new ServiceError(409, "prompt_closed", "Diese Frage ist nicht mehr offen");
  prompt.answer(input.code.trim());
  return getRun(c, runId);
}

export function getRun(c: Ctx, id: string) {
  const { db } = c;
  const row = db.select().from(runs).where(eq(runs.id, id)).get();
  if (!row) throw new ServiceError(404, "run_not_found", "Abruf nicht gefunden");
  return runView(c, row);
}

export function listRuns(c: Ctx, filter: { accountId?: string; limit?: number } = {}) {
  const { db } = c;
  return db
    .select()
    .from(runs)
    .where(filter.accountId ? eq(runs.accountId, filter.accountId) : undefined)
    .orderBy(desc(runs.startedAt))
    .limit(filter.limit ?? 50)
    .all()
    .map((row) => runView(c, row));
}

/**
 * Ruft alle Konten nacheinander ab, eins nach dem anderen (nicht fünf Browser zugleich). Übersprungen wird, was
 * gerade läuft oder ein offenes Login-Fenster hat. Gibt sofort zurück, wie viele Konten eingereiht sind.
 */
export function startAllRuns(c: Ctx) {
  if (c.state.batch) throw new ServiceError(409, "fetch_all_running", "„Alle abrufen“ läuft schon");
  const { running, logins } = c.state;
  const ids = c.db
    .select({ id: accounts.id })
    .from(accounts)
    .orderBy(accounts.name)
    .all()
    .map((r) => r.id)
    .filter((id) => !running.has(id) && logins.get(id)?.status !== "open");
  c.state.batch = (async () => {
    for (const id of ids) {
      try {
        await startRun(c, id);
        await running.get(id);
      } catch {
        // Ein Konto, das nicht starten kann, hält die anderen nicht auf; sein Stand steht am Konto
      }
    }
  })().finally(() => {
    c.state.batch = null;
  });
  return { queued: ids.length };
}

/** Was Handeln braucht, für die Punkte in der Navigation */
export function overview(c: Ctx) {
  const latest = c.db
    .select({ accountId: runs.accountId, status: runs.status, startedAt: runs.startedAt })
    .from(runs)
    .orderBy(desc(runs.startedAt))
    .all();
  const seen = new Set<string>();
  // Ein Konto mit offener Frage „An die Ziele senden?“ (#84) braucht Handeln wie eines mit Fehler, zählt aber einmal
  const attention = new Set(accountsWithQuestion(c));
  for (const run of latest) {
    if (seen.has(run.accountId)) continue;
    seen.add(run.accountId);
    if (run.status === "failed" || run.status === "login_required" || run.status === "waiting")
      attention.add(run.accountId);
  }
  const failedDeliveries = c.db
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(eq(deliveries.status, "failed"))
    .all().length;
  return {
    accountsNeedingAttention: attention.size,
    failedDeliveries,
    fetchingAll: c.state.batch !== null,
  };
}

/** Wartet, bis alle laufenden Abrufe und Login-Fenster fertig sind (Tests, Herunterfahren). */
export async function idle(c: Ctx) {
  await c.state.batch;
  const { running, logins } = c.state;
  await Promise.all(running.values());
  await Promise.all([...logins.values()].map((l) => l.done));
  // Auch auf Durchläufe, die während des Wartens angehängt werden (#120)
  while (c.state.delivering) await c.state.delivering.catch(() => {});
}
