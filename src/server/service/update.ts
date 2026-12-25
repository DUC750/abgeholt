/**
 * Hinweis auf eine neue Version (#204): höchstens einmal am Tag eine anonyme GET-Anfrage an die GitHub-Releases,
 * abschaltbar; installiert wird nichts. Ohne eigene Versionsnummer (aus dem Repo, Demo, Tests) keine Anfrage. In
 * settings liegen der Schalter („update“) und der letzte Stand („updateCheck“) getrennt, damit eine laufende Prüfung
 * ein gleichzeitiges Abschalten nicht überschreibt. Teil von createService (../service.ts).
 */
import { eq } from "drizzle-orm";
import { settings } from "../db/schema.ts";
import { unreadableAsNull } from "../secrets.ts";
import type { Ctx } from "./context.ts";

const REPOSITORY = "Speicherstadt/abgeholt";
const LATEST_RELEASE = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const DAY_MS = 24 * 3600_000;

export interface UpdateStatus {
  /** Ob diese Ausgabe eine Versionsnummer hat, also überhaupt prüfen kann */
  supported: boolean;
  enabled: boolean;
  /** Veröffentlichte neuere Version; der Link ist selbst gebaut, nicht aus der Antwort */
  newer: { version: string; url: string } | null;
}

/** null, wenn Gespeichertes nicht lesbar ist (secret.key fehlt oder passt nicht) */
async function read(c: Ctx, key: "update" | "updateCheck") {
  const row = c.db.select().from(settings).where(eq(settings.key, key)).get();
  return row ? await unreadableAsNull(c.cipher.decrypt(row.valueCiphertext)) : {};
}

/** Ab Werk an; ein nicht lesbarer Schalter gilt als aus, er könnte abgeschaltet gewesen sein */
async function isEnabled(c: Ctx) {
  const stored = await read(c, "update");
  return stored !== null && stored.enabled !== "0";
}

async function write(c: Ctx, key: "update" | "updateCheck", value: Record<string, string>) {
  const valueCiphertext = await c.cipher.encrypt(value);
  c.db
    .insert(settings)
    .values({ key, valueCiphertext, updatedAt: c.iso() })
    .onConflictDoUpdate({ target: settings.key, set: { valueCiphertext, updatedAt: c.iso() } })
    .run();
}

/** Die drei Zahlen und ob ein Zusatz wie „-rc.1“ folgt */
function parseVersion(version: string) {
  const match = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(-.+)?$/.exec(version);
  return match && { numbers: match.slice(1, 4).map(Number), prerelease: Boolean(match[4]) };
}

/** Ob `latest` (ohne Zusatz) neuer ist als `current`; auf einen Release Candidate folgt die fertige Version */
function isNewer(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  const difference = a.numbers.map((n, i) => n - (b.numbers[i] ?? 0)).find((d) => d !== 0);
  return difference === undefined ? b.prerelease : difference > 0;
}

export async function getUpdateStatus(c: Ctx): Promise<UpdateStatus> {
  const current = c.options.version;
  const enabled = await isEnabled(c);
  const latest = (await read(c, "updateCheck"))?.latest ?? "";
  const show = enabled && current !== undefined && isNewer(latest, current);
  return {
    supported: current !== undefined,
    enabled,
    newer: show
      ? { version: latest, url: `https://github.com/${REPOSITORY}/releases/tag/v${latest}` }
      : null,
  };
}

export async function saveUpdateSettings(c: Ctx, input: { enabled: boolean }) {
  await write(c, "update", { enabled: input.enabled ? "1" : "0" });
  return getUpdateStatus(c);
}

/** Version des neuesten Releases; null bei jedem Fehler und bei allem, was nicht wie „v1.2.3“ aussieht */
async function fetchLatestVersion(request: typeof fetch): Promise<string | null> {
  try {
    const response = await request(LATEST_RELEASE, {
      // Nichts, was diesen Rechner unterscheidet; GitHub verlangt nur irgendeinen User-Agent
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Abgeholt" },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const { tag_name: tag } = (await response.json()) as { tag_name?: unknown };
    if (typeof tag !== "string") return null;
    return /^v(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(tag)?.[1] ?? null;
  } catch {
    // Offline oder GitHub nicht erreichbar: morgen wieder
    return null;
  }
}

/** Im Takt aufgerufen (app.ts): fragt, wenn die letzte Anfrage einen Tag her ist, ob erfolgreich oder nicht */
export async function checkForUpdateIfDue(c: Ctx): Promise<void> {
  if (c.options.version === undefined) return;
  if (!(await isEnabled(c))) return;
  // Ein nicht lesbarer letzter Stand wird überschrieben, er lässt sich neu holen
  const last = (await read(c, "updateCheck")) ?? {};
  if (last.checkedAt && c.now().getTime() - Date.parse(last.checkedAt) < DAY_MS) return;
  const check = { checkedAt: c.iso(), latest: last.latest ?? "" };
  // Vor der Anfrage gemerkt: auch ein Abbruch mittendrin zählt als die Anfrage des Tages
  await write(c, "updateCheck", check);
  const latest = await fetchLatestVersion(c.options.fetch ?? fetch);
  if (latest) await write(c, "updateCheck", { ...check, latest });
}
