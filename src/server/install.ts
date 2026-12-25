/**
 * `abgeholt install` und `abgeholt uninstall` für die App als eine Datei: kopiert sie an einen festen Ort, richtet den
 * Start beim Anmelden ein und einen Eintrag im Startmenü, der die Oberfläche öffnet. Daten bleiben beim Entfernen
 * liegen. Linux: systemd-Benutzerdienst (sonst ~/.config/autostart); Windows: Run-Schlüssel der Registry;
 * macOS: LaunchAgent.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getEmbedded } from "./embedded.ts";
import { openCommand } from "./open.ts";
import { appDataDir } from "./paths.ts";
import { windowClass } from "./window.ts";

const ADDRESS = "http://localhost:4317";

interface InstallTarget {
  file: string;
  autostart: string;
  startMenu: string | null;
}

export function installTarget(
  platform = process.platform,
  env = process.env,
  home = homedir(),
): InstallTarget {
  if (platform === "win32") {
    const programsDir = join(
      env.LOCALAPPDATA ?? join(home, "AppData", "Local"),
      "Programs",
      "Abgeholt",
    );
    return {
      file: join(programsDir, "abgeholt.exe"),
      autostart: "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
      startMenu: join(
        env.APPDATA ?? join(home, "AppData", "Roaming"),
        "Microsoft",
        "Windows",
        "Start Menu",
        "Programs",
        "Abgeholt.lnk",
      ),
    };
  }
  if (platform === "darwin") {
    return {
      file: join(home, ".local", "bin", "abgeholt"),
      autostart: join(home, "Library", "LaunchAgents", "org.speicherstadt.abgeholt.plist"),
      startMenu: null,
    };
  }
  const config = env.XDG_CONFIG_HOME || join(home, ".config");
  const dataHome = env.XDG_DATA_HOME || join(home, ".local", "share");
  return {
    file: join(home, ".local", "bin", "abgeholt"),
    autostart: join(config, "systemd", "user", "abgeholt.service"),
    startMenu: join(dataHome, "applications", "abgeholt.desktop"),
  };
}

const succeeds = (command: string, args: string[]) =>
  spawnSync(command, args, { stdio: "ignore", windowsHide: true }).status === 0;

export function systemdUnit(file: string) {
  return `[Unit]
Description=Abgeholt: Rechnungen aus Online-Portalen
After=network-online.target

[Service]
ExecStart="${file}" --background
Restart=on-failure

[Install]
WantedBy=default.target
`;
}

export function launchAgent(file: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>org.speicherstadt.abgeholt</string>
  <key>ProgramArguments</key><array><string>${file}</string><string>--background</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
`;
}

/** Startmenü unter Linux: öffnet die Oberfläche als Fenster; StartupWMClass ordnet das Fenster dem Eintrag zu */
export function desktopEntry(file: string, icon: string, wmClass = windowClass()) {
  return `[Desktop Entry]
Type=Application
Name=Abgeholt
Comment=Rechnungen aus Online-Portalen
Exec="${file}" open
Icon=${icon}
StartupWMClass=${wmClass}
Categories=Office;Finance;
`;
}

/** Derselbe Ort, auch über einen Symlink (Fedora Atomic: /home → /var/home) */
async function sameFile(a: string, b: string) {
  const realPath = (p: string) => realpath(p).catch(() => resolve(p));
  return (await realPath(a)) === (await realPath(b));
}

/**
 * Legt die App an ihren Ort, auch über eine laufende ältere Version (Update): neben das Ziel kopieren und umbenennen.
 * Linux und macOS ersetzen so auch eine Datei, die gerade läuft; copyFile darüber scheitert unter Linux mit
 * „text file busy“. Unter Windows beendet install() die laufende Version vorher. false: schon an seinem Ort.
 */
export async function replaceFile(source: string, target: string): Promise<boolean> {
  if (await sameFile(source, target)) return false;
  await mkdir(dirname(target), { recursive: true });
  const temp = `${target}.new`;
  await copyFile(source, temp);
  await chmod(temp, 0o755).catch(() => {});
  await rename(temp, target);
  return true;
}

/** taskkill für laufende Versionen unter Windows, ohne den eigenen Prozess (er heißt oft selbst abgeholt.exe) */
export const stopArgs = (pid = process.pid) => [
  "/f",
  "/im",
  "abgeholt.exe",
  "/fi",
  `PID ne ${pid}`,
];

export async function install() {
  const target = installTarget();
  // Eine laufende ältere Version unter Windows erst beenden: Dort lässt sich eine laufende .exe nicht ersetzen
  if (process.platform === "win32" && !(await sameFile(process.execPath, target.file))) {
    succeeds("taskkill", stopArgs());
    await Bun.sleep(1000);
  }
  await replaceFile(process.execPath, target.file);

  if (process.platform === "win32") {
    succeeds("reg", [
      "add",
      target.autostart,
      "/v",
      "Abgeholt",
      "/t",
      "REG_SZ",
      "/d",
      `"${target.file}" --background`,
      "/f",
    ]);
    if (target.startMenu) windowsShortcut(target.startMenu, target.file);
    succeeds("cmd", ["/c", "start", "", "/b", target.file, "--background"]);
  } else if (process.platform === "darwin") {
    await mkdir(dirname(target.autostart), { recursive: true });
    await writeFile(target.autostart, launchAgent(target.file));
    // Neu laden, damit nach einem Update die neue Version läuft
    succeeds("launchctl", ["unload", target.autostart]);
    succeeds("launchctl", ["load", "-w", target.autostart]);
  } else {
    await mkdir(dirname(target.autostart), { recursive: true });
    await writeFile(target.autostart, systemdUnit(target.file));
    if (
      !(
        succeeds("systemctl", ["--user", "daemon-reload"]) &&
        succeeds("systemctl", ["--user", "enable", "abgeholt"]) &&
        // restart statt start: Nach einem Update läuft sonst die alte Version weiter
        succeeds("systemctl", ["--user", "restart", "abgeholt"])
      )
    ) {
      // Ohne systemd: Autostart der Desktop-Umgebung
      const autostart = join(
        dirname(dirname(dirname(target.autostart))),
        "autostart",
        "abgeholt.desktop",
      );
      await mkdir(dirname(autostart), { recursive: true });
      await writeFile(
        autostart,
        `[Desktop Entry]\nType=Application\nName=Abgeholt\nExec="${target.file}" --background\n`,
      );
      spawn(target.file, ["--background"], { detached: true, stdio: "ignore" }).unref();
    }
    if (target.startMenu) {
      await mkdir(dirname(target.startMenu), { recursive: true });
      await writeFile(target.startMenu, desktopEntry(target.file, await installIcon()));
    }
  }
  console.log(`Abgeholt ist installiert (${target.file}) und startet ab jetzt beim Anmelden.`);
  console.log(
    `Oberfläche: ${ADDRESS} – als eigenes Fenster oder im Browser, einstellbar unter Einstellungen.`,
  );
  // Die Oberfläche öffnen: wartet, bis der eben gestartete Dienst antwortet, ohne selbst eine Instanz zu starten
  await openCommand(process.env.ABGEHOLT_DATA ?? appDataDir(), { startIfMissing: false });
}

export async function uninstall() {
  const target = installTarget();
  if (process.platform === "win32") {
    succeeds("reg", ["delete", target.autostart, "/v", "Abgeholt", "/f"]);
    succeeds("taskkill", stopArgs());
  } else if (process.platform === "darwin") {
    succeeds("launchctl", ["unload", "-w", target.autostart]);
  } else {
    succeeds("systemctl", ["--user", "disable", "--now", "abgeholt"]);
    const autostart = join(
      dirname(dirname(dirname(target.autostart))),
      "autostart",
      "abgeholt.desktop",
    );
    await rm(autostart, { force: true });
    await rm(iconFile(), { force: true });
  }
  // Ältere Versionen legten unter Windows eine .url statt der .lnk ab
  const legacyLink = target.startMenu?.endsWith(".lnk")
    ? target.startMenu.replace(/\.lnk$/, ".url")
    : null;
  for (const file of [target.autostart, target.startMenu, legacyLink])
    if (file && !file.startsWith("HKCU")) await rm(file, { force: true });
  if (!(await sameFile(process.execPath, target.file))) await rm(target.file, { force: true });
  console.log(
    "Abgeholt ist entfernt. Deine Daten (Rechnungen, Konten) liegen weiter im Datenordner.",
  );
}

const iconFile = () =>
  join(
    process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
    "icons",
    "hicolor",
    "512x512",
    "apps",
    "abgeholt.png",
  );

/** Symbol für Startmenü und Taskleiste unter Linux, aus der eingebetteten Oberfläche; sonst ein allgemeines */
async function installIcon(): Promise<string> {
  const icon = getEmbedded()?.ui["/icon-512.png"];
  if (!icon) return "mail-attachment";
  const target = iconFile();
  await mkdir(dirname(target), { recursive: true });
  await Bun.write(target, Bun.file(icon));
  return target;
}

/** Verknüpfung im Startmenü von Windows: startet `abgeholt open` */
function windowsShortcut(lnk: string, file: string) {
  const quoted = (t: string) => t.replaceAll("'", "''");
  succeeds("powershell", [
    "-NoProfile",
    "-Command",
    `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${quoted(lnk)}'); $s.TargetPath='${quoted(file)}'; $s.Arguments='open'; $s.IconLocation='${quoted(file)}'; $s.Description='Abgeholt'; $s.Save()`,
  ]);
}
