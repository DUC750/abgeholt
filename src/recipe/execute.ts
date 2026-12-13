/**
 * Führt ein Rezept aus: Sitzung prüfen, wenn nötig automatisch anmelden, Rechnungen auflisten,
 * neue herunterladen. Ohne Datenbank; was schon abgeholt ist, wohin Dateien und Sitzung gehen und
 * wie der Nutzer gefragt wird, sagt der Aufrufer.
 */
import type { BrowserContext, Page } from "playwright";
import { BrowserMissingError, type BrowserSettings, openBrowser, type Session } from "./browser.ts";
import type { MailCodeOptions } from "./contract.ts";
import {
  type ApiContext,
  type BaseContext,
  type BrowserContextForRecipe,
  type BrowserRecipe,
  type Credentials,
  errorMessage,
  type InvoiceFile,
  type InvoiceRef,
  type Recipe,
  RecipeStepError,
} from "./contract.ts";
import { detectFileKind, type FileKind } from "./file-kind.ts";
import { runTexts } from "./run-texts.ts";
import { parseTotpSecret, totp } from "./totp.ts";

export interface ExecuteOptions {
  recipe: Recipe;
  /** Geheimnisse des Rezepts (API-Token …) */
  secrets: Record<string, string>;
  /** Zugangsdaten für den automatischen Login (Browser-Rezepte mit `login`) */
  credentials?: (Credentials & { totpSecret?: string }) | null;
  /** Gespeicherte Sitzung des Kontos (Browser-Rezepte) */
  session?: Session | null;
  /** Sitzung nach dem Abruf, zum Speichern (auch nach einem Fehler, solange angemeldet) */
  onSession?(session: Session): Promise<void> | void;
  browser?: BrowserSettings;
  since: string;
  /** Schon abgeholt? Dann lädt der Abruf die Rechnung nicht erneut. */
  isKnown(invoiceId: string): boolean;
  /** Neue Rechnung mit Datei; der Aufrufer speichert sie. */
  onInvoice(invoice: InvoiceRef, file: InvoiceFile & { kind: FileKind }): Promise<void>;
  /** Fragt den Nutzer nach einem Code (UI-Dialog); fehlt es, scheitert ctx.ask.code. */
  askCode?(label: string, signal: AbortSignal): Promise<string>;
  /** Code aus dem hinterlegten Postfach; null, wenn keins da ist oder keine Mail kam. */
  mailCode?(options: MailCodeOptions, signal: AbortSignal): Promise<string | null>;
  log?(line: string): void;
  signal?: AbortSignal;
  fetch?: typeof fetch;
}

type RunError = { step: string; message: string; invoiceId?: string };

export type ExecuteResult =
  | { status: "ok"; found: number; downloaded: number; skipped: number; errors: [] }
  | { status: "login_required"; found: 0; downloaded: 0; skipped: 0; errors: RunError[] }
  | { status: "failed"; found: number; downloaded: number; skipped: number; errors: RunError[] };

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

/** Wartezeit von ctx.download: Vorgabe 30 Sekunden, höchstens 5 Minuten */
const DOWNLOAD_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MAX_MS = 5 * 60_000;

/** Wartezeit für ctx.download; ungültig heißt Vorgabe, auch 0 (bei Playwright „ohne Frist“) */
function downloadTimeout(timeoutMs: unknown): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0)
    return DOWNLOAD_TIMEOUT_MS;
  return Math.min(timeoutMs, DOWNLOAD_TIMEOUT_MAX_MS);
}

/** Kontext ohne Browser; Browser-Rezepte ergänzen page, context und die Downloads. */
export function baseContext(
  recipe: Recipe,
  options: Pick<
    ExecuteOptions,
    "secrets" | "credentials" | "askCode" | "mailCode" | "log" | "signal"
  >,
): BaseContext {
  const t = runTexts(recipe.id);
  const log = options.log ?? (() => {});
  const signal = options.signal ?? new AbortController().signal;
  const totpSecret = options.credentials?.totpSecret?.trim();
  const askCode = async (label: string) => {
    if (!options.askCode) throw new Error(t.noOneToAnswer(label));
    log(`? ${label}`);
    return options.askCode(label, signal);
  };
  return {
    secrets: Object.freeze({ ...options.secrets }),
    signal,
    log,
    hasTotp: Boolean(totpSecret),
    totp() {
      if (!totpSecret) throw new Error(t.noTotpSecret);
      let secret: Uint8Array;
      try {
        secret = parseTotpSecret(totpSecret);
      } catch {
        throw new Error(t.totpNotBase32);
      }
      return totp(secret);
    },
    ask: { code: askCode },
    mail: {
      async code(mailOptions) {
        log(`✉ ${mailOptions.label}`);
        const code = options.mailCode ? await options.mailCode(mailOptions, signal) : null;
        if (code) {
          log(`✉ ${t.mailCodeRead}`);
          return code;
        }
        return askCode(mailOptions.label);
      },
    },
    async step(name, fn) {
      if (signal.aborted) throw new RecipeStepError(recipe.id, recipe.version, name, t.aborted);
      log(`→ ${name}`);
      try {
        return await fn();
      } catch (error) {
        if (error instanceof RecipeStepError) throw error;
        throw new RecipeStepError(recipe.id, recipe.version, name, error);
      }
    },
  };
}

/** Ergänzt den Kontext eines Browser-Rezepts um Seite, Downloads und Abrufe mit Sitzung. */
export function browserContext(
  base: BaseContext,
  page: Page,
  context: BrowserContext,
): BrowserContextForRecipe {
  return {
    ...base,
    page,
    context,
    async download(trigger, downloadOptions) {
      const timeout = downloadTimeout(downloadOptions?.timeoutMs);
      const [download] = await Promise.all([page.waitForEvent("download", { timeout }), trigger()]);
      // createReadStream geht auch über CDP; path() nicht, wenn der Browser nicht von uns kommt
      const stream = await download.createReadStream();
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk as Buffer);
      return {
        bytes: new Uint8Array(Buffer.concat(chunks)),
        filename: download.suggestedFilename(),
      };
    },
    async fetchFile(url) {
      const response = await context.request.get(new URL(url, page.url()).toString());
      return {
        status: response.status(),
        contentType: response.headers()["content-type"] ?? "",
        bytes: new Uint8Array(await response.body()),
      };
    },
  };
}

export async function executeRecipe(options: ExecuteOptions): Promise<ExecuteResult> {
  const { recipe } = options;
  const log = options.log ?? (() => {});
  const t = runTexts(recipe.id);
  const base = baseContext(recipe, options);

  const missing = (recipe.secrets ?? []).filter((s) => !options.secrets[s.name]);
  if (missing.length > 0) {
    return failed(0, 0, 0, [
      {
        step: t.checkAccount,
        message: t.secretMissing(missing.map((s) => s.label).join(", ")),
      },
    ]);
  }

  if (recipe.kind === "api") {
    const ctx: ApiContext = { ...base, fetch: options.fetch ?? fetch };
    return run(ctx, recipe, options, log);
  }
  return runInBrowser(recipe, base, options, log);
}

async function runInBrowser(
  recipe: BrowserRecipe,
  base: BaseContext,
  options: ExecuteOptions,
  log: (line: string) => void,
): Promise<ExecuteResult> {
  const t = runTexts(recipe.id);
  let opened: Awaited<ReturnType<typeof openBrowser>>;
  try {
    opened = await openBrowser(options.browser ?? {}, {
      headless: recipe.headless !== false,
      recipeId: recipe.id,
    });
  } catch (error) {
    // Kein Browser: der Rat in der Sprache des Rezepts, nicht der deutsche Text aus browser.ts (Issue #131)
    const message = error instanceof BrowserMissingError ? t.browserMissing : errorMessage(error);
    return failed(0, 0, 0, [{ step: t.startBrowser, message }]);
  }
  let context: BrowserContext | undefined;
  let loggedIn = false;
  try {
    context = await opened.newContext(options.session ?? null);
    const page = await context.newPage();
    const ctx = browserContext(base, page, context);

    try {
      loggedIn = await ctx.step(t.checkLogin, () => recipe.isLoggedIn(ctx));
      if (
        !loggedIn &&
        recipe.login &&
        options.credentials?.username &&
        options.credentials.password
      ) {
        const credentials = {
          username: options.credentials.username,
          password: options.credentials.password,
        };
        await ctx.step(t.logIn, () => recipe.login!(ctx, credentials));
        loggedIn = await ctx.step(t.checkLogin, () => recipe.isLoggedIn(ctx));
        if (!loggedIn)
          throw new RecipeStepError(recipe.id, recipe.version, t.logIn, t.notLoggedInAfterLogin);
      }
    } catch (error) {
      // Login gescheitert (Captcha, falsches Passwort …): der Nutzer meldet sich im Fenster an
      return {
        status: "login_required",
        found: 0,
        downloaded: 0,
        skipped: 0,
        errors: [stepError(error, t.unknownStep)],
      };
    }
    if (!loggedIn) {
      log(t.notLoggedIn);
      return { status: "login_required", found: 0, downloaded: 0, skipped: 0, errors: [] };
    }
    return await run(ctx, recipe, options, log);
  } finally {
    if (context && loggedIn && options.onSession) {
      // Die Sitzung kann sich beim Abruf erneuert haben: immer die neueste speichern
      try {
        await options.onSession(await context.storageState());
      } catch (error) {
        log(t.sessionNotSaved(errorMessage(error)));
      }
    }
    await context?.close().catch(() => {});
    await opened.close();
  }
}

async function run<C extends ApiContext | BrowserContextForRecipe>(
  ctx: C,
  recipe: Recipe,
  options: ExecuteOptions,
  log: (line: string) => void,
): Promise<ExecuteResult> {
  const t = runTexts(recipe.id);
  let invoices: InvoiceRef[];
  try {
    // Je nach Art passt ctx zum Rezept; TypeScript sieht die Verbindung über die Union nicht
    invoices = await (recipe.listInvoices as (c: C, o: { since: string }) => Promise<InvoiceRef[]>)(
      ctx,
      { since: options.since },
    );
  } catch (error) {
    return failed(0, 0, 0, [stepError(error, t.unknownStep)]);
  }

  const errors: RunError[] = [];
  const valid: InvoiceRef[] = [];
  const seen = new Set<string>();
  for (const invoice of invoices) {
    if (!invoice || typeof invoice.id !== "string" || invoice.id === "") {
      errors.push({ step: t.listInvoices, message: t.invoiceWithoutId });
    } else if (!isoDate.test(invoice.date)) {
      errors.push({
        step: t.listInvoices,
        message: t.invalidDate(invoice.date),
        invoiceId: invoice.id,
      });
    } else if (!seen.has(invoice.id)) {
      seen.add(invoice.id);
      valid.push(invoice);
    }
  }
  log(t.found(valid.length));

  let downloaded = 0;
  let skipped = 0;
  for (const invoice of valid) {
    if (invoice.date < options.since || options.isKnown(invoice.id)) {
      skipped++;
      continue;
    }
    try {
      const file = await (recipe.download as (c: C, i: InvoiceRef) => Promise<InvoiceFile>)(
        ctx,
        invoice,
      );
      const kind = detectFileKind(file.bytes);
      if (!kind) {
        throw new RecipeStepError(recipe.id, recipe.version, t.checkFile, t.notPdfOrXml);
      }
      await options.onInvoice(invoice, { bytes: file.bytes, filename: file.filename, kind });
      downloaded++;
    } catch (error) {
      errors.push({ ...stepError(error, t.unknownStep), invoiceId: invoice.id });
    }
  }
  if (errors.length > 0) return failed(valid.length, downloaded, skipped, errors);
  return { status: "ok", found: valid.length, downloaded, skipped, errors: [] };
}

function stepError(error: unknown, unknownStep: string): { step: string; message: string } {
  if (error instanceof RecipeStepError)
    return { step: error.step, message: errorMessage(error.cause) };
  return { step: unknownStep, message: errorMessage(error) };
}

function failed(
  found: number,
  downloaded: number,
  skipped: number,
  errors: RunError[],
): ExecuteResult {
  return { status: "failed", found, downloaded, skipped, errors };
}
