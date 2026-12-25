/**
 * Zugang zum Senden per E-Mail (SMTP), eine Einstellung für alle E-Mail-Ziele, verschlüsselt wie das Postfach für
 * Einmalcodes. Mit „mailbox“ gelten Benutzer und Passwort des Postfachs (gelesen, nicht kopiert: ein neues Passwort
 * trägt man nur dort ein). Der Server zum Senden folgt dann der Anbieter-Vorlage des Postfachs (mailPresets); nur bei
 * einem Postfach ohne Vorlage gilt der hier gespeicherte Server, und nur, solange das Postfach auf dem IMAP-Server
 * liegt, für den er eingetragen wurde (`mailboxHost`, #93). Ist das Postfach mit Microsoft verbunden (#85), sendet
 * Abgeholt mit dessen Access-Token, ohne neues Verbinden. Ein eigenes Konto kann auch selbst mit Microsoft verbunden
 * sein, ohne Postfach (#170, service/microsoft.ts). Gespeichert wird in smtp-store.ts. Teil von createService
 * (../service.ts).
 */
import { microsoftSmtpServer, smtpPresetFor } from "../mail.ts";
import { unreadableAsNull } from "../secrets.ts";
import { isAddress, type SmtpSettings, sendMail } from "../smtp.ts";
import { type Ctx, ServiceError, sameHost } from "./context.ts";
import { mailboxForUse } from "./mail.ts";
import { loadMailSettings } from "./mail-store.ts";
import { cancelMicrosoft, microsoftAccessToken } from "./microsoft.ts";
import { publicMicrosoftLogin } from "./microsoft-login.ts";
import {
  checkedSender,
  deleteStoredSmtp,
  loadSmtpSettings,
  type StoredSmtp,
  updateSmtpSettings,
} from "./smtp-store.ts";

export type SmtpInput =
  | { source: "mailbox"; host?: string; port?: number; password?: string; from?: string }
  | {
      source: "own";
      host: string;
      port: number;
      user: string;
      password?: string;
      from?: string;
    };

/**
 * Der gespeicherte Server zum Senden, solange das Postfach noch auf dem IMAP-Server liegt, für den er eingetragen wurde
 * (#93); sonst keiner. Ohne gemerkten IMAP-Server (Zugänge aus der Zeit vor #93) zählt es wie ein Umzug.
 */
function storedServer(stored: StoredSmtp, mailboxHost: string | undefined) {
  const same =
    mailboxHost !== undefined &&
    stored.mailboxHost !== "" &&
    stored.mailboxHost.trim().toLowerCase() === mailboxHost.trim().toLowerCase();
  return same ? { host: stored.host, port: stored.port } : { host: "", port: 0 };
}

/**
 * Der Server, über den beim Zugang des Postfachs gesendet wird: der SMTP-Server der Vorlage des Postfachs, sonst der
 * gespeicherte. resolveSmtp (Versand) und getSmtpSettings (Anzeige) nutzen beide diesen Helfer, damit sie nie
 * auseinanderlaufen.
 */
function serverFor(stored: StoredSmtp, mailbox: { host: string; user: string } | null | undefined) {
  const preset = mailbox ? smtpPresetFor(mailbox.host, mailbox.user) : undefined;
  return preset
    ? { ...preset, fromPreset: true }
    : { ...storedServer(stored, mailbox?.host), fromPreset: false };
}

/** Nur ein eingetragener Standard-Absender erscheint */
const withFrom = (stored: StoredSmtp) => (stored.from ? { from: stored.from } : {});

/** Der Zugang zum Senden, mit Passwort oder Access-Token; wirft, wenn er fehlt. */
export async function resolveSmtp(c: Ctx): Promise<SmtpSettings & { from?: string }> {
  const stored = await loadSmtpSettings(c);
  if (!stored)
    throw new ServiceError(400, "smtp_not_configured", "Versand per E-Mail ist nicht eingerichtet");
  if (stored.source === "own") {
    const { host, port, user, password, microsoft } = stored;
    if (!microsoft) return { host, port, user, password, ...withFrom(stored) };
    const accessToken = await microsoftAccessToken(c, "smtp", microsoft);
    const server = microsoftSmtpServer(user);
    const login = { user, password: "", accessToken, ownConnection: true };
    return { ...server, ...login, ...withFrom(stored) };
  }
  const mailbox = await mailboxForUse(c);
  if (!mailbox) {
    throw new ServiceError(
      400,
      "smtp_mailbox_missing",
      "Der Versand nutzt den Zugang des Postfachs für Einmalcodes, aber es ist keins eingerichtet",
    );
  }
  const { host, port } = serverFor(stored, mailbox);
  if (!host || !port) {
    throw new ServiceError(
      400,
      "smtp_server_missing",
      "Server zum Senden fehlt: Trag ihn unter Einstellungen › Weitergabe ein",
    );
  }
  const { user, password, accessToken } = mailbox;
  const token = accessToken ? { accessToken } : {};
  return { host, port, user, password, ...token, ...withFrom(stored) };
}

/** Absender einer Mail: der abweichende des Ziels, sonst der Standard-Absender, sonst die Adresse des Zugangs. */
export function senderFor(
  smtp: SmtpSettings & { from?: string },
  from: string | null | undefined,
): string {
  const sender = from?.trim() || smtp.from || smtp.user;
  if (!isAddress(sender)) {
    throw new ServiceError(
      400,
      "smtp_sender_missing",
      "Kein Absender: Der Benutzer des Zugangs ist keine E-Mail-Adresse; trag einen Standard-Absender oder am Ziel einen Absender ein",
    );
  }
  return sender;
}

/**
 * Einstellung ohne Passwort, für die Oberfläche. Beim Postfach-Zugang Benutzer und Passwort-Stand von dort und der
 * Server, mit dem tatsächlich gesendet wird (`serverFromMailbox`: aus der Vorlage des Postfachs).
 */
export async function getSmtpSettings(c: Ctx) {
  const stored = await loadSmtpSettings(c);
  if (!stored) return null;
  if (stored.source === "own") {
    const { host, port, user, password, microsoft } = stored;
    return {
      source: stored.source,
      ...(microsoft ? microsoftSmtpServer(user) : { host, port }),
      user,
      hasPassword: password !== "",
      serverFromMailbox: false,
      ...(microsoft ? { microsoft: publicMicrosoftLogin(microsoft) } : {}),
      ...withFrom(stored),
    };
  }
  const mailbox = await loadMailSettings(c);
  const { host, port, fromPreset } = serverFor(stored, mailbox);
  return {
    source: stored.source,
    host,
    port,
    user: mailbox?.user ?? "",
    hasPassword: Boolean(mailbox?.password),
    serverFromMailbox: fromPreset,
    // Verbunden wird beim Postfach, nicht hier
    microsoft: undefined,
    ...withFrom(stored),
  };
}

/**
 * Ein frei eingetragener Server bekäme das Passwort des Postfachs. Ist er nicht der für dieses Postfach gespeicherte,
 * gibt die Person das Passwort noch einmal ein.
 */
async function confirmNewServer(
  c: Ctx,
  mailbox: { host: string; password: string },
  host: string,
  password: string | undefined,
) {
  const current = await unreadableAsNull(loadSmtpSettings(c));
  const known = current?.source === "mailbox" ? storedServer(current, mailbox.host).host : "";
  if (!sameHost(known, host) && password !== mailbox.password)
    throw new ServiceError(
      400,
      "smtp_mailbox_password_required",
      "Neuer Server zum Senden: Gib zur Bestätigung das Passwort des Postfachs ein",
    );
}

/** Der neue Eintrag zur Eingabe; wirft, wenn etwas fehlt */
async function fromInput(c: Ctx, input: SmtpInput): Promise<StoredSmtp> {
  const from = checkedSender(input.from ?? "");
  const base = {
    source: input.source,
    from,
    host: input.host?.trim() ?? "",
    port: input.port ?? 0,
  };
  if (input.source === "mailbox") {
    const mailbox = await loadMailSettings(c);
    if (!mailbox)
      throw new ServiceError(
        400,
        "smtp_mailbox_required",
        "Erst das Postfach für Einmalcodes einrichten",
      );
    // Mit Vorlage folgt der Server dem Postfach; ohne Vorlage braucht es einen eigenen
    if (!smtpPresetFor(mailbox.host, mailbox.user)) {
      if (!base.host || !base.port)
        throw new ServiceError(
          400,
          "smtp_server_port_missing",
          "Server zum Senden fehlt: Trag Server und Port deines Anbieters ein",
        );
      await confirmNewServer(c, mailbox, base.host, input.password);
    }
    return { ...base, user: "", password: "", mailboxHost: mailbox.host };
  }
  const user = input.user.trim();
  if (!base.host) throw new ServiceError(400, "smtp_host_missing", "Server fehlt");
  if (!user) throw new ServiceError(400, "smtp_user_missing", "Benutzer fehlt");
  const current = await unreadableAsNull(loadSmtpSettings(c));
  const stored = current?.source === "own" ? current.password : "";
  // Das gespeicherte Passwort geht an keinen anderen Server als den, für den es eingegeben wurde
  const password = input.password || (sameHost(current?.host ?? "", base.host) ? stored : "");
  if (!password && stored)
    throw new ServiceError(
      400,
      "smtp_password_new_server",
      "Anderer Server: Gib das Passwort neu ein",
    );
  if (!password) throw new ServiceError(400, "smtp_password_missing", "Passwort fehlt");
  return { ...base, user, password, mailboxHost: "" };
}

export async function saveSmtpSettings(c: Ctx, input: SmtpInput) {
  const next = await fromInput(c, input);
  // Ein anderer Zugang ersetzt ein laufendes „Mit Microsoft verbinden“: eine späte Bestätigung schreibt nichts mehr
  cancelMicrosoft(c, "smtp");
  await updateSmtpSettings(c, () => next);
  return getSmtpSettings(c);
}

/**
 * Ändert nur den Standard-Absender; der Zugang bleibt, wie er ist. So lässt er sich auch bei einem Microsoft-Konto
 * eintragen, das es nur durch „Verbinden“ gibt und nicht als Ganzes gespeichert wird.
 */
export async function saveSmtpSender(c: Ctx, input: { from: string }) {
  const from = checkedSender(input.from);
  const { flow } = c.state.microsoft.smtp;
  await updateSmtpSettings(c, (latest) => {
    if (!latest) return null;
    // Ein gerade laufendes „Erneut verbinden“ bringt danach nicht den älteren Absender zurück
    if (flow) flow.from = from;
    return { ...latest, from };
  });
  const saved = await getSmtpSettings(c);
  if (!saved)
    throw new ServiceError(400, "smtp_not_configured", "Versand per E-Mail ist nicht eingerichtet");
  return saved;
}

/** Entfernt den Zugang; ein laufendes „Mit Microsoft verbinden“ endet mit, damit er nicht wiederkommt */
export function deleteSmtpSettings(c: Ctx) {
  cancelMicrosoft(c, "smtp");
  deleteStoredSmtp(c);
}

/** Testmail vom Standard-Absender an die eigene Adresse des Zugangs */
export async function testSmtp(c: Ctx) {
  const smtp = await resolveSmtp(c);
  const from = senderFor(smtp, null);
  // An die eigene Adresse; ist der Benutzer keine, an den Absender
  const to = isAddress(smtp.user) ? smtp.user : from;
  const result = await (c.options.sendMail ?? sendMail)(smtp, {
    from,
    to,
    // Die Testmail geht an die Person selbst; der Server kennt die Sprache der Oberfläche nicht
    subject: "Abgeholt: Testmail / test email",
    text: "Der Versand per E-Mail funktioniert.\n\nSending by email works.\n",
  });
  if (result.ok) return { to };
  // Bei App-Passwort, abgelehnter Anmeldung (auch Microsoft-Token, #85) und fehlendem STARTTLS kann die Person
  // selbst etwas ändern: eigener Code, die Antwort des Servers dahinter. Sonst der allgemeine Code mit der ganzen
  // Meldung (Issue #80)
  const explained = [
    "microsoft_smtp_refused",
    "microsoft_smtp_own_refused",
    "smtp_app_password_required",
    "smtp_auth_refused",
    "smtp_starttls_missing",
  ];
  if (explained.includes(result.messageCode))
    throw new ServiceError(400, result.messageCode, result.error, {
      ...(result.detail === undefined ? {} : { detail: result.detail }),
    });
  throw new ServiceError(400, "smtp_test_failed", result.error, { detail: result.error });
}
