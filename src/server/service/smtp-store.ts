/**
 * Gespeicherter Zugang zum Senden, ein verschlüsselter Eintrag in den Einstellungen (cipher). Bei einem eigenen, mit
 * Microsoft verbundenen Konto stehen Refresh-Token und Access-Token darin statt eines Passworts (#170). Nichts davon
 * geht unverändert nach außen.
 */
import { eq } from "drizzle-orm";
import { settings } from "../db/schema.ts";
import { unreadableAsNull } from "../secrets.ts";
import { isAddress } from "../smtp.ts";
import { type Ctx, ServiceError } from "./context.ts";
import { type MicrosoftLogin, microsoftRecord, readMicrosoftLogin } from "./microsoft-login.ts";
import { deleteSetting, updateSetting } from "./settings-store.ts";

const KEY = "smtp";

export interface StoredSmtp {
  source: "mailbox" | "own";
  host: string;
  port: number;
  user: string;
  /** Leer beim Zugang des Postfachs und bei einem Microsoft-Konto */
  password: string;
  /** Standard-Absender aller E-Mail-Ziele; leer heißt die Adresse des Zugangs */
  from: string;
  /** IMAP-Server des Postfachs beim Speichern; fehlt bei Zugängen aus der Zeit vor #93 und zählt dann wie ein Umzug */
  mailboxHost: string;
  /** Nur beim eigenen Konto; Server und Port folgen dann der Adresse (microsoftSmtpServer) */
  microsoft?: MicrosoftLogin;
}

/** Der eingegebene Standard-Absender, getrimmt; wirft, wenn er weder leer noch eine Adresse ist */
export function checkedSender(input: string): string {
  const from = input.trim();
  if (from && !isAddress(from)) {
    throw new ServiceError(400, "email_from_invalid", "Absender ist keine E-Mail-Adresse");
  }
  return from;
}

export async function loadSmtpSettings(c: Ctx): Promise<StoredSmtp | null> {
  const row = c.db.select().from(settings).where(eq(settings.key, KEY)).get();
  if (!row) return null;
  const v = await c.cipher.decrypt(row.valueCiphertext);
  const microsoft = readMicrosoftLogin(v);
  return {
    source: v.source === "mailbox" ? "mailbox" : "own",
    host: v.host ?? "",
    port: Number(v.port),
    user: v.user ?? "",
    password: v.password ?? "",
    from: v.from ?? "",
    mailboxHost: v.mailboxHost ?? "",
    ...(microsoft ? { microsoft } : {}),
  };
}

function toRecord(smtp: StoredSmtp): Record<string, string> {
  const { source, host, port, user, password, from, mailboxHost, microsoft } = smtp;
  const base = { source, host, port: port ? String(port) : "", from };
  if (source === "mailbox") return { ...base, mailboxHost };
  return microsoft ? { ...base, user, ...microsoftRecord(microsoft) } : { ...base, user, password };
}

/** `change` bekommt den gerade gespeicherten Stand und gibt den neuen zurück, oder null für „nichts schreiben“ */
export function updateSmtpSettings(
  c: Ctx,
  change: (latest: StoredSmtp | null) => StoredSmtp | null,
): Promise<void> {
  return updateSetting(c, KEY, async () => {
    const next = change(await unreadableAsNull(loadSmtpSettings(c)));
    return next ? toRecord(next) : null;
  });
}

export function deleteStoredSmtp(c: Ctx) {
  deleteSetting(c, KEY);
}
