/**
 * Ein eigenes Rezept als Pull Request an Speicherstadt/abgeholt einreichen, aus der Oberfläche (nie über MCP oder ein
 * API-Token): erst auf persönliche Daten prüfen und einen bestandenen Testlauf des aktuellen Stands verlangen, dann
 * Anmeldung bei GitHub per Device Flow (der Nutzer bestätigt einen Code auf github.com), Fork, ein Commit mit recipe.ts
 * und README.md, Pull Request. Das Token lebt nur im Speicher und ist nach dem Einreichen weg.
 * Teil von createService (../service.ts).
 */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { countryOfRecipe, recipePathFromId, toRepoRecipeSource } from "../../recipe/recipe-path.ts";
import { invoices, settings } from "../db/schema.ts";
import { unreadableAsNull } from "../secrets.ts";
import { type Ctx, ServiceError } from "./context.ts";
import { getRecipeSource } from "./own-recipes.ts";

/** OAuth App „Abgeholt“ der Organisation Speicherstadt (öffentlich; Device Flow braucht kein Secret) */
const CLIENT_ID = "Ov23liK5rpklUCRc18oW";
const TARGET_REPO = process.env.ABGEHOLT_RECIPES_REPO ?? "Speicherstadt/abgeholt";

export type Finding = { line: number; kind: string; text: string };

/** Ein bestandener Testlauf: Stand des Rezepts (Hash) und was er gefunden hat, ohne Rechnungsnummern */
type TestRun = { hash: string; at: string; found: number; samples: number };

type SubmissionState =
  | { status: "code"; code: string; url: string; expiresAt: string }
  | { status: "running"; step: string }
  | { status: "done"; pr: string }
  | { status: "error"; message: string };

const active = new WeakMap<Ctx, Map<string, SubmissionState>>();
const submissions = (c: Ctx) => {
  const existing = active.get(c);
  if (existing) return existing;
  const created = new Map<string, SubmissionState>();
  active.set(c, created);
  return created;
};

const hashOf = (source: string, readme: string | null) =>
  createHash("sha256")
    .update(source)
    .update("\0")
    .update(readme ?? "")
    .digest("hex");

/**
 * Persönliche Daten, die nicht in ein öffentliches Rezept gehören: Rechnungsnummern aus deiner Datenbank, IBAN,
 * E-Mail-Adressen (außer Beispiel- und noreply-Adressen) und lange Ziffernfolgen. Kein Beweis, dass nichts drin ist,
 * aber das Häufige; den Rest siehst du in der Vorschau.
 */
export function findPersonalData(text: string, ownNumbers: string[] = []): Finding[] {
  const findings: Finding[] = [];
  const numbers = ownNumbers.filter((n) => n.length >= 6);
  for (const [i, line] of text.split("\n").entries()) {
    const add = (kind: string, match: string) =>
      findings.push({ line: i + 1, kind, text: `${match.slice(0, 3)}…${match.slice(-2)}` });
    for (const n of numbers) if (line.includes(n)) add("Rechnungsnummer aus deinem Konto", n);
    // Vierergruppen, mit oder ohne Leerzeichen; die letzte Gruppe darf kürzer sein (DE: 22 Zeichen)
    for (const m of line.matchAll(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g))
      add("IBAN", m[0]);
    for (const m of line.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) {
      if (
        !/@(?:example\.|[\w-]+\.example|[\w.-]*\.test\b)|^(?:no-?reply|support|rechnung|billing)@/i.test(
          m[0],
        )
      )
        add("E-Mail-Adresse", m[0]);
    }
    // Lange Ziffernfolgen (Kunden-, Vertrags-, Telefonnummern); Zahlen mit _ wie 30_000 sind Code
    for (const m of line.matchAll(/(?<![\w_.])\d{9,}(?![\w_])/g)) add("lange Ziffernfolge", m[0]);
  }
  return findings;
}

const settingsKey = (id: string) => `testRun:${id}`;

/** Merkt sich einen bestandenen Testlauf (aus testRecipe), gebunden an den Stand des Rezepts */
export async function rememberTestRun(c: Ctx, id: string, found: number, samples: number) {
  if (!c.state.own.has(id)) return;
  const { source, readme } = await getRecipeSource(c, id);
  const valueCiphertext = await c.cipher.encrypt({
    hash: hashOf(source, readme),
    at: c.iso(),
    found: String(found),
    samples: String(samples),
  });
  c.db
    .insert(settings)
    .values({ key: settingsKey(id), valueCiphertext, updatedAt: c.iso() })
    .onConflictDoUpdate({ target: settings.key, set: { valueCiphertext, updatedAt: c.iso() } })
    .run();
}

async function loadTestRun(c: Ctx, id: string): Promise<TestRun | null> {
  const row = c.db
    .select()
    .from(settings)
    .where(eq(settings.key, settingsKey(id)))
    .get();
  if (!row) return null;
  // Unlesbar: neu testen
  const v = await unreadableAsNull(c.cipher.decrypt(row.valueCiphertext));
  if (!v) return null;
  return {
    hash: v.hash ?? "",
    at: v.at ?? "",
    found: Number(v.found),
    samples: Number(v.samples),
  };
}

/** Was vor dem Einreichen zu sehen ist: Funde, Testlauf des aktuellen Stands, Titel, laufende Einreichung */
export async function getSubmission(c: Ctx, id: string) {
  if (!c.state.own.has(id))
    throw new ServiceError(404, "own_recipe_not_found", `Kein eigenes Rezept „${id}“`, {
      params: { id },
    });
  const { source, readme } = await getRecipeSource(c, id);
  const numbers = c.db
    .select({ n: invoices.invoiceId })
    .from(invoices)
    .where(eq(invoices.recipeId, id))
    .all()
    .map((r) => r.n);
  const test = await loadTestRun(c, id);
  const current = test?.hash === hashOf(source, readme) ? test : null;
  return {
    id,
    repair: c.builtIn.has(id),
    title: titleFor(c, id),
    findings: [
      ...findPersonalData(source, numbers).map((f) => ({ ...f, file: "recipe.ts" })),
      ...findPersonalData(readme ?? "", numbers).map((f) => ({ ...f, file: "README.md" })),
    ],
    readme: readme !== null,
    testRun: current && { at: current.at, found: current.found, samples: current.samples },
    state: submissions(c).get(id) ?? null,
  };
}

function titleFor(c: Ctx, id: string) {
  const name = c.recipes.get(id)?.recipe.name ?? id;
  return c.builtIn.has(id) ? `Rezept ${name}: Reparatur` : `Rezept: ${name}`;
}

/**
 * Startet das Einreichen: prüft die Bedingungen, holt bei GitHub einen Code für den Nutzer und wartet im Hintergrund
 * auf seine Bestätigung. `findingsReviewed`: Der Nutzer hat die Funde angesehen und bestätigt, dass es keine
 * persönlichen Daten sind.
 */
export async function startSubmission(c: Ctx, id: string, input: { findingsReviewed: boolean }) {
  const overview = await getSubmission(c, id);
  if (!overview.readme)
    throw new ServiceError(
      400,
      "submission_readme_missing",
      "Zum Einreichen braucht das Rezept eine README.md",
    );
  if (!overview.testRun)
    throw new ServiceError(
      400,
      "submission_test_missing",
      "Erst testen: Der aktuelle Stand des Rezepts hat keinen bestandenen Testlauf",
    );
  if (overview.findings.length > 0 && !input.findingsReviewed)
    throw new ServiceError(
      400,
      "submission_findings_unconfirmed",
      "Erst die Funde prüfen und bestätigen, dass es keine persönlichen Daten sind",
    );
  const pending = overview.state;
  if (pending && (pending.status === "code" || pending.status === "running"))
    throw new ServiceError(409, "submission_running", "Das Rezept wird schon eingereicht");

  const f = c.options.fetch ?? fetch;
  const response = await f("https://github.com/login/device/code", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, scope: "public_repo" }),
  });
  const device = (await response.json().catch(() => null)) as {
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
  } | null;
  if (!response.ok || !device?.device_code || !device.user_code)
    throw new ServiceError(
      400,
      "submission_github_no_code",
      `GitHub hat keinen Code geliefert (HTTP ${response.status})`,
      { params: { status: response.status } },
    );
  const expiresAt = new Date(c.now().getTime() + (device.expires_in ?? 900) * 1000);
  submissions(c).set(id, {
    status: "code",
    code: device.user_code,
    url: device.verification_uri ?? "https://github.com/login/device",
    expiresAt: expiresAt.toISOString(),
  });
  void pollForToken(c, id, device.device_code, device.interval ?? 5, expiresAt).catch(
    (error: unknown) =>
      submissions(c).set(id, {
        status: "error",
        message: error instanceof Error ? error.message : String(error),
      }),
  );
  return getSubmission(c, id);
}

/** Fragt GitHub im Takt, bis der Nutzer den Code bestätigt hat, und reicht dann ein */
async function pollForToken(
  c: Ctx,
  id: string,
  deviceCode: string,
  interval: number,
  expiresAt: Date,
) {
  const f = c.options.fetch ?? fetch;
  let pause = interval;
  while (c.now() < expiresAt) {
    await Bun.sleep(pause * 1000);
    const response = await f("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        device_code: deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      }),
    });
    const json = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
      interval?: number;
    };
    if (json.access_token) return submit(c, id, json.access_token);
    if (json.error === "slow_down") pause = json.interval ?? pause + 5;
    else if (json.error === "access_denied") throw new Error("Bei GitHub abgelehnt");
    else if (json.error && json.error !== "authorization_pending")
      throw new Error(`GitHub: ${json.error}`);
  }
  throw new Error("Der Code ist abgelaufen, bitte noch einmal einreichen");
}

/**
 * Fork, Zweig, ein Commit mit recipe.ts und README.md unter recipes/<land>/<name>/ bzw. recipes/global/<name>/ (Import
 * des Vertrags auf die tiefere Ebene umgeschrieben), Pull Request; das Token verlässt diese Funktion nicht
 */
async function submit(c: Ctx, id: string, token: string) {
  const f = c.options.fetch ?? fetch;
  const setStep = (s: string) => submissions(c).set(id, { status: "running", step: s });
  const gh = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const r = await f(`https://api.github.com${path}`, {
      method: method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await r.json().catch(() => ({}))) as T & { message?: string };
    if (!r.ok) throw new Error(`GitHub ${method} ${path}: ${json.message ?? r.status}`);
    return json;
  };

  const { source, readme } = await getRecipeSource(c, id);
  const overview = await getSubmission(c, id);
  setStep("Konto lesen");
  const { login } = await gh<{ login: string }>("GET", "/user");
  const [, repo] = TARGET_REPO.split("/");
  setStep("Fork anlegen");
  await gh("POST", `/repos/${TARGET_REPO}/forks`, { default_branch_only: true });
  const fork = `${login}/${repo}`;
  for (let i = 0; i < 20; i++) {
    const ok = await gh("GET", `/repos/${fork}`).then(
      () => true,
      () => false,
    );
    if (ok) break;
    await Bun.sleep(2000);
  }
  setStep("Zweig anlegen");
  const base = await gh<{ object: { sha: string } }>(
    "GET",
    `/repos/${TARGET_REPO}/git/ref/heads/main`,
  );
  const baseCommit = await gh<{ tree: { sha: string } }>(
    "GET",
    `/repos/${TARGET_REPO}/git/commits/${base.object.sha}`,
  );
  const branch = `recipe-${id}-${c.now().getTime().toString(36)}`;
  await gh("POST", `/repos/${fork}/git/refs`, {
    ref: `refs/heads/${branch}`,
    sha: base.object.sha,
  });
  setStep("Rezept hochladen");
  const folder = `recipes/${recipePathFromId(id)}`;
  const checkedDate = (overview.testRun?.at ?? c.iso()).slice(0, 10);
  const tree = await gh<{ sha: string }>("POST", `/repos/${fork}/git/trees`, {
    base_tree: baseCommit.tree.sha,
    tree: [
      {
        path: `${folder}/recipe.ts`,
        mode: "100644",
        type: "blob",
        content: ensureTrailingNewline(toRepoRecipeSource(source)),
      },
      {
        path: `${folder}/README.md`,
        mode: "100644",
        type: "blob",
        content: prepareReadmeForRepo(readme ?? "", id, checkedDate),
      },
    ],
  });
  const commit = await gh<{ sha: string }>("POST", `/repos/${fork}/git/commits`, {
    message: `${overview.title}\n\nEingereicht aus Abgeholt.`,
    tree: tree.sha,
    parents: [base.object.sha],
  });
  await gh("PATCH", `/repos/${fork}/git/refs/heads/${branch}`, { sha: commit.sha });
  setStep("Pull Request öffnen");
  const pr = await gh<{ html_url: string }>("POST", `/repos/${TARGET_REPO}/pulls`, {
    title: overview.title,
    head: `${login}:${branch}`,
    base: "main",
    body: prBody(overview),
    maintainer_can_modify: true,
  });
  submissions(c).set(id, { status: "done", pr: pr.html_url });
}

const ensureTrailingNewline = (text: string) => (text.endsWith("\n") ? text : `${text}\n`);

/** Pflichtzeile am Ende der README je Land (wie test/recipe-readmes.test.ts) */
const CHECKED_LABEL: Record<string, { label: string; pattern: RegExp }> = {
  de: { label: "Zuletzt geprüft", pattern: /^Zuletzt geprüft: \d{4}-\d{2}-\d{2}$/ },
  global: { label: "Last checked", pattern: /^Last checked: \d{4}-\d{2}-\d{2}$/ },
};

/**
 * Ergänzt die README für das Repo um die „Zuletzt geprüft:“- bzw. „Last checked:“-Zeile (falls sie für das Land fehlt)
 * und einen abschließenden Zeilenumbruch.
 */
export function prepareReadmeForRepo(readme: string, id: string, date: string): string {
  const trimmed = readme.trimEnd();
  const group = countryOfRecipe(id) ?? "global";
  const spec = CHECKED_LABEL[group];
  if (!spec) return ensureTrailingNewline(trimmed);
  const lastLine = trimmed.split("\n").at(-1) ?? "";
  if (spec.pattern.test(lastLine)) return ensureTrailingNewline(trimmed);
  return `${trimmed}\n\n${spec.label}: ${date}\n`;
}

function prBody(overview: Awaited<ReturnType<typeof getSubmission>>) {
  const t = overview.testRun;
  return [
    "## Was",
    "",
    overview.repair
      ? `Reparatur des Rezepts \`${overview.id}\`, eingereicht aus Abgeholt.`
      : `Neues Rezept \`${overview.id}\`, eingereicht aus Abgeholt.`,
    "",
    "## Geprüft",
    "",
    t
      ? `Testlauf in Abgeholt am ${t.at.slice(0, 10)}: ${t.found} Rechnungen gefunden, ${t.samples} zur Probe als Datei geladen.`
      : "Kein Testlauf.",
    "Vor dem Einreichen auf persönliche Daten geprüft (Rechnungsnummern aus dem Konto, IBAN, E-Mail, lange Ziffernfolgen).",
    "- [ ] Fehlende Pflichtfelder sind ein Fehler, Gutschriften negativ (`docs/rezepte-entwickeln.md`, „Rules“).",
    "",
    "Bitte vor dem Merge prüfen: Ein Rezept läuft mit den Rechten der App.",
  ].join("\n");
}
