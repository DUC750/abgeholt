/**
 * Baut Abgeholt als eine Datei (`bun run app`): erst die Oberfläche (vite build), dann ein erzeugter Einstieg
 * (.app/start.ts), der Rezepte mit README (aus recipes/<land>/<name>/ und recipes/global/<name>/), die Ziel-Vorlagen
 * (targets/<name>/), die Zugangsdaten-Vorlagen (credential-sources/<name>/), die gebaute Oberfläche und die Migrationen einbettet, daraus `bun build --compile`. Ohne Argument für dieses System, sonst je Ziel, etwa:
 *
 *   bun scripts/app.ts linux-x64 linux-arm64 windows-x64 darwin-arm64 darwin-x64
 *
 * Ergebnis in out/: abgeholt-<target>[.exe].
 */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { recipeIdFromPath } from "../src/recipe/recipe-path.ts";

const root = join(import.meta.dirname, "..");
const app = join(root, ".app");
const TARGETS = ["linux-x64", "linux-arm64", "windows-x64", "darwin-arm64", "darwin-x64"] as const;

async function listFiles(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const all = await Promise.all(
    entries.map((e) =>
      e.isDirectory() ? listFiles(join(folder, e.name)) : [join(folder, e.name)],
    ),
  );
  return all.flat().sort();
}

/** Rezeptordner auf zwei Ebenen, recipes/<land>/<name>/ und recipes/global/<name>/, die ein recipe.ts haben */
async function recipeFolders(): Promise<string[]> {
  const visible = async (folder: string) =>
    (await readdir(folder, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("_"))
      .map((e) => join(folder, e.name))
      .sort();
  const folders: string[] = [];
  for (const group of await visible(join(root, "recipes")))
    for (const folder of await visible(group))
      if (await Bun.file(join(folder, "recipe.ts")).exists()) folders.push(folder);
  return folders;
}

/** Ziel-Vorlagen als Text: targets/<name>/target.json und README.md; geprüft wird erst beim Start */
async function targetFiles(): Promise<string[]> {
  const folders = (await readdir(join(root, "targets"), { withFileTypes: true }))
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("_"))
    .map((e) => e.name)
    .sort();
  const read = (path: string) => readFile(path, "utf8").catch(() => null);
  return Promise.all(
    folders.map(async (id) => {
      const json = await read(join(root, "targets", id, "target.json"));
      const readme = await read(join(root, "targets", id, "README.md"));
      return `{ id: ${JSON.stringify(id)}, json: ${JSON.stringify(json ?? "")}, readme: ${JSON.stringify(readme)} }`;
    }),
  );
}

/** Zugangsdaten-Vorlagen als Text: credential-sources/<name>/source.json und README.md; geprüft erst beim Start */
async function credentialSourceFiles(): Promise<string[]> {
  const folders = (await readdir(join(root, "credential-sources"), { withFileTypes: true }))
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("_"))
    .map((e) => e.name)
    .sort();
  const read = (path: string) => readFile(path, "utf8").catch(() => null);
  return Promise.all(
    folders.map(async (id) => {
      const json = await read(join(root, "credential-sources", id, "source.json"));
      const readme = await read(join(root, "credential-sources", id, "README.md"));
      return `{ id: ${JSON.stringify(id)}, json: ${JSON.stringify(json ?? "")}, readme: ${JSON.stringify(readme)} }`;
    }),
  );
}

/** Import-Pfad aus .app/ heraus, immer mit / */
const importPath = (file: string) => relative(app, file).split("\\").join("/");

async function writeEntry(version: string) {
  const lines = ['import { setEmbedded } from "../src/server/embedded.ts";'];
  const recipes: string[] = [];
  for (const folder of await recipeFolders()) {
    // Kennung aus dem Ordner wie beim Laden aus dem Repo; ein ungültiger Ordner bricht den Bau ab
    const id = recipeIdFromPath(relative(join(root, "recipes"), folder).split("\\").join("/"));
    const n = recipes.length;
    lines.push(`import r${n} from "${importPath(join(folder, "recipe.ts"))}";`);
    const readme = await Bun.file(join(folder, "README.md")).exists();
    if (readme)
      lines.push(
        `import t${n} from "${importPath(join(folder, "README.md"))}" with { type: "text" };`,
      );
    recipes.push(
      `{ id: ${JSON.stringify(id)}, mod: { default: r${n} }, readme: ${readme ? `t${n}` : "null"}, source: ${JSON.stringify(await readFile(join(folder, "recipe.ts"), "utf8"))} }`,
    );
  }
  const ui: string[] = [];
  for (const [n, file] of (await listFiles(join(root, "dist"))).entries()) {
    lines.push(`import u${n} from "${importPath(file)}" with { type: "file" };`);
    ui.push(
      `${JSON.stringify(`/${relative(join(root, "dist"), file).split("\\").join("/")}`)}: u${n}`,
    );
  }
  const migrations: string[] = [];
  for (const [n, file] of (await listFiles(join(root, "drizzle"))).entries()) {
    if (!/\.(sql|json)$/.test(file) || file.endsWith("_snapshot.json")) continue;
    lines.push(`import m${n} from "${importPath(file)}" with { type: "text" };`);
    migrations.push(
      `${JSON.stringify(relative(join(root, "drizzle"), file).split("\\").join("/"))}: m${n}`,
    );
  }
  // playwright-core als Dateien, nicht als Code: Es liest zur Laufzeit Dateien relativ zu seinem Ordner
  const pwFolder = join(root, "node_modules", "playwright-core");
  const pwVersion = (
    JSON.parse(await readFile(join(pwFolder, "package.json"), "utf8")) as { version: string }
  ).version;
  const pw: string[] = [];
  for (const [n, file] of (await listFiles(pwFolder)).entries()) {
    const rel = relative(pwFolder, file).split("\\").join("/");
    if (rel.startsWith("types/") || rel.endsWith(".d.ts")) continue;
    lines.push(`import p${n} from "${importPath(file)}" with { type: "file" };`);
    pw.push(`${JSON.stringify(rel)}: p${n}`);
  }
  lines.push(
    "",
    "setEmbedded({",
    `  version: ${JSON.stringify(version)},`,
    // Als Text eingesetzt, nicht importiert: Bun bündelt sonst denselben Pfad als Code und als Text
    `  contract: ${JSON.stringify(await readFile(join(root, "src", "recipe", "contract.ts"), "utf8"))},`,
    `  recipes: [${recipes.join(", ")}],`,
    `  targets: [${(await targetFiles()).join(", ")}],`,
    `  credentialSources: [${(await credentialSourceFiles()).join(", ")}],`,
    `  ui: { ${ui.join(", ")} },`,
    `  migrations: { ${migrations.join(", ")} },`,
    `  playwright: { version: ${JSON.stringify(pwVersion)}, files: { ${pw.join(", ")} } },`,
    "});",
    'await import("../src/server/main.ts");',
    "",
  );
  await rm(app, { recursive: true, force: true });
  await mkdir(app, { recursive: true });
  await writeFile(join(app, "start.ts"), lines.join("\n"));
}

async function build(target: string | null) {
  const exe =
    target?.startsWith("windows") || (!target && process.platform === "win32") ? ".exe" : "";
  const outfile = join(root, "out", `abgeholt${target ? `-${target}` : ""}${exe}`);
  // Playwright nicht mitbündeln: die App lädt es aus den eingebetteten Dateien (src/recipe/playwright.ts)
  const args = [
    "build",
    "--compile",
    "--minify",
    "--external",
    "playwright",
    "--external",
    "playwright-core",
    join(app, "start.ts"),
    "--outfile",
    outfile,
  ];
  if (target) args.push(`--target=bun-${target}`);
  // Unter Windows kein Konsolenfenster: Abgeholt läuft im Hintergrund, die Oberfläche im Browser
  if (exe) args.push("--windows-hide-console");
  const proc = Bun.spawn(["bun", ...args], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await proc.exited) !== 0)
    throw new Error(`Bauen für ${target ?? "dieses System"} gescheitert`);
  console.log(
    `${relative(root, outfile)}: ${((await Bun.file(outfile).size) / 1e6).toFixed(0)} MB`,
  );
}

const targets = process.argv.slice(2);
for (const t of targets) {
  if (!(TARGETS as readonly string[]).includes(t))
    throw new Error(`Unbekanntes Ziel ${t}; möglich: ${TARGETS.join(", ")}`);
}
if (!(await Bun.file(join(root, "dist", "index.html")).exists())) {
  throw new Error("Erst die Oberfläche bauen: bun run build");
}
const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
  version: string;
};
await writeEntry(version);
for (const target of targets.length ? targets : [null]) await build(target);
