/** Abrufe: Rezept ausführen, Rechnungen speichern, Fragen an den Nutzer. Teil von createService (../service.ts). */
import { desc, eq } from "drizzle-orm";
import { executeRecipe } from "../../recipe/execute.ts";
import { type RunTexts, runTexts } from "../../recipe/run-texts.ts";
import { accounts, invoices, runs } from "../db/schema.ts";
import { UnreadableSecretError } from "../secrets.ts";
import { storeInvoiceFile } from "../storage.ts";
import { accountRow, loadSession, saveSession } from "./accounts.ts";
import { type Ctx, LOGIN_KEYS, runView, ServiceError } from "./context.ts";
import { resolveAccountCredentials } from "./credential-sources.ts";
import { processDueDeliveries } from "./deliveries.ts";
import { holdsInvoices, questionNoticeOnce } from "./held-invoices.ts";
import { abortedResult, abortReason } from "./run-abort.ts";
import { askCodeFor, mailCodeFor, notifyAccount } from "./run-prompts.ts";
import { defaultSince } from "./run-window.ts";
import { enqueueDeliveries } from "./webhooks.ts";

type AccountRow = ReturnType<typeof accountRow>;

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
  signal: AbortSignal;
  done?: boolean;
};

/** Obergrenze eines Abrufs: großzügig, denn ein erster Abruf lädt ein Jahr und wartet je Code bis zu 10 Minuten */
const RUN_TIMEOUT_MS = 2 * 3600_000;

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
      gapRule: true,
    })
    .run();
  const abort = new AbortController();
  const timer = setTimeout(
    () => abort.abort(abortReason("run_timeout")),
    c.options.runTimeoutMs ?? RUN_TIMEOUT_MS,
  );
  c.state.aborts.set(accountId, abort);
  const scope = { id, accountId, account, recipe, since, log: [], signal: abort.signal };
  const task = executeRun(c, scope).finally(() => {
    clearTimeout(timer);
    c.state.aborts.delete(accountId);
    running.delete(accountId);
  });
  running.set(accountId, task);
  return getRun(c, id);
}

/** Führt das Rezept aus und schreibt das Ergebnis an den Abruf. */
async function executeRun(c: Ctx, scope: Scope) {
  // Auch was vor dem Rezept scheitert (unlesbare Geheimnisse), endet als gescheiterter Abruf
  const result = await runRecipe(c, scope).catch((error: unknown) =>
    failedResult(error, runTexts(scope.recipe.id)),
  );
  finishRun(c, scope, scope.signal.aborted ? abortedResult(scope, result) : result);
}

async function runRecipe(c: Ctx, scope: Scope) {
  const { account, accountId, recipe } = scope;
  const { secrets, credentials } = await readAccess(c, account);
  const known = knownInvoiceIds(c, recipe.id);
  return executeRecipe({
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
    signal: scope.signal,
    fetch: c.options.fetch,
    onInvoice: storeInvoiceFor(c, scope, known),
  });
}

/** Geheimnisse des Rezepts und Zugangsdaten für den automatischen Login */
export async function readAccess(c: Ctx, account: AccountRow) {
  const stored = await c.cipher.decrypt(account.secretsCiphertext);
  const secrets = Object.fromEntries(
    Object.entries(stored).filter(([k]) => !k.startsWith("login.")),
  );
  // Quelle: das Programm startet erst im Schritt Anmelden, wenn die Sitzung nicht mehr gilt (Issue #65)
  if (account.credentialMode === "source")
    return { secrets, credentials: () => resolveAccountCredentials(c, account) };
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

/** Protokollzeile, sofort am Abruf gespeichert */
function logFor(c: Ctx, scope: Scope): ExecuteOptions["log"] {
  return (line) => {
    // Ein abgebrochenes Rezept kann noch weiterlaufen; der beendete Abruf ändert sich nicht mehr
    if (scope.done) return;
    scope.log.push(line);
    c.db
      .update(runs)
      .set({ log: JSON.stringify(scope.log) })
      .where(eq(runs.id, scope.id))
      .run();
  };
}

/** Neues Dokument: Datei ablegen, Zeile anlegen, Zustellungen einreihen (außer das neue Konto hält sie zurück, #84) */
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
          documentKind: ref.documentKind,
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
      error instanceof UnreadableSecretError
        ? { step: t.checkAccount, message: t.secretUnreadable }
        : { step: t.unknownStep, message: error instanceof Error ? error.message : String(error) },
    ],
  };
}

function finishRun(c: Ctx, scope: Scope, result: ExecuteResult) {
  scope.done = true;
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
  // Beim Beenden keine Meldungen und keine Zustellungen mehr; fällige holt der nächste Start nach
  if (c.state.shuttingDown) return;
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
      if (c.state.shuttingDown) break;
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

/** Wartet, bis alle laufenden Abrufe und Login-Fenster fertig sind (Tests, Herunterfahren). */
export async function idle(c: Ctx) {
  await c.state.batch;
  const { running, logins } = c.state;
  await Promise.all(running.values());
  await Promise.all([...logins.values()].map((l) => l.done));
  // Auch auf Durchläufe, die während des Wartens angehängt werden (#120)
  while (c.state.delivering) await c.state.delivering.catch(() => {});
}

/** Bricht laufende Abrufe ab und wartet, bis sie beendet sind (Beenden der App). */
export async function shutdownRuns(c: Ctx) {
  c.state.shuttingDown = true;
  for (const abort of c.state.aborts.values()) abort.abort(abortReason("run_interrupted"));
  await c.state.batch;
  await Promise.all(c.state.running.values());
}
