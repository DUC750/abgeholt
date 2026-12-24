/**
 * Zugangsdaten-Quellen: ein Ordner je Vorlage unter credential-sources/<name>/ mit source.json (reines JSON, kein
 * Code) und README.md. Keine zentrale Liste; beim Start wird jede Datei geprüft, eine fehlerhafte Vorlage mit
 * Meldung übergangen. Die Vorlage beschreibt ein festes Programm mit Argumentliste, dessen JSON-Ausgabe die
 * Zugangsdaten enthält. Am Konto stehen nur Vorlage und Verweis; ein Befehl kommt nie aus Oberfläche, API oder MCP.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/** Feste Liste erlaubter Programme (erstes Element von command); absichtlich im Code, nicht in einer Konfiguration. */
export const CREDENTIAL_SOURCE_COMMANDS = ["aac", "bw", "op", "keepassxc-cli", "kennwort"] as const;

export const CREDENTIAL_REF_MAX_LENGTH = 200;
const CREDENTIAL_REF_PATTERN = /^[A-Za-z0-9._:][A-Za-z0-9._:-]*$/;

const text = z.object({ de: z.string().min(1), en: z.string().min(1) }).strict();

const jsonPath = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/, "Pfad wie credential.username erwartet");

const templateSchema = z
  .object({
    name: z.string().min(1),
    description: text.optional(),
    /** Festes Programm und Argumente; {{ref}} steht als eigenes Argument genau einmal darin. */
    command: z.array(z.string().min(1).max(500)).min(1).max(100),
    /** JSON-Pfade der Zugangsdaten in der Ausgabe des Programms. */
    fields: z
      .object({
        username: jsonPath,
        password: jsonPath,
        totp: jsonPath.optional(),
      })
      .strict(),
    /** Optionaler Pfad eines Erfolgsfeldes; die Ausgabe gilt nur bei true als Erfolg. */
    success: jsonPath.optional(),
    /**
     * Zeitlimit für das Programm in Millisekunden, wenn das allgemeine nicht reicht, etwa weil es auf eine Freigabe
     * von Hand wartet.
     */
    timeoutMs: z.number().int().min(1000).max(300_000).optional(),
    /** Zusätzliche Umgebungsvariablen, die das Programm aus der Umgebung von Abgeholt bekommt (z. B. BW_SESSION). */
    env: z
      .array(
        z.string().regex(/^[A-Z][A-Z0-9_]*$/, "Variablenname nur Großbuchstaben, Ziffern und _"),
      )
      .max(50)
      .optional(),
  })
  .strict();

export type CredentialSourceTemplate = z.infer<typeof templateSchema> & {
  /** Kennung aus dem Ordnernamen */
  id: string;
  readme: string | null;
};

export interface CredentialSourceError {
  id: string;
  message: string;
}

const UNSAFE_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

const safePath = (path: string) =>
  path.split(".").every((segment) => !UNSAFE_SEGMENTS.has(segment));

/** Regeln über das Schema hinaus: feste Programme, Verweis als eigenes Argument, genau einmal, keine anderen
 * Platzhalter, sichere JSON-Pfade, keine doppelten Variablennamen. */
function checkRules(t: z.infer<typeof templateSchema>) {
  if (!(CREDENTIAL_SOURCE_COMMANDS as readonly string[]).includes(t.command[0] ?? ""))
    throw new Error(
      `Programm nicht erlaubt: ${t.command[0] ?? ""} (möglich: ${CREDENTIAL_SOURCE_COMMANDS.join(", ")})`,
    );
  const refs = t.command.filter((arg) => arg === "{{ref}}");
  if (refs.length !== 1) throw new Error("command braucht genau ein Argument {{ref}}");
  const otherPlaceholders = t.command.filter(
    (arg) => arg !== "{{ref}}" && (arg.includes("{{") || arg.includes("}}")),
  );
  if (otherPlaceholders.length > 0)
    throw new Error("command darf außer dem Argument {{ref}} keine Platzhalter enthalten");
  const paths = [t.fields.username, t.fields.password, t.fields.totp, t.success].filter(
    (path): path is string => path !== undefined,
  );
  if (paths.some((path) => !safePath(path)))
    throw new Error("JSON-Pfad enthält einen reservierten Namen");
  if (new Set(t.env ?? []).size !== (t.env ?? []).length)
    throw new Error("env enthält einen Namen doppelt");
}

/** Liest die source.json als JSON; wirft mit einer lesbaren Meldung. */
function parseTemplateJson(json: string): unknown {
  try {
    return JSON.parse(json) as unknown;
  } catch (error) {
    throw new Error(`source.json ist kein JSON: ${error instanceof Error ? error.message : error}`);
  }
}

/** Prüft den Inhalt einer source.json; wirft mit einer lesbaren Meldung. */
export function parseCredentialSourceTemplate(
  id: string,
  json: string,
  readme: string | null,
): CredentialSourceTemplate {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id))
    throw new Error("Ordnername: nur Kleinbuchstaben, Ziffern und -");
  const raw = parseTemplateJson(json);
  const result = templateSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`source.json: ${issue?.path.join(".") || "Wurzel"}: ${issue?.message}`);
  }
  checkRules(result.data);
  return { ...result.data, id, readme };
}

/** Schon gelesene Dateien (in der App eingebettet, scripts/app.ts) prüfen; fehlerhafte werden gemeldet. */
export function credentialSourcesFrom(
  files: { id: string; json: string; readme: string | null }[],
) {
  const templates: CredentialSourceTemplate[] = [];
  const errors: CredentialSourceError[] = [];
  for (const file of files) {
    try {
      templates.push(parseCredentialSourceTemplate(file.id, file.json, file.readme));
    } catch (error) {
      errors.push({ id: file.id, message: error instanceof Error ? error.message : String(error) });
    }
  }
  templates.sort((a, b) => a.name.localeCompare(b.name, "de"));
  return { templates, errors };
}

/** Liest credential-sources/<name>/source.json und README.md; ein Ordner ohne source.json ist ein Fehler. */
export async function loadCredentialSources(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const folders = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("_"))
    .map((e) => e.name)
    .sort();
  const files: { id: string; json: string; readme: string | null }[] = [];
  const errors: CredentialSourceError[] = [];
  for (const id of folders) {
    const json = await readFile(join(dir, id, "source.json"), "utf8").catch(() => null);
    if (json === null) {
      errors.push({ id, message: "source.json fehlt" });
      continue;
    }
    const readme = await readFile(join(dir, id, "README.md"), "utf8").catch(() => null);
    files.push({ id, json, readme });
  }
  const loaded = credentialSourcesFrom(files);
  return { templates: loaded.templates, errors: [...errors, ...loaded.errors] };
}

/** Prüft den Verweis (Domain oder Eintrags-ID); null: in Ordnung. */
export function credentialRefProblem(ref: string): string | null {
  if (ref.length === 0) return "Verweis fehlt";
  if (ref.length > CREDENTIAL_REF_MAX_LENGTH)
    return `Verweis ist zu lang (höchstens ${CREDENTIAL_REF_MAX_LENGTH} Zeichen)`;
  if (ref.startsWith("-")) return "Verweis darf nicht mit - beginnen";
  if (!CREDENTIAL_REF_PATTERN.test(ref))
    return "Verweis darf nur Buchstaben, Ziffern und . _ : - enthalten";
  return null;
}
