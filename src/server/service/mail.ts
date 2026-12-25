/**
 * Postfach für Einmalcodes (verschlüsselt, mail-store.ts): mit Benutzer und Passwort oder mit Microsoft verbunden
 * (#85, microsoft.ts). Teil von createService (../service.ts).
 */
import {
  isMailboxAuthRefused,
  isMicrosoftHost,
  type MailSettings,
  MICROSOFT_MAILBOX_REFUSED,
  testMailbox,
} from "../mail.ts";
import { MICROSOFT_CLIENT_ID } from "../microsoft.ts";
import { unreadableAsNull } from "../secrets.ts";
import { type Ctx, ServiceError, sameHost } from "./context.ts";
import { deleteStoredMail, loadMailSettings, updateMailSettings } from "./mail-store.ts";
import { cancelMicrosoft, microsoftAccessToken } from "./microsoft.ts";

/**
 * Das Postfach zum Anmelden: bei Microsoft mit gültigem Access-Token (bei Bedarf erneuert), sonst mit Passwort.
 * Null ohne Postfach.
 */
export async function mailboxForUse(c: Ctx): Promise<MailSettings | null> {
  const stored = await loadMailSettings(c);
  if (!stored) return null;
  const { microsoft, ...mail } = stored;
  return microsoft
    ? { ...mail, accessToken: await microsoftAccessToken(c, "mailbox", microsoft) }
    : mail;
}

/** Einstellungen ohne Passwort und ohne Tokens, für die Oberfläche */
export async function getMailSettings(c: Ctx) {
  const mail = await loadMailSettings(c);
  if (!mail) return null;
  const { password, microsoft, ...rest } = mail;
  return {
    ...rest,
    hasPassword: password !== "",
    ...(microsoft
      ? {
          microsoft: {
            clientId: microsoft.clientId,
            tenant: microsoft.tenant,
            needsReconnect: microsoft.needsReconnect,
          },
        }
      : {}),
  };
}

/** Ob Abgeholt eine eigene Client-ID für Microsoft mitbringt (sonst braucht es eine eigene) */
export const microsoftInfo = () => ({ builtInClientId: MICROSOFT_CLIENT_ID !== "" });

export async function saveMailSettings(
  c: Ctx,
  input: {
    host: string;
    port: number;
    user: string;
    password?: string;
    folder?: string;
  },
) {
  const current = await unreadableAsNull(loadMailSettings(c));
  const folder = input.folder?.trim() || "INBOX";
  if (isMicrosoftHost(input.host)) {
    // Microsoft lehnt die Anmeldung mit Passwort ab (535 5.7.3); nur Ordner und Adresse lassen sich ändern
    if (input.password) {
      throw new ServiceError(
        400,
        "microsoft_password_not_allowed",
        "Bei Microsoft gibt es kein Passwort: Nutz „Mit Microsoft verbinden“",
      );
    }
    if (!current?.microsoft) {
      throw new ServiceError(
        400,
        "microsoft_connect_first",
        "Erst „Mit Microsoft verbinden“, dann speichern",
      );
    }
    // Die Tokens frisch aus dem gespeicherten Stand: eine Erneuerung kann sie inzwischen ersetzt haben
    c.state.mailSaves += 1;
    await updateMailSettings(c, (latest) =>
      latest?.microsoft ? { ...latest, user: input.user, folder } : null,
    );
    return getMailSettings(c);
  }
  // Ein Wechsel weg von Microsoft braucht ein Passwort; die Tokens fallen weg
  const stored = (current?.microsoft ? "" : current?.password) || "";
  // Das gespeicherte Passwort geht an keinen anderen Server als den, für den es eingegeben wurde
  const kept = stored && sameHost(current?.host ?? "", input.host) ? stored : "";
  const password = input.password || kept;
  if (!password && stored)
    throw new ServiceError(
      400,
      "mailbox_password_new_server",
      "Anderer Server: Gib das Passwort neu ein",
    );
  if (!password) throw new ServiceError(400, "mailbox_password_missing", "Passwort fehlt");
  // Ein anderes Postfach ersetzt ein laufendes „Mit Microsoft verbinden“: eine späte Bestätigung schreibt nichts mehr
  cancelMicrosoft(c);
  c.state.mailSaves += 1;
  await updateMailSettings(c, () => ({
    host: input.host,
    port: input.port,
    user: input.user,
    password,
    folder,
  }));
  return getMailSettings(c);
}

/** Entfernt das Postfach; ein laufendes „Mit Microsoft verbinden“ endet mit, damit es danach nicht wiederkommt */
export function deleteMailSettings(c: Ctx) {
  cancelMicrosoft(c);
  deleteStoredMail(c);
}

export async function testMail(c: Ctx) {
  const { options } = c;
  const mail = await mailboxForUse(c);
  if (!mail) throw new ServiceError(400, "mailbox_missing", "Kein Postfach hinterlegt");
  try {
    return await (options.testMailbox ?? testMailbox)(mail);
  } catch (error) {
    // Mit Microsoft verbunden: eigener Code, der Hinweis auf IMAP bei Outlook.com und erneutes Verbinden (#85)
    if (isMailboxAuthRefused(error) && mail.accessToken)
      throw new ServiceError(400, "microsoft_mailbox_refused", MICROSOFT_MAILBOX_REFUSED);
    if (isMailboxAuthRefused(error))
      throw new ServiceError(400, "mailbox_auth_refused", (error as Error).message);
    const message = error instanceof Error ? error.message : String(error);
    throw new ServiceError(400, "mailbox_test_failed", message, { detail: message });
  }
}
