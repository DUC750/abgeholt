/**
 * Gespeichertes Postfach für Einmalcodes, ein verschlüsselter Eintrag in den Einstellungen (cipher). Bei einem mit
 * Microsoft verbundenen Konto stehen Refresh-Token und Access-Token darin statt eines Passworts (#85). Lesen und
 * Schreiben für service/mail.ts, service/microsoft.ts und service/smtp.ts; nichts davon geht unverändert nach außen.
 */
import { eq } from "drizzle-orm";
import { settings } from "../db/schema.ts";
import { unreadableAsNull } from "../secrets.ts";
import type { Ctx } from "./context.ts";
import { type MicrosoftLogin, microsoftRecord, readMicrosoftLogin } from "./microsoft-login.ts";
import { deleteSetting, updateSetting } from "./settings-store.ts";

const KEY = "mail";

export interface StoredMail {
  host: string;
  port: number;
  user: string;
  /** Leer bei einem Microsoft-Konto */
  password: string;
  folder: string;
  microsoft?: MicrosoftLogin;
}

export async function loadMailSettings(c: Ctx): Promise<StoredMail | null> {
  const row = c.db.select().from(settings).where(eq(settings.key, KEY)).get();
  if (!row) return null;
  const v = await c.cipher.decrypt(row.valueCiphertext);
  const mail: StoredMail = {
    host: v.host ?? "",
    port: Number(v.port),
    user: v.user ?? "",
    password: v.password ?? "",
    folder: v.folder || "INBOX",
  };
  const microsoft = readMicrosoftLogin(v);
  return microsoft ? { ...mail, microsoft } : mail;
}

/** Der Eintrag zum Verschlüsseln; ohne `microsoft` nur Server, Benutzer, Passwort und Ordner (alte Tokens fallen weg) */
function toRecord(mail: StoredMail): Record<string, string> {
  const base = {
    host: mail.host.trim(),
    port: String(mail.port),
    user: mail.user.trim(),
    folder: mail.folder.trim() || "INBOX",
  };
  return mail.microsoft
    ? { ...base, ...microsoftRecord(mail.microsoft) }
    : { ...base, password: mail.password };
}

/**
 * Ändert das Postfach: `change` bekommt den gerade gespeicherten Stand (frisch gelesen) und gibt den neuen zurück,
 * oder null für „nichts schreiben“ (Reihenfolge und Entfernen: settings-store.ts).
 */
export function updateMailSettings(
  c: Ctx,
  change: (latest: StoredMail | null) => StoredMail | null,
): Promise<void> {
  return updateSetting(c, KEY, async () => {
    const next = change(await unreadableAsNull(loadMailSettings(c)));
    return next ? toRecord(next) : null;
  });
}

/** Entfernt das Postfach sofort; eine laufende Änderung schreibt danach nichts mehr */
export function deleteStoredMail(c: Ctx) {
  deleteSetting(c, KEY);
}
