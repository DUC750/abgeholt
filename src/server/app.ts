/** Baut die App zusammen: Datenbank, Rezepte, Dienst, REST und – falls gebaut – die UI. */
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Hono, type MiddlewareHandler } from "hono";
import { serveStatic } from "hono/bun";
import type { BrowserSettings } from "../recipe/browser.ts";
import { type LoadedRecipe, loadRecipes, type RecipeLoadError } from "../recipe/loader.ts";
import { accessGuard } from "./access-guard.ts";
import { createApi, localGuard } from "./api.ts";
import {
  type CredentialSourceError,
  type CredentialSourceTemplate,
  loadCredentialSources,
} from "./credential-sources.ts";
import { openDb } from "./db/index.ts";
import { getEmbedded } from "./embedded.ts";
import { loadCipher } from "./secrets.ts";
import { createService } from "./service.ts";
import { loadTargetTemplates, type TargetTemplate, type TargetTemplateError } from "./targets.ts";
import { upgradeSettings } from "./upgrade.ts";

export interface AppConfig {
  dataDir: string;
  recipesDir: string;
  /** Gebaute UI (vite build); fehlt sie, gibt es nur die API. */
  uiDir?: string;
  /** Statt uiDir: Dateien der UI nach Pfad (/index.html → Datei), in der App als eine Datei eingebettet */
  uiFiles?: Map<string, string>;
  /** Ordner der Ziel-Vorlagen (targets/ im Repo); fehlt er, gibt es keine */
  targetsDir?: string;
  /** Statt targetsDir: schon geprüfte Ziel-Vorlagen (in der App eingebettet) */
  targets?: { templates: TargetTemplate[]; errors: TargetTemplateError[] };
  /** Ordner der Zugangsdaten-Vorlagen (credential-sources/ im Repo); fehlt er, gibt es keine */
  credentialSourcesDir?: string;
  /** Statt credentialSourcesDir: schon geprüfte Zugangsdaten-Vorlagen (in der App eingebettet) */
  credentialSources?: {
    templates: CredentialSourceTemplate[];
    errors: CredentialSourceError[];
  };
  /** Statt recipesDir: schon geladene Rezepte (eingebaut) */
  recipes?: { recipes: Map<string, LoadedRecipe>; errors: RecipeLoadError[] };
  /** Ordner der Migrationen, falls nicht drizzle/ im Repo */
  migrationsFolder?: string;
  /** Desktop-Meldung, wenn ein Konto dich braucht */
  notify?: (title: string, text: string) => void;
  allowedHosts?: string[];
  browser?: BrowserSettings;
  fetch?: typeof fetch;
  /** Vorgabe: die Version der App als eine Datei; aus dem Repo keine, dann gibt es keinen Hinweis auf neue */
  version?: string;
  /** Uhr, in Tests ersetzbar */
  now?: () => Date;
  /** Takt, in dem fällige Zustellungen abgearbeitet werden; 0 schaltet ihn aus (Tests). */
  deliveryIntervalMs?: number;
}

export async function createApp(config: AppConfig) {
  const dataDir = resolve(config.dataDir);
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const db = openDb(join(dataDir, "abgeholt.db"), config.migrationsFolder);
  const cipher = await loadCipher(dataDir);
  // Gespeichertes älterer Versionen (deutsche Schlüssel und Felder) auf den heutigen Stand bringen
  await upgradeSettings(db, cipher);
  const { recipes, errors } = config.recipes ?? (await loadRecipes(resolve(config.recipesDir)));
  for (const e of errors) console.warn(`Rezept ${e.id} nicht geladen: ${e.message}`);
  const targets =
    config.targets ??
    (config.targetsDir
      ? await loadTargetTemplates(resolve(config.targetsDir))
      : { templates: [], errors: [] });
  for (const e of targets.errors) console.warn(`Ziel-Vorlage ${e.id} nicht geladen: ${e.message}`);
  const credentialSources =
    config.credentialSources ??
    (config.credentialSourcesDir
      ? await loadCredentialSources(resolve(config.credentialSourcesDir))
      : { templates: [], errors: [] });
  for (const e of credentialSources.errors)
    console.warn(`Zugangsdaten-Vorlage ${e.id} nicht geladen: ${e.message}`);
  const service = createService({
    db,
    dataDir,
    recipes,
    recipeErrors: errors,
    recipesDir: config.recipesDir ? resolve(config.recipesDir) : undefined,
    targetTemplates: targets.templates,
    credentialSources: credentialSources.templates,
    cipher,
    browser: config.browser,
    fetch: config.fetch,
    notify: config.notify,
    version: config.version ?? getEmbedded()?.version,
    now: config.now,
  });

  // Eigene Rezepte aus dem Datenordner (von dir oder deinem Agenten), über den eingebauten
  const own = await service.loadOwnRecipes();
  for (const e of own.errors) console.warn(`Eigenes Rezept ${e.id} nicht geladen: ${e.message}`);

  // Was ein Absturz oder Neustart mitten im Abruf offen ließ, ist gescheitert
  service.failInterruptedRuns();

  const app = new Hono();
  app.use("*", forbidForeignFrames);
  // Mit Token (MCP unter /api/mcp, REST mit Bearer) prüft accessGuard, sonst Host und Origin (localGuard)
  app.use(
    "*",
    accessGuard(service, localGuard(config.allowedHosts ?? ["localhost", "127.0.0.1", "::1"])),
  );
  app.route("/api/v1", createApi(service));
  app.all("/api/*", (c) =>
    c.json({ error: { code: "not_found", message: "Unbekannter Pfad" } }, 404),
  );
  if (config.uiFiles) serveEmbedded(app, config.uiFiles);
  else if (config.uiDir) {
    const root = config.uiDir;
    app.use("/*", serveStatic({ root }));
    app.get("/assets/*", (c) => c.notFound());
    app.get("*", serveStatic({ root, path: "index.html" }));
  }

  const interval = config.deliveryIntervalMs ?? 15_000;
  const timer =
    interval > 0
      ? setInterval(() => void service.processDueDeliveries().catch(console.error), interval)
      : null;
  // Was vor einem Neustart noch fällig war, gleich nachholen
  if (timer) void service.processDueDeliveries().catch(console.error);

  // Zeitplan „Automatisch abrufen“: jede Minute schauen, ob er fällig ist (auch gleich nach dem Start)
  const scheduleTimer =
    interval > 0
      ? setInterval(() => void service.runScheduleIfDue().catch(console.error), 60_000)
      : null;
  if (scheduleTimer) void service.runScheduleIfDue().catch(console.error);

  // Hinweis auf eine neue Version: gefragt wird höchstens einmal am Tag (update.ts)
  const checkForUpdate = () => void service.checkForUpdateIfDue().catch(console.error);
  const updateTimer = interval > 0 ? setInterval(checkForUpdate, 3600_000) : null;
  if (updateTimer) checkForUpdate();

  return {
    app,
    service,
    async close() {
      if (timer) clearInterval(timer);
      if (scheduleTimer) clearInterval(scheduleTimer);
      if (updateTimer) clearInterval(updateTimer);
      // Laufende Abrufe abbrechen statt etwa auf eine Code-Frage zu warten
      await service.shutdownRuns();
      await service.idle();
      await service.closeAllPortals();
      db.$client.close();
    },
  };
}

/**
 * Keine fremde Seite darf Antworten einbetten und Klicks darauf lenken (Clickjacking). „self“ statt „none“, weil die
 * Oberfläche Belege in einem iframe zeigt. Angehängt, damit die eigene Richtlinie der XML-Belege bleibt.
 */
const forbidForeignFrames: MiddlewareHandler = async (c, next) => {
  await next();
  c.res.headers.append("Content-Security-Policy", "frame-ancestors 'self'");
  c.res.headers.set("X-Frame-Options", "SAMEORIGIN");
};

/**
 * Die eingebettete UI: bekannte Pfade als Datei, alles andere (Anker-Navigation) bekommt index.html. Außer unter
 * /assets/: Eine fehlende Datei dort käme sonst als index.html mit immutable in den Cache.
 */
function serveEmbedded(app: Hono, files: Map<string, string>) {
  app.get("*", (c) => {
    const path = new URL(c.req.url).pathname;
    const fallback = path.startsWith("/assets/") ? undefined : files.get("/index.html");
    const filePath = files.get(path === "/" ? "/index.html" : path) ?? fallback;
    if (!filePath) return c.notFound();
    const file = Bun.file(filePath);
    // Dateien mit Hash im Namen ändern sich nie; index.html immer frisch
    const cache = path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
    return new Response(file, { headers: { "Content-Type": file.type, "Cache-Control": cache } });
  });
}
