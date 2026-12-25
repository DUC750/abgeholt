/**
 * Einmalcodes aus E-Mails: Ein Portal schickt beim Anmelden einen Code per Mail; Abgeholt liest ihn
 * aus dem hinterlegten Postfach, statt den Nutzer zu fragen. Ohne Netz und ohne IMAP: die Quelle
 * der Mails kommt von außen (server/mail.ts), damit sich das hier ohne Postfach testen lässt.
 */
import type { MailCodeOptions } from "./contract.ts";

export interface MailMessage {
  from: string;
  subject: string;
  /** Eingang beim Server */
  date: Date;
  text: string;
}

/** Liefert die Mails, die seit `since` eingegangen sind (neueste zuerst genügt nicht: die Reihenfolge prüft waitForCode). */
export type MailSource = (since: Date, signal: AbortSignal) => Promise<MailMessage[]>;

const DEFAULT_PATTERN = /(?<![\d-])\d{4,8}(?![\d-])/;

/** Sieht aus wie eine Jahreszahl („© 2026“, „Rechnung 2026“) */
const YEAR = /^(19|20)\d{2}$/;
/** Davor oder danach steht, dass die Zahl der Code ist */
const CODE_BEFORE =
  /(?:code|pin|tan|kennwort|passwort|password)(?:\s+(?:ist|is|lautet))?\s*:?\s*$/i;
const CODE_AFTER = /^\s*(?:is|ist)\s+(?:your|the|dein|ihr|der)\b.{0,30}?code/i;

/** Allein in ihrer Zeile, wie Mails einen Code hervorheben */
const ALONE_BEFORE = /(?:^|\n)[ \t*]*$/;
const ALONE_AFTER = /^[ \t*\r]*(?:\n|$)/;

/**
 * Die erste Zahl nach dem Standardmuster; eine wie ein Jahr nur, wenn sie ausdrücklich der Code ist oder im Text
 * allein in ihrer Zeile steht
 */
function findDefaultCode(text: string, inBody: boolean): string | undefined {
  return [...text.matchAll(new RegExp(DEFAULT_PATTERN, "g"))].find(
    (m) =>
      !YEAR.test(m[0]) ||
      CODE_BEFORE.test(text.slice(0, m.index)) ||
      CODE_AFTER.test(text.slice(m.index + m[0].length)) ||
      (inBody &&
        ALONE_BEFORE.test(text.slice(0, m.index)) &&
        ALONE_AFTER.test(text.slice(m.index + m[0].length))),
  )?.[0];
}

/** Der Code in einer Mail, oder null. Betreffzeile zuerst: dort steht er oft allein. */
export function extractCode(
  message: Pick<MailMessage, "subject" | "text">,
  pattern?: RegExp,
): string | null {
  for (const text of [message.subject, message.text]) {
    const match = pattern && text.match(pattern);
    const code = pattern
      ? match && (match[1] ?? match[0])
      : findDefaultCode(text, text === message.text);
    if (code) return code;
  }
  return null;
}

function matches(message: MailMessage, options: MailCodeOptions): boolean {
  if (options.from && !message.from.toLowerCase().includes(options.from.toLowerCase()))
    return false;
  if (options.subject && !options.subject.test(message.subject)) return false;
  return true;
}

/**
 * Wartet auf eine neue Mail, die zu `options` passt, und liefert ihren Code; null nach Ablauf der
 * Zeit. `since` ist der Zeitpunkt, ab dem eine Mail als neu gilt (etwas vor dem Absenden, weil die
 * Uhren von Server und Abgeholt auseinandergehen können).
 */
export async function waitForCode(
  source: MailSource,
  options: MailCodeOptions,
  {
    since,
    signal,
    intervalMs = 5000,
    now = () => Date.now(),
    sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
  }: {
    since: Date;
    signal: AbortSignal;
    intervalMs?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<unknown>;
  },
): Promise<string | null> {
  const deadline = now() + (options.timeoutMs ?? 120_000);
  while (!signal.aborted) {
    const messages = (await source(since, signal))
      .filter((m) => m.date >= since && matches(m, options))
      .sort((a, b) => b.date.getTime() - a.date.getTime());
    for (const message of messages) {
      const code = extractCode(message, options.pattern);
      if (code) return code;
    }
    if (now() >= deadline) return null;
    await sleep(intervalMs);
  }
  return null;
}
