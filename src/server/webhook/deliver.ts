/**
 * Ein Zustellversuch: multipart/form-data-POST mit der Datei, wie die Webhook-Aktion von
 * Paperless-ngx. Sagt, ob der Versuch zählt, wiederholt wird oder endgültig scheitert.
 */

import { contentTypes, type FileKind } from "../../recipe/file-kind.ts";
import { UnreadableSecretError } from "../secrets.ts";
import type { ServiceErrorCode } from "../service/error-codes.ts";
import { type PlaceholderValues, render } from "./template.ts";

export interface WebhookTarget {
  url: string;
  headers: Record<string, string>;
  fileField: string;
  params: Record<string, string>;
}

export interface DeliveryFile {
  bytes: Uint8Array;
  kind: FileKind;
  filename: string;
}

/**
 * Warum ein Versuch nicht zählt: die deutsche Meldung (`error`, gespeichert als `lastError`), ihr Code für die
 * Oberfläche mit den eingesetzten Werten und die rohe Antwort des Ziels (Issue #80)
 */
export interface AttemptError {
  error: string;
  messageCode?: ServiceErrorCode;
  params?: Record<string, string | number>;
  detail?: string;
}

export type AttemptResult =
  | { outcome: "sent"; status: number }
  | ({ outcome: "retry"; status: number | null } & AttemptError)
  | ({ outcome: "failed"; status: number | null } & AttemptError);

/**
 * Scheitert die Vorbereitung eines Versuchs (Datei lesen, Header entschlüsseln, Adresse oder Anfrage aufbauen), würde
 * jede Wiederholung am selben Fehler scheitern: endgültig gescheitert, die übrigen Zustellungen laufen weiter (#120)
 */
export function preparationFailed(error: unknown): AttemptResult {
  const message = error instanceof Error ? error.message : String(error);
  return {
    outcome: "failed",
    status: null,
    error: `Zustellung ließ sich nicht vorbereiten: ${message}`,
    messageCode:
      error instanceof UnreadableSecretError ? error.messageCode : "delivery_preparation_failed",
    detail: message,
  };
}

/** C0-Steuerzeichen außer Tab sowie DEL: Ein Header kann sie nicht tragen (RFC 9110, Abschnitt 5.5) */
const uncarriable = (code: number) => (code < 0x20 && code !== 0x09) || code === 0x7f;

/**
 * Ein Header-Wert nach dem Einsetzen der Platzhalter: Steuerzeichen werden zum Leerzeichen. Enthält der Wert Zeichen
 * außerhalb von Latin-1 (etwa „€“), geht er ganz als UTF-8 mit, ein Zeichen je Byte, wie Headers es verlangt
 * (Header-Werte sind ein ByteString: WHATWG Fetch, „Headers class“; WebIDL, „ByteString“); ein
 * Empfänger, der UTF-8 liest, sieht so den ursprünglichen Text. Ein Wert ganz in Latin-1 geht Byte für Byte als
 * Latin-1. Ein einzelnes Surrogat wird dabei zu U+FFFD (TextEncoder).
 */
function headerValue(value: string): string {
  let carriable = "";
  let latin1 = true;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    carriable += uncarriable(code) ? " " : value[i];
    if (code > 0xff) latin1 = false;
  }
  if (latin1) return carriable;
  // Ohne Spread: String.fromCharCode(...bytes) wirft bei sehr langen Werten (zu viele Argumente)
  let utf8 = "";
  for (const byte of new TextEncoder().encode(carriable)) utf8 += String.fromCharCode(byte);
  return utf8;
}

/** Pfadsegmente „.“ und „..“, auch prozentkodiert, wie sie der URL-Parser auflöst */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

function dotSegments(url: string): number {
  const path = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "").split(/[?#]/)[0] ?? "";
  return path.split("/").filter((segment) => DOT_SEGMENT.test(segment)).length;
}

/**
 * Die Adresse mit eingesetzten Werten. encodeURIComponent lässt „.“ stehen, und auch „%2E“ löst der URL-Parser als
 * Punkt-Segment auf: Ein Wert, der genau „.“ oder „..“ ist, würde die Zustellung samt Headern auf einen anderen Pfad
 * lenken. Ergibt ein Platzhalter so ein Segment, scheitert die Zustellung, statt dorthin zu gehen
 * (GHSA-vj9w-wgmv-jvpw).
 */
function targetUrl(template: string, values: PlaceholderValues): string {
  const url = render(template, values, encodeURIComponent);
  if (dotSegments(url) > dotSegments(template)) {
    throw new Error("Ein Platzhalter ergibt „.“ oder „..“ als Teil des Pfads");
  }
  return url;
}

/** Adresse, Header und Formular einer Zustellung; wirft, wenn sich daraus keine Anfrage bauen lässt */
function buildRequest(target: WebhookTarget, file: DeliveryFile, values: PlaceholderValues) {
  const url = targetUrl(target.url, values);
  const headers = new Headers();
  for (const [name, value] of Object.entries(target.headers)) {
    headers.set(name, headerValue(render(value, values)));
  }
  const form = new FormData();
  for (const [name, value] of Object.entries(target.params)) {
    form.append(name, render(value, values));
  }
  form.append(
    target.fileField,
    new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: contentTypes[file.kind] }),
    file.filename,
  );
  return { url, headers, form };
}

export async function attemptDelivery(
  target: WebhookTarget,
  file: DeliveryFile,
  values: PlaceholderValues,
  options: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<AttemptResult> {
  let request: ReturnType<typeof buildRequest>;
  try {
    request = buildRequest(target, file, values);
  } catch (error) {
    return preparationFailed(error);
  }
  const { url, headers, form } = request;

  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      method: "POST",
      headers,
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      outcome: "retry",
      status: null,
      error: message,
      messageCode: "delivery_webhook_unreachable",
      detail: message,
    };
  }
  const body = (await response.text().catch(() => "")).slice(0, 500);
  const { status } = response;
  // 409: Das Ziel hat die Datei schon (manche melden so dieselbe Datei unter anderer Referenz).
  // Erneutes Senden änderte nichts, die Zustellung ist damit erledigt.
  if ((status >= 200 && status < 300) || status === 409) return { outcome: "sent", status };
  const reason: AttemptError = {
    error: `HTTP ${status}${body ? `: ${body}` : ""}`,
    messageCode: "delivery_webhook_status",
    params: { status },
    ...(body ? { detail: body } : {}),
  };
  if (status === 408 || status === 425 || status === 429 || status >= 500) {
    return { outcome: "retry", status, ...reason };
  }
  return { outcome: "failed", status, ...reason };
}
