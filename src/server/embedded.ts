/**
 * Was in der App als eine Datei steckt (scripts/app.ts erzeugt den Einstieg): Rezepte, Ziel-Vorlagen, Oberfläche und
 * Migrationen. Aus dem Repo gestartet ist nichts eingebettet; dann liest Abgeholt recipes/, targets/, dist/ und drizzle/
 * vom Datenträger.
 */
import { createHash } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface Embedded {
  version: string;
  recipes: { id: string; mod: { default?: unknown }; readme: string | null; source: string }[];
  /** Ziel-Vorlagen: Ordnername, Text von target.json und README.md; geprüft wird beim Start (src/server/targets.ts) */
  targets: { id: string; json: string; readme: string | null }[];
  /** Zugangsdaten-Vorlagen: Ordnername, Text von source.json und README.md; geprüft beim Start (src/server/credential-sources.ts) */
  credentialSources: { id: string; json: string; readme: string | null }[];
  /** Text von src/recipe/contract.ts: eigene Rezepte im Datenordner importieren ihn wie im Repo */
  contract: string;
  /** Pfad der Oberfläche („/index.html“, „/assets/…“) → eingebettete Datei */
  ui: Record<string, string>;
  /** Pfad unter drizzle/ („0000_….sql“, „meta/_journal.json“) → Inhalt */
  migrations: Record<string, string>;
  /** Version von playwright-core und seine Dateien (Pfad im Paket → eingebettete Datei); siehe recipe/playwright.ts */
  playwright: { version: string; files: Record<string, string> };
}

let embedded: Embedded | null = null;

/** @public Vom erzeugten Einstieg .app/start.ts aufgerufen (scripts/app.ts) */
export function setEmbedded(e: Embedded) {
  embedded = e;
}

export function getEmbedded(): Embedded | null {
  return embedded;
}

/**
 * Drizzle liest Migrationen aus einem Ordner: die eingebetteten in den Datenordner schreiben, je Stand ein eigener
 * Unterordner, damit eine neue Version nie mit alten Dateien migriert.
 */
export async function unpackMigrations(e: Embedded, dataDir: string): Promise<string> {
  const revision = createHash("sha256")
    .update(JSON.stringify(e.migrations))
    .digest("hex")
    .slice(0, 12);
  const folder = join(dataDir, ".migrations", revision);
  for (const [path, content] of Object.entries(e.migrations)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), content);
  }
  return folder;
}

/**
 * Entpackt playwright-core in den Datenordner (je Version ein Ordner, nur beim ersten Start) und gibt den Ordner
 * zurück. Eine Markierungsdatei zeigt, dass alles da ist; ein abgebrochenes Entpacken wird wiederholt.
 */
export async function unpackPlaywright(e: Embedded, dataDir: string): Promise<string> {
  const folder = join(dataDir, ".runtime", `playwright-core-${e.playwright.version}`);
  const marker = join(folder, ".complete");
  const complete = await access(marker).then(
    () => true,
    () => false,
  );
  if (!complete) {
    for (const [path, file] of Object.entries(e.playwright.files)) {
      await mkdir(dirname(join(folder, path)), { recursive: true });
      await Bun.write(join(folder, path), Bun.file(file));
    }
    await writeFile(marker, "");
  }
  return folder;
}
