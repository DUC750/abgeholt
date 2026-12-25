/** Einstellungen in der Demo (Postfach, Versand per E-Mail, Fenster, Zeitplan, Zugang); Neuladen setzt sie zurück. */

import type { MailSettings, MicrosoftStatus, SmtpSettings } from "../api.ts";
import { demoTexts } from "../demo-texts.ts";
import { m } from "../paraglide/messages.js";
import { presetOf } from "../smtp-form.ts";
import { DemoError, type Route } from "./route.ts";

let mail: MailSettings | null = null;
let smtp: SmtpSettings | null = null;
/** „Mit Microsoft verbinden“ in der Demo: nach zwei Nachfragen bestätigt */
let microsoft: { user: string; folder: string; polls: number } | null = null;
// let: Zustand der Demo, den resetSettings zurücksetzt
let sender: { user: string; from?: string; polls: number } | null = null;
const noSchedule = { enabled: false, time: "07:00", lastRun: null };
// let: Zustand der Demo, den resetSettings zurücksetzt
let schedule = noSchedule;

// i18n-ignore: Hostnamen der Anbieter
const presets = {
  gmail: { host: "imap.gmail.com", port: 993, smtp: { host: "smtp.gmail.com", port: 465 } },
  gmx: { host: "imap.gmx.net", port: 993, smtp: { host: "mail.gmx.net", port: 587 } },
  webde: { host: "imap.web.de", port: 993, smtp: { host: "smtp.web.de", port: 587 } },
  posteo: { host: "posteo.de", port: 993, smtp: { host: "posteo.de", port: 465 } },
  mailboxorg: {
    host: "imap.mailbox.org",
    port: 993,
    smtp: { host: "smtp.mailbox.org", port: 465 },
  },
  microsoft: {
    host: "outlook.office365.com",
    port: 993,
    smtp: { host: "smtp-mail.outlook.com", port: 587 },
  },
};

const idle: MicrosoftStatus = {
  status: "idle",
  userCode: null,
  verificationUri: null,
  user: null,
  reason: null,
  message: null,
  messageCode: null,
  detail: null,
};

/** Stand des Verbindens; bei der dritten Nachfrage gilt es als bestätigt und das Postfach als verbunden */
function microsoftStatus(): MicrosoftStatus {
  if (!microsoft) return idle;
  microsoft.polls += 1;
  if (microsoft.polls < 3) {
    return {
      status: "pending",
      userCode: "ABCD-1234",
      verificationUri: "https://microsoft.com/devicelogin",
      user: microsoft.user,
      reason: null,
      message: null,
      messageCode: null,
      detail: null,
    };
  }
  const { user, folder } = microsoft;
  microsoft = null;
  mail = {
    host: presets.microsoft.host,
    port: presets.microsoft.port,
    user,
    folder: folder || "INBOX",
    hasPassword: false,
    microsoft: { clientId: "", tenant: "common", needsReconnect: false },
  };
  return {
    status: "connected",
    userCode: "ABCD-1234",
    verificationUri: "https://microsoft.com/devicelogin",
    user,
    reason: null,
    message: null,
    messageCode: null,
    detail: null,
  };
}

/** Server und Port eines Microsoft-Kontos, wie auf dem Server */
function serverOf(user: string) {
  const preset = presetOf(presets, presets.microsoft.host, user);
  return { host: preset?.host ?? "", port: preset?.port ?? 587 };
}

/** Wie microsoftStatus, für das eigene Versandkonto */
function senderStatus(): MicrosoftStatus {
  if (!sender) return idle;
  sender.polls += 1;
  const { user, polls } = sender;
  const from = sender.from ?? smtp?.from;
  const running = {
    ...idle,
    userCode: "ABCD-1234",
    verificationUri: "https://microsoft.com/devicelogin",
    user,
  };
  if (polls < 3) return { ...running, status: "pending" };
  sender = null;
  smtp = {
    source: "own",
    ...serverOf(user),
    user,
    hasPassword: false,
    serverFromMailbox: false,
    microsoft: { clientId: "", tenant: "common", needsReconnect: false },
    ...(from ? { from } : {}),
  };
  return { ...running, status: "connected" };
}

// Die Meldung erst beim Aufruf: in der Sprache, die dann gilt
const refuse = (message: () => string) => () => {
  throw new DemoError(message());
};

export const settingsRoutes: Route[] = [
  [
    "GET",
    /^\/settings\/mail$/,
    () => ({ data: mail, presets, microsoft: { builtInClientId: true } }),
  ],
  [
    "POST",
    /^\/settings\/mail\/microsoft$/,
    (_, b) => {
      microsoft = { user: String(b.user), folder: String(b.folder ?? ""), polls: 0 };
      return {
        userCode: "ABCD-1234",
        verificationUri: "https://microsoft.com/devicelogin",
        expiresIn: 900,
      };
    },
  ],
  ["GET", /^\/settings\/mail\/microsoft$/, microsoftStatus],
  [
    "DELETE",
    /^\/settings\/mail\/microsoft$/,
    () => {
      microsoft = null;
    },
  ],
  [
    "PUT",
    /^\/settings\/mail$/,
    (_, b) =>
      (mail = {
        host: String(b.host),
        port: Number(b.port),
        user: String(b.user),
        folder: String(b.folder || "INBOX"),
        hasPassword: true,
      }),
  ],
  [
    "DELETE",
    /^\/settings\/mail$/,
    () => {
      mail = null;
    },
  ],
  ["POST", /^\/settings\/mail\/test$/, () => ({ messages: 42 })],
  [
    "POST",
    /^\/settings\/smtp\/microsoft$/,
    (_, b) => {
      sender = { user: String(b.user), from: b.from as string | undefined, polls: 0 };
      return {
        userCode: "ABCD-1234",
        verificationUri: "https://microsoft.com/devicelogin",
        expiresIn: 900,
      };
    },
  ],
  ["GET", /^\/settings\/smtp\/microsoft$/, senderStatus],
  [
    "DELETE",
    /^\/settings\/smtp\/microsoft$/,
    () => {
      sender = null;
    },
  ],
  ["GET", /^\/settings\/smtp$/, () => ({ data: smtp })],
  [
    "PUT",
    /^\/settings\/smtp$/,
    (_, b) => {
      const own = b.source === "own";
      if (!own && !mail) throw new DemoError(m.error_smtp_mailbox_required());
      // Wie der Server: beim Postfach-Zugang folgt der Server der Vorlage des Postfachs
      const preset = own ? undefined : presetOf(presets, mail?.host, mail?.user);
      smtp = {
        source: own ? "own" : "mailbox",
        host: preset?.host ?? String(b.host),
        port: preset?.port ?? Number(b.port),
        user: own ? String(b.user) : (mail?.user ?? ""),
        hasPassword: own || !mail?.microsoft,
        serverFromMailbox: Boolean(preset),
        microsoft: undefined,
        ...(b.from ? { from: String(b.from) } : {}),
      };
      return smtp;
    },
  ],
  [
    "PATCH",
    /^\/settings\/smtp$/,
    (_, b) => {
      if (!smtp) throw new DemoError(m.error_smtp_not_configured());
      const { from: _previous, ...account } = smtp;
      smtp = { ...account, ...(b.from ? { from: String(b.from) } : {}) };
      return smtp;
    },
  ],
  [
    "DELETE",
    /^\/settings\/smtp$/,
    () => {
      smtp = null;
    },
  ],
  ["POST", /^\/settings\/smtp\/test$/, refuse(demoTexts.noMail)],
  ["GET", /^\/settings\/window$/, () => ({ open: "app", browser: null, local: true })],
  ["PUT", /^\/settings\/window$/, refuse(demoTexts.noWindow)],
  ["GET", /^\/settings\/update$/, () => ({ supported: false, enabled: false, newer: null })],
  ["GET", /^\/settings\/schedule$/, () => schedule],
  [
    "PUT",
    /^\/settings\/schedule$/,
    // Nur gemerkt: In der Demo läuft nichts automatisch
    (_, b) => {
      schedule = { ...schedule, ...(b as { enabled: boolean; time: string }) };
      return schedule;
    },
  ],
  ["GET", /^\/settings\/access$/, () => ({ enabled: false, tokens: [], calls: [] })],
  ["PUT", /^\/settings\/access$/, refuse(demoTexts.noAccess)],
  ["POST", /^\/settings\/access\/tokens$/, refuse(demoTexts.noTokens)],
];

/** Für resetDemo */
export function resetSettings() {
  mail = null;
  smtp = null;
  microsoft = null;
  sender = null;
  schedule = noSchedule;
}
