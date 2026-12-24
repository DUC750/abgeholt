/** Wo Abgeholt seine Daten ablegt (die App im üblichen Ordner des Betriebssystems, nicht neben der Datei) und wer
 * sie lesen darf. */
import { chmod, lstat, mkdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function appDataDir(env = process.env, platform = process.platform, home = homedir()) {
  if (platform === "win32")
    return join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Abgeholt");
  if (platform === "darwin") return join(home, "Library", "Application Support", "Abgeholt");
  return join(env.XDG_DATA_HOME || join(home, ".local", "share"), "abgeholt");
}

/**
 * Legt den Datenordner nur für das eigene Konto an (700), bevor etwas anderes beim Start darin entsteht. Ein schon
 * offenerer wird nur nachgezogen, wenn er der eigene der App ist (`ownDir`): Ein Ordner aus ABGEHOLT_DATA oder das Ziel
 * eines Verweises kann gemeinsam genutzt sein (Gruppe, Freigabe, gar das Home-Verzeichnis), und 700 sperrte dort andere
 * aus; dann nur ein Hinweis. Windows kennt diese Rechte nicht. Scheitert chmod, geht der Start weiter.
 */
export async function prepareDataDir(
  dataDir: string,
  ownDir: string,
  platform = process.platform,
  setMode: typeof chmod = chmod,
) {
  const path = resolve(dataDir);
  await mkdir(path, { recursive: true, mode: 0o700 });
  if (platform === "win32") return;
  try {
    if (((await stat(path)).mode & 0o077) === 0) return;
    if (path === resolve(ownDir) && !(await lstat(path)).isSymbolicLink()) {
      await setMode(path, 0o700);
    } else {
      console.warn(
        `Andere Konten auf diesem Rechner haben Zugriff auf den Datenordner; einen selbst gewählten ändert Abgeholt nicht. Nur für dich: chmod 700 "${path}"`,
      );
    }
  } catch (error) {
    console.warn(`Rechte von ${path} nicht geändert: ${error}`);
  }
}
