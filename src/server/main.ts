/**
 * Start: bun src/server/main.ts (aus dem Repo) oder die App als eine Datei (scripts/app.ts): `abgeholt`,
 * `abgeholt open` (Oberfläche als Fenster oder Tab, startet bei Bedarf den Dienst), `abgeholt install`,
 * `abgeholt uninstall`, `abgeholt --version`.
 *
 * ABGEHOLT_DATA (Vorgabe: ./data im Repo, in der App der Datenordner des Systems), ABGEHOLT_RECIPES (./recipes),
 * ABGEHOLT_TARGETS (./targets, Ziel-Vorlagen), ABGEHOLT_CREDENTIAL_SOURCES (./credential-sources,
 * Zugangsdaten-Vorlagen),
 * ABGEHOLT_PORT (4317), ABGEHOLT_HOST (127.0.0.1 – nur lokal),
 * ABGEHOLT_BROWSER (Pfad zu Chrome, Edge, Brave; Vorgabe: ein installierter, sonst Chromium von Playwright),
 * ABGEHOLT_HEADFUL=1 (Abrufe mit Fenster, zur Fehlersuche),
 * ABGEHOLT_CDP (nur zum Entwickeln: laufender Browser mit Remote-Debugging, z. B. http://127.0.0.1:9223).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findBrowser } from "../recipe/find-browser.ts";
import { recipesFromModules } from "../recipe/loader.ts";
import { setPlaywrightFolder } from "../recipe/playwright.ts";
import { type AppConfig, createApp } from "./app.ts";
import { credentialSourcesFrom } from "./credential-sources.ts";
import { getEmbedded, unpackMigrations, unpackPlaywright } from "./embedded.ts";
import { install, uninstall } from "./install.ts";
import { showNotification } from "./notify.ts";
import { isServiceRunning, openCommand } from "./open.ts";
import { appDataDir, prepareDataDir } from "./paths.ts";
import { targetTemplatesFrom } from "./targets.ts";
import { moveLegacyFolders } from "./upgrade.ts";
import { openAs } from "./window.ts";

const embedded = getEmbedded();
const command = process.argv[2];

if (command === "--version") {
  console.log(embedded?.version ?? "aus dem Repo");
  process.exit(0);
}
if (command === "open") {
  await openCommand(process.env.ABGEHOLT_DATA ?? appDataDir());
  process.exit(0);
}
if (command === "install" || command === "uninstall") {
  if (!embedded) {
    console.error("install und uninstall gibt es nur in der App als eine Datei (bun run app).");
    process.exit(2);
  }
  await (command === "install" ? install() : uninstall());
  process.exit(0);
}

// Ohne Befehl gestartet, während schon ein Dienst läuft (zweiter Klick auf den Startmenü-Eintrag des AppImages, nach
// install der Autostart): dessen Oberfläche öffnen, statt am belegten Port abzubrechen
const port = process.env.ABGEHOLT_PORT ?? "4317";
if (command === undefined && (await isServiceRunning(port))) {
  console.log(`Abgeholt läuft schon auf http://localhost:${port}`);
  if (embedded)
    await openCommand(process.env.ABGEHOLT_DATA ?? appDataDir(), { startIfMissing: false });
  process.exit(0);
}

/** Aus dem Repo: Ordner neben dem Code; in der App: alles eingebettet, Daten im Ordner des Systems */
async function loadConfig(): Promise<AppConfig> {
  const root = join(import.meta.dirname, "../..");
  const ownDir = embedded ? appDataDir() : join(root, "data");
  const dataDir = process.env.ABGEHOLT_DATA ?? ownDir;
  // Vor allem, was darin anlegt: sonst entsteht der Ordner nebenbei mit den Rechten der umask
  await prepareDataDir(dataDir, ownDir);
  // Ordner älterer Versionen umbenennen, bevor etwas darin entpackt wird
  await moveLegacyFolders(dataDir);
  // In der App zuerst Playwright entpacken: findBrowser braucht es schon
  if (embedded) setPlaywrightFolder(await unpackPlaywright(embedded, dataDir));
  const browser = {
    executablePath: findBrowser(process.env.ABGEHOLT_BROWSER || undefined) ?? undefined,
    cdpEndpoint: process.env.ABGEHOLT_CDP || undefined,
    headful: process.env.ABGEHOLT_HEADFUL === "1",
  };
  if (embedded) {
    return {
      dataDir,
      recipesDir: "",
      recipes: recipesFromModules(embedded.recipes),
      targets: targetTemplatesFrom(embedded.targets),
      credentialSources: credentialSourcesFrom(embedded.credentialSources),
      uiFiles: new Map(Object.entries(embedded.ui)),
      migrationsFolder: await unpackMigrations(embedded, dataDir),
      browser,
      notify: showNotification,
    };
  }
  const uiDir = join(root, "dist");
  return {
    dataDir,
    recipesDir: process.env.ABGEHOLT_RECIPES ?? join(root, "recipes"),
    targetsDir: process.env.ABGEHOLT_TARGETS ?? join(root, "targets"),
    credentialSourcesDir:
      process.env.ABGEHOLT_CREDENTIAL_SOURCES ?? join(root, "credential-sources"),
    uiDir: existsSync(join(uiDir, "index.html")) ? uiDir : undefined,
    browser,
  };
}

/**
 * Zuerst der Port, dann der Datenordner: Ein zweiter Start neben dem laufenden Dienst (--background aus Autostart oder
 * `open`) scheitert hier, bevor er dessen Abrufe als abgebrochen beendet oder selbst abholt und zustellt. Anfragen,
 * die schon jetzt kommen, warten auf die App.
 */
const ready = Promise.withResolvers<Awaited<ReturnType<typeof createApp>>["app"]>();
const hostname = process.env.ABGEHOLT_HOST ?? "127.0.0.1";
const server = Bun.serve({
  hostname,
  port: Number(port),
  fetch: async (request, bun) => (await ready.promise).fetch(request, bun),
  // Ein Abruf über den Browser kann dauern; die UI fragt den Stand ohnehin nach
  idleTimeout: 60,
});

const config = await loadConfig();
const { app, service, close } = await createApp(config);
ready.resolve(app);

console.log(
  `Abgeholt läuft auf http://${hostname === "127.0.0.1" ? "localhost" : hostname}:${server.port}`,
);
console.log(
  `Daten: ${config.dataDir}; Browser: ${config.browser?.executablePath ?? "keiner gefunden"}`,
);
// Von Hand gestartet (nicht vom Autostart): gleich die Oberfläche öffnen, als Fenster oder Tab wie eingestellt
if (embedded && command !== "--background") {
  const { open } = await service.getWindowSettings();
  openAs(open, `http://localhost:${server.port}`, config.dataDir, config.browser?.executablePath);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await server.stop();
    await close();
    process.exit(0);
  });
}
