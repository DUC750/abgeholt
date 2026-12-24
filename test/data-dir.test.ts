/**
 * Rechte des Datenordners beim Start: Die App (hier ein nachgestellter Einstieg wie .app/start.ts) legt ihn mit 700 an
 * und zieht einen zu offenen eigenen nach; einen Ordner, den die Nutzerin oder der Nutzer gewählt hat, ändert sie nicht.
 */
import { chmod, mkdir, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appDataDir, prepareDataDir } from "../src/server/paths.ts";
import { testDir } from "./helpers.ts";

const root = resolve(import.meta.dirname, "..");

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

const mode = async (path: string) => (await stat(path)).mode & 0o777;

async function sandbox() {
  const t = await testDir("datenordner");
  cleanups.push(t.cleanup);
  const home = join(t.dir, "home");
  await mkdir(home);
  const env = { HOME: home, XDG_DATA_HOME: join(home, "data-home") };
  return { dir: t.dir, env, ownDir: appDataDir(env, process.platform, home) };
}

/** Einstieg wie in der App: alles eingebettet, dann main.ts; umask 022 wie auf den meisten Rechnern */
async function writeEntry(dir: string) {
  const migrations: Record<string, string> = {};
  for (const path of await readdir(join(root, "drizzle"), { recursive: true }))
    if (path.endsWith(".sql") || path.endsWith("_journal.json"))
      migrations[path] = await readFile(join(root, "drizzle", path), "utf8");
  const embedded = {
    version: "0.0.0",
    recipes: [],
    targets: [],
    credentialSources: [],
    contract: "",
    ui: {},
    migrations,
    playwright: { version: "0.0.0", files: { "package.json": join(root, "package.json") } },
  };
  const entry = join(dir, "start.ts");
  await writeFile(
    entry,
    `process.umask(0o022);
const { setEmbedded } = await import(${JSON.stringify(join(root, "src/server/embedded.ts"))});
setEmbedded(${JSON.stringify(embedded)});
await import(${JSON.stringify(join(root, "src/server/main.ts"))});
`,
  );
  return entry;
}

/** Startet die App, bis sie läuft, beendet sie und gibt die Ausgabe zurück */
async function startApp(dir: string, env: Record<string, string>) {
  const free = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = String(free.port);
  await free.stop(true);
  const { ABGEHOLT_DATA: _, ...inherited } = process.env;
  const proc = Bun.spawn([process.execPath, await writeEntry(dir), "--background"], {
    env: { ...inherited, ABGEHOLT_PORT: port, ABGEHOLT_BROWSER: process.execPath, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  cleanups.push(() => proc.kill());
  const stderr = new Response(proc.stderr).text();
  const decoder = new TextDecoder();
  let stdout = "";
  for await (const chunk of proc.stdout) {
    stdout += decoder.decode(chunk);
    if (stdout.includes("Daten:")) break;
  }
  proc.kill();
  await proc.exited;
  const output = stdout + (await stderr);
  expect(output).toContain("Daten:");
  return output;
}

describe.skipIf(process.platform === "win32")("Rechte des Datenordners beim Start", () => {
  it("legt den Ordner der App mit 700 an", async () => {
    const s = await sandbox();
    await startApp(s.dir, s.env);
    expect(await mode(s.ownDir)).toBe(0o700);
  }, 30_000);

  it("setzt einen zu offenen Ordner der App auf 700", async () => {
    const s = await sandbox();
    await mkdir(s.ownDir, { recursive: true });
    await chmod(s.ownDir, 0o755);
    await startApp(s.dir, s.env);
    expect(await mode(s.ownDir)).toBe(0o700);
  }, 30_000);

  it("legt auch einen neuen Ordner aus ABGEHOLT_DATA mit 700 an", async () => {
    const s = await sandbox();
    const chosen = join(s.dir, "gewaehlt");
    await startApp(s.dir, { ...s.env, ABGEHOLT_DATA: chosen });
    expect(await mode(chosen)).toBe(0o700);
  }, 30_000);

  it("lässt einen vorhandenen Ordner aus ABGEHOLT_DATA, wie er ist, und sagt es", async () => {
    const s = await sandbox();
    const shared = join(s.dir, "gemeinsam");
    await mkdir(shared);
    await chmod(shared, 0o755);
    const output = await startApp(s.dir, { ...s.env, ABGEHOLT_DATA: shared });
    expect(await mode(shared)).toBe(0o755);
    expect(output).toContain(`chmod 700 "${shared}"`);
  }, 30_000);

  it("ändert nichts hinter einem Verweis an der Stelle des eigenen Ordners", async () => {
    const s = await sandbox();
    const shared = join(s.dir, "gemeinsam");
    await mkdir(shared);
    await chmod(shared, 0o755);
    await mkdir(join(s.ownDir, ".."), { recursive: true });
    await symlink(shared, s.ownDir);
    const output = await startApp(s.dir, s.env);
    expect(await mode(shared)).toBe(0o755);
    expect(output).toContain("chmod 700");
  }, 30_000);
});

describe.skipIf(process.platform === "win32")("prepareDataDir", () => {
  const denied = () => Promise.reject(new Error("EPERM"));

  it("hält den Start nicht auf, wenn chmod scheitert", async () => {
    const t = await testDir("datenordner-chmod");
    cleanups.push(t.cleanup);
    await chmod(t.dir, 0o755);
    await expect(prepareDataDir(t.dir, t.dir, "linux", denied)).resolves.toBeUndefined();
  });

  it("ändert unter Windows keine Rechte", async () => {
    const t = await testDir("datenordner-windows");
    cleanups.push(t.cleanup);
    await chmod(t.dir, 0o755);
    await prepareDataDir(t.dir, t.dir, "win32");
    expect(await mode(t.dir)).toBe(0o755);
  });
});
