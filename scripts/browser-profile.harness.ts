// Gemeinsames Gerüst der Tests zu browser-profile.sh: nur Ersatzprogramme, nie ein echter Browser
import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(import.meta.dirname, "browser-profile.sh");

// Vivaldi, weil es auf Entwicklerrechnern selten ist: eine echte App unter /Applications ginge dem
// Ersatz im PATH vor und würde gestartet
export const realVivaldi = existsSync("/Applications/Vivaldi.app");

export const which = (tool: string) =>
  execFileSync("/bin/sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim();
export const realSleep = which("sleep");
export const realMktemp = which("mktemp");

export let root: string;
export let bin: string;

/** Legt ein Ersatzprogramm in den PATH des Skripts. */
export function fake(name: string, body: string) {
  rmSync(join(bin, name), { force: true });
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
}

/** Startet das Skript in eigener Prozessgruppe, wie ein Terminal einen Befehl. */
export function start({ command = "start", shell = "/bin/sh", port = "9231", env = {} } = {}) {
  const child = spawn(
    shell,
    [script, command, "--browser", "vivaldi", "--port", port, "--name", "test"],
    {
      env: {
        PATH: bin,
        HOME: join(root, "home"),
        // Steht für /tmp: dorthin darf etwa der Flatpak-Brave schreiben
        TMPDIR: join(root, "tmp"),
        ROOT: root,
        ...env,
      },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  return new Promise<{ code: number | null; output: string; group: number }>((resolve) =>
    child.on("exit", (code) =>
      setTimeout(() => resolve({ code, output, group: child.pid as number }), 100),
    ),
  );
}

export const read = (file: string) => readFileSync(join(root, file), "utf8").trim();
export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function running(pid: number) {
  // Aus einer leeren pid-Datei wird 0, und das träfe die eigene Prozessgruppe
  if (!(pid > 0)) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // Ein beendeter Browser bleibt als Zombie sichtbar, wenn niemand ihn abholt (etwa ein Container,
  // dessen PID 1 keine Kinder abholt); er läuft dann nicht mehr
  try {
    const state = execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" });
    return !state.trim().startsWith("Z");
  } catch {
    return false;
  }
}

/**
 * Statt 20 s nur rund 4 s auf einen Port warten, der zu bleibt. Nicht gar nicht: sonst endet das
 * Warten, bevor der Ersatzbrowser unter Last überhaupt geschrieben hat.
 */
export const skipWaiting = () => fake("sleep", `exec ${realSleep} 0.1`);

// Ein Browser, der seinen Port „öffnet“ (Marke für das Ersatz-curl) und weiterläuft
export const workingBrowser = `echo $$ >"$ROOT/pid"; echo "$*" >"$ROOT/args"; : >"$ROOT/open"; exec ${realSleep} 30`;
export const flatpak = (body: string) => fake("flatpak", `[ "$1" = info ] && exit 0\n${body}`);

export function setUp() {
  root = mkdtempSync(join(tmpdir(), "browser-profile-"));
  bin = join(root, "bin");
  mkdirSync(bin);
  mkdirSync(join(root, "tmp"));
  // Nur diese Werkzeuge, damit setsid je Test da ist oder fehlt wie auf macOS
  for (const tool of [
    "chmod",
    "cut",
    "grep",
    "mkdir",
    "mktemp",
    "perl",
    "rm",
    "sed",
    "sleep",
    "tail",
    "tr",
  ]) {
    symlinkSync(which(tool), join(bin, tool));
  }
  fake("curl", '[ -e "$ROOT/open" ]');
}

export function tearDown() {
  if (existsSync(join(root, "pid")) && running(Number(read("pid"))))
    process.kill(Number(read("pid")), "SIGKILL");
  rmSync(root, { recursive: true, force: true });
}
