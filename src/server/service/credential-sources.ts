/**
 * Zugangsdaten aus einer Vorlage (credential-sources/): Abgeholt startet das dort beschriebene Programm mit fester
 * Argumentliste, ohne Shell, mit schmaler Umgebung, Zeitlimit und begrenzter Ausgabe, liest die JSON-Ausgabe und gibt
 * nur Benutzername, Passwort und TOTP-Secret an den Login weiter. Die Werte landen nie in Datenbank, Protokoll oder
 * API-Antworten; Fehlermeldungen enthalten weder Ausgabe noch Zugangsdaten.
 */
import { execFile } from "node:child_process";
import type { Recipe } from "../../recipe/contract.ts";
import { canLogInAutomatically } from "../../recipe/login-methods.ts";
import {
  CREDENTIAL_SOURCE_COMMANDS,
  type CredentialSourceTemplate,
  credentialRefProblem,
} from "../credential-sources.ts";
import { type Ctx, ServiceError } from "./context.ts";

export const DEFAULT_CREDENTIAL_TIMEOUT_MS = 10_000;
const DEFAULT_CREDENTIAL_MAX_OUTPUT_BYTES = 1024 * 1024;

interface ResolvedCredentials {
  username: string;
  password: string;
  totpSecret?: string;
}

interface ResolveOptions {
  /** Nur diese Umgebung sieht das Programm; PATH, HOME und die in der Vorlage genannten Variablen werden daraus genommen. */
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  maxOutputBytes?: number;
  /** false bei einem Anmeldeweg mit Code: Der Eintrag darf ohne Passwort sein, und keines wird weitergegeben */
  needsPassword?: boolean;
}

const invalidOutput = (message = "Zugangsdaten-Quelle liefert keine gültigen Zugangsdaten") =>
  new ServiceError(400, "credential_source_invalid_output", message);

const failed = () =>
  new ServiceError(400, "credential_source_failed", "Zugangsdaten-Programm ist gescheitert");

const refInvalid = () =>
  new ServiceError(
    400,
    "credential_ref_invalid",
    "Verweis ist ungültig (nur Buchstaben, Ziffern und . _ : -, nicht mit -, höchstens 200 Zeichen)",
  );

const templateUnknown = (id: string) =>
  new ServiceError(400, "credential_template_unknown", `Unbekannte Zugangsdaten-Vorlage: ${id}`, {
    params: { id },
  });

/** Liest einen Wert über einen JSON-Pfad; nur eigene Eigenschaften, nie Prototyp-Felder. */
function readPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, segment) => {
    if (current === null || typeof current !== "object" || !Object.hasOwn(current, segment))
      return undefined;
    return (current as Record<string, unknown>)[segment];
  }, value);
}

/** Schmale Umgebung: PATH, HOME und die in der Vorlage genannten Variablen, sonst nichts. */
function filteredEnv(
  source: Record<string, string | undefined>,
  declared: string[] | undefined,
): Record<string, string> {
  const keys = ["PATH", "HOME", ...(declared ?? [])];
  return Object.fromEntries(
    keys.flatMap((key) => {
      const value = source[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );
}

const errorOf = (error: unknown) =>
  error !== null && typeof error === "object"
    ? (error as { killed?: unknown; code?: unknown })
    : {};

/** Startet das Programm mit Argumentliste ohne Shell und liefert stdout; Ausgabe wird nie in Fehlern genannt. */
function runProgram(
  command: string,
  args: string[],
  env: Record<string, string>,
  timeoutMs: number,
  maxOutputBytes: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        shell: false,
        env,
        encoding: "utf8",
        timeout: timeoutMs,
        killSignal: "SIGKILL",
        maxBuffer: maxOutputBytes,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          const info = errorOf(error);
          if (info.killed === true || info.code === "ETIMEDOUT")
            reject(
              new ServiceError(
                400,
                "credential_source_timeout",
                "Zeitlimit der Zugangsdaten-Quelle überschritten",
              ),
            );
          else if (info.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
            reject(
              new ServiceError(
                400,
                "credential_source_output_limit",
                "Ausgabe der Zugangsdaten-Quelle ist zu groß",
              ),
            );
          else reject(failed());
          return;
        }
        resolve(stdout);
      },
    );
  });
}

/** Prüft eine Vorlage zur Laufzeit noch einmal auf die sicherheitskritischen Teile. */
function commandArgs(template: CredentialSourceTemplate, ref: string) {
  if (!(CREDENTIAL_SOURCE_COMMANDS as readonly string[]).includes(template.command[0] ?? ""))
    throw failed();
  const refs = template.command.filter((arg) => arg === "{{ref}}");
  if (refs.length !== 1) throw failed();
  return template.command.slice(1).map((arg) => (arg === "{{ref}}" ? ref : arg));
}

export function validateCredentialSource(
  templates: CredentialSourceTemplate[],
  recipe: Recipe,
  templateId: string | undefined,
  ref: string | undefined,
) {
  if (!canLogInAutomatically(recipe))
    throw new ServiceError(
      400,
      "credential_source_login_only",
      "Zugangsdaten aus einer Quelle gibt es nur für Rezepte mit automatischer Anmeldung",
    );
  const id = templateId ?? "";
  const template = templates.find((t) => t.id === id);
  if (!template) throw templateUnknown(id);
  if (!ref || credentialRefProblem(ref)) throw refInvalid();
  return { templateId: template.id, ref };
}

/** Löst die Zugangsdaten eines Kontos aus seiner Vorlage und seinem Verweis auf. */
export async function resolveCredentialSource(
  template: CredentialSourceTemplate,
  ref: string,
  options: ResolveOptions = {},
): Promise<ResolvedCredentials> {
  if (credentialRefProblem(ref)) throw refInvalid();
  const args = commandArgs(template, ref);
  const env = filteredEnv(options.env ?? process.env, template.env);
  const stdout = await runProgram(
    template.command[0]!,
    args,
    env,
    options.timeoutMs ?? DEFAULT_CREDENTIAL_TIMEOUT_MS,
    options.maxOutputBytes ?? DEFAULT_CREDENTIAL_MAX_OUTPUT_BYTES,
  );
  const parsed = (() => {
    try {
      return JSON.parse(stdout) as unknown;
    } catch {
      throw invalidOutput("Zugangsdaten-Quelle liefert kein gültiges JSON");
    }
  })();
  if (template.success !== undefined && readPath(parsed, template.success) !== true)
    throw invalidOutput("Zugangsdaten-Quelle meldet keinen Erfolg");
  const username = readPath(parsed, template.fields.username);
  if (typeof username !== "string" || username.length === 0) throw invalidOutput();
  if (options.needsPassword === false) return { username, password: "" };
  const password = readPath(parsed, template.fields.password);
  if (typeof password !== "string" || password.length === 0) throw invalidOutput();
  const totp = template.fields.totp ? readPath(parsed, template.fields.totp) : undefined;
  if (totp !== undefined && totp !== null && typeof totp !== "string") throw invalidOutput();
  return {
    username,
    password,
    ...(typeof totp === "string" && totp.length > 0 ? { totpSecret: totp } : {}),
  };
}

export async function resolveAccountCredentials(
  c: Ctx,
  account: { credentialTemplate: string | null; credentialRef: string | null },
  needsPassword: boolean,
): Promise<ResolvedCredentials> {
  const template = (c.options.credentialSources ?? []).find(
    (t) => t.id === account.credentialTemplate,
  );
  if (!template) throw templateUnknown(account.credentialTemplate ?? "");
  const ref = account.credentialRef ?? "";
  if (credentialRefProblem(ref)) throw refInvalid();
  return resolveCredentialSource(template, ref, {
    env: c.options.credentialSourceEnv ?? process.env,
    timeoutMs: c.options.credentialSourceTimeoutMs,
    maxOutputBytes: c.options.credentialSourceMaxOutputBytes,
    needsPassword,
  });
}

/** Vorlagen für die Oberfläche: nur Name, Beschreibung und README, kein Befehl, kein Programm. */
export function listCredentialSources(c: Ctx) {
  return (c.options.credentialSources ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description ?? null,
    readme: t.readme,
  }));
}
