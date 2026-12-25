/**
 * Server zum Senden in den Einstellungen (SmtpSettings.tsx), ohne Oberfläche, damit es Tests prüfen können. Wie der
 * Server (service/smtp.ts): Nutzt das Postfach eine Anbieter-Vorlage, gilt deren SMTP-Server; sonst trägt man ihn
 * selbst ein. Abgeholt rät den Server zum Senden nie aus dem IMAP-Server.
 */
import type { MailPreset, SmtpSettings } from "./api.ts";

/**
 * Bei Microsoft sendet ein Konto von Microsoft 365 über smtp.office365.com, private Adressen (Outlook.com, Hotmail,
 * Live, MSN) über den Server der Vorlage; dieselbe Regel wie microsoftSmtpServer auf dem Server (src/server/mail.ts).
 */
const MICROSOFT_PERSONAL = /@(outlook|hotmail|live)\.[a-z.]+$|@(msn|windowslive|passport)\.com$/i;

/** Vorlage, deren IMAP-Server im Postfach steht, mit ihrem Schlüssel (wie smtpPresetFor auf dem Server) */
export function presetOf(
  presets: Record<string, MailPreset>,
  imapHost: string | undefined,
  user = "",
) {
  const host = imapHost?.trim().toLowerCase();
  const entry = Object.entries(presets).find(([, p]) => p.host === host);
  if (!entry) return undefined;
  if (entry[0] === "microsoft" && !MICROSOFT_PERSONAL.test(user.trim())) {
    return { key: entry[0], host: "smtp.office365.com", port: 587 };
  }
  return { key: entry[0], ...entry[1].smtp };
}

/**
 * Startwerte der Felder „SMTP-Server“ und „Port“. Beim eigenen Zugang der gespeicherte eigene Server, sonst Port 465.
 * Beim Postfach ohne Vorlage nur ein dafür gespeicherter Server, sonst leer: nichts vom eigenen Zugang oder einer
 * Vorlage übernehmen.
 */
export function serverStart(
  mode: SmtpSettings["source"],
  saved: SmtpSettings | null,
): { host: string; port: string } {
  if (mode === "own") {
    // Der Server eines Microsoft-Kontos folgt seiner Adresse und gehört nicht in die Felder für ein Passwort-Konto
    const own = saved?.source === "own" && !saved.microsoft ? saved : null;
    return { host: own?.host ?? "", port: String(own?.port || 465) };
  }
  const box = saved?.source === "mailbox" && !saved.serverFromMailbox ? saved : null;
  return { host: box?.host ?? "", port: box?.port ? String(box.port) : "" };
}

/** Beim Postfach ohne Vorlage ein anderer als der gespeicherte Server? Dann verlangt der Server das Passwort neu */
export const isNewServer = (host: string, saved: SmtpSettings | null) =>
  host.trim().toLowerCase() !== serverStart("mailbox", saved).host.toLowerCase();
