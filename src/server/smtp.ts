/**
 * Versand per SMTP (nodemailer) für das Weitergabe-Ziel „E-Mail“. Wie das Postfach in mail.ts ohne Logger und
 * Debug: Befehle, Antworten und Zugangsdaten landen in keinem Protokoll. Ein Fehler trägt nur den Antwortcode und
 * den Antworttext des Servers (oder die Art des Netzfehlers), nie Benutzer oder Passwort.
 */
import { smtpOptions } from "@speicherstadt/mail/smtp";
import { createTransport } from "nodemailer";
import type { ServiceErrorCode } from "./service/error-codes.ts";

export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  /** Leer bei einem Microsoft-Konto: dort meldet das Access-Token an */
  password: string;
  /** Access-Token eines mit Microsoft verbundenen Kontos (XOAUTH2), statt des Passworts */
  accessToken?: string;
  /** Das Token gehört zum eigenen Versandkonto, nicht zum Postfach (#170): für die Meldung bei Ablehnung */
  ownConnection?: boolean;
}

export interface OutgoingMail {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachment?: { filename: string; content: Uint8Array; contentType: string };
}

/**
 * Ergebnis eines Versands: bei einem Fehler der SMTP-Antwortcode (null bei Netz- oder TLS-Fehlern), die deutsche
 * Meldung (`error`), ihr Code für die Oberfläche (`messageCode`) und die rohe Antwort des Servers (`detail`, Issue #80)
 */
export type SendResult =
  | { ok: true }
  | {
      ok: false;
      code: number | null;
      error: string;
      messageCode: SmtpFailureCode;
      detail?: string;
    };

type SmtpFailureCode = Extract<
  ServiceErrorCode,
  | "microsoft_smtp_refused"
  | "microsoft_smtp_own_refused"
  | "smtp_app_password_required"
  | "smtp_auth_refused"
  | "smtp_rejected"
  | "smtp_starttls_missing"
  | "smtp_unreachable"
>;

/** Satz zu 535 bei einem mit Microsoft verbundenen Konto: Token abgelehnt oder SMTP AUTH für das Postfach aus (5.7.139) */
const MICROSOFT_SMTP_REFUSED =
  "Microsoft hat die Anmeldung zum Senden abgelehnt. Bitte das Konto unter Einstellungen → Abrufen → Postfach erneut verbinden; hilft das nicht, ist das Senden per SMTP für dieses Postfach bei Microsoft abgeschaltet";

const MICROSOFT_SMTP_OWN_REFUSED =
  "Microsoft hat die Anmeldung zum Senden abgelehnt. Bitte das Konto unter Einstellungen → Weitergabe → Versand per E-Mail erneut verbinden; hilft das nicht, ist das Senden per SMTP für dieses Postfach bei Microsoft abgeschaltet";

/** Nur für Tests: ohne TLS an einen lokalen Testserver */
interface TransportOptions {
  plain?: boolean;
}

/**
 * Ein verständlicher Satz vor Antworten, bei denen die Person selbst etwas ändern muss (RFC 4954, Abschnitt 6):
 * 534 5.7.9 will ein App-Passwort (etwa Gmail mit Bestätigung in zwei Schritten), 535 lehnt die Anmeldung ab.
 */
function explain(
  code: number,
  response: string,
): { messageCode: SmtpFailureCode; text: string } | null {
  if (code === 534 && /5\.7\.9|application-specific password/i.test(response)) {
    return {
      messageCode: "smtp_app_password_required",
      text: "Der Anbieter verlangt ein App-Passwort statt deines normalen Passworts. Leg es in deinem Konto beim Anbieter an und trag es hier ein",
    };
  }
  if (code === 535) {
    return {
      messageCode: "smtp_auth_refused",
      text: "Benutzername oder Passwort wurden abgelehnt. Prüf den Zugang in den Einstellungen",
    };
  }
  return null;
}

/** Fehler von nodemailer auf Code und Antwort des Servers zurückführen; nodemailer nimmt keine Zugangsdaten in die Meldung auf */
function failure(error: unknown, settings: SmtpSettings): SendResult {
  const oauth = Boolean(settings.accessToken);
  const e = error as { responseCode?: number; response?: string; code?: string; message?: string };
  const responseCode =
    typeof e.responseCode === "number" && e.responseCode > 0 ? e.responseCode : null;
  const response = (e.response ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  /** Die rohe Antwort des Servers, soweit er geantwortet hat */
  const raw = responseCode === null ? undefined : response || String(responseCode);
  // ETLS: STARTTLS abgelehnt oder TLS-Aufbau gescheitert; die Meldung von nodemailer sagt der Person nichts
  if (e.code === "ETLS") {
    const answer = raw === undefined ? "" : ` (Antwort des Servers: ${raw})`;
    return {
      ok: false,
      code: responseCode,
      error: `Der Server bietet keine verschlüsselte Verbindung an. Prüf Server und Port: 465 verschlüsselt von Anfang an, andere Ports (meist 587) brauchen STARTTLS${answer}`,
      messageCode: "smtp_starttls_missing",
      ...(raw === undefined ? {} : { detail: raw }),
    };
  }
  if (responseCode !== null && raw !== undefined) {
    // Mit Microsoft verbunden (#85): Token abgelehnt oder SMTP AUTH aus (5.7.139, learn.microsoft.com/en-us/exchange/
    // clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission); eigener Code für die Oberfläche
    if (responseCode === 535 && oauth) {
      return {
        ok: false,
        code: 535,
        error: `${settings.ownConnection ? MICROSOFT_SMTP_OWN_REFUSED : MICROSOFT_SMTP_REFUSED} (SMTP ${raw})`,
        messageCode: settings.ownConnection
          ? "microsoft_smtp_own_refused"
          : "microsoft_smtp_refused",
        detail: raw,
      };
    }
    const explanation = explain(responseCode, response);
    return {
      ok: false,
      code: responseCode,
      error: explanation ? `${explanation.text} (SMTP ${raw})` : `SMTP ${raw}`,
      messageCode: explanation?.messageCode ?? "smtp_rejected",
      detail: raw,
    };
  }
  const kind = e.code ? `${e.code}: ` : "";
  const message = `${kind}${e.message ?? String(error)}`.slice(0, 500);
  return {
    ok: false,
    code: null,
    error: message,
    messageCode: "smtp_unreachable",
    detail: message,
  };
}

/** Transportoptionen für nodemailer: 465 mit TLS von Anfang an, sonst verbindliches STARTTLS (plain nur in Tests) */
export function smtpTransportOptions(settings: SmtpSettings, options: TransportOptions = {}) {
  return {
    ...smtpOptions(
      {
        host: settings.host,
        port: settings.port,
        security: options.plain ? "none" : settings.port === 465 ? "tls" : "starttls",
        user: settings.user,
        password: settings.password,
        // Mit Microsoft verbunden (#85): das Paket setzt OAuth2 mit dem Token, ohne Passwort
        ...(settings.accessToken ? { accessToken: settings.accessToken } : {}),
      },
      { connectMs: 30_000, socketMs: 60_000 },
    ),
    // Gruß (EHLO) ohne Rechnernamen: der Anbieter schreibt ihn in den Received-Header, die Empfängerin sähe ihn.
    // Wie Thunderbird (mail.smtpserver.default.hello_argument) mit der Adressangabe nach RFC 5321, Abschnitt 4.1.3
    name: "[127.0.0.1]",
    debug: false,
    transactionLog: false,
    // Anhänge kommen nur als Bytes; keine Datei- oder URL-Zugriffe über Felder der Mail
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

/** Schickt eine Mail; wirft nicht, sondern meldet den Fehler im Ergebnis. */
export async function sendMail(
  settings: SmtpSettings,
  mail: OutgoingMail,
  options: TransportOptions = {},
): Promise<SendResult> {
  const transport = createTransport(smtpTransportOptions(settings, options));
  try {
    await transport.sendMail({
      from: mail.from,
      to: mail.to,
      // Ein Zeilenumbruch im Betreff (etwa aus dem Titel einer Rechnung) gehört nicht in einen Header
      subject: mail.subject.replace(/[\r\n]+/g, " "),
      text: mail.text,
      attachments: mail.attachment
        ? [
            {
              filename: mail.attachment.filename,
              content: Buffer.from(mail.attachment.content),
              contentType: mail.attachment.contentType,
            },
          ]
        : [],
    });
    return { ok: true };
  } catch (error) {
    return failure(error, settings);
  } finally {
    transport.close();
  }
}

/** Grobe Prüfung einer Adresse: ein @, keine Leerzeichen, keine Spitzklammern oder Kommas (genau eine Adresse) */
export const isAddress = (text: string) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(text);
