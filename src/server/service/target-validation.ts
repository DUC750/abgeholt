/** Prüfung der Eingaben für Ziele der Weitergabe (webhooks.ts). */
import { isAddress } from "../smtp.ts";
import { unknownPlaceholders } from "../webhook/template.ts";
import { type WebhookUrlProblem, webhookUrlProblem } from "../webhook/url.ts";
import { ServiceError } from "./context.ts";

export type WebhookFields = {
  url: string;
  headers?: Record<string, string>;
  fileField?: string;
  params?: Record<string, string>;
};
export type EmailFields = { to: string; subject: string; text?: string; from?: string };

const WEBHOOK_FIELDS = ["url", "headers", "fileField", "params"] as const;
const EMAIL_FIELDS = ["to", "subject", "text", "from"] as const;

function rejectPlaceholders(texts: string[]) {
  const unknown = [...new Set(texts.flatMap(unknownPlaceholders))];
  if (unknown.length > 0) {
    const placeholders = unknown.map((u) => `{{${u}}}`).join(", ");
    throw new ServiceError(
      400,
      "webhook_unknown_placeholders",
      `Unbekannte Platzhalter: ${placeholders}`,
      { params: { placeholders } },
    );
  }
}

/** Felder der anderen Art bedeuten nichts und werden abgelehnt, statt still zu entfallen. */
export function rejectForeign(kind: "webhook" | "email", input: object) {
  const foreign = (kind === "email" ? WEBHOOK_FIELDS : EMAIL_FIELDS).filter((f) => f in input);
  if (foreign.length > 0) {
    const label = kind === "email" ? "E-Mail-Ziel" : "Webhook";
    const fields = foreign.join(", ");
    throw new ServiceError(
      400,
      "target_field_not_applicable",
      `Gilt nicht für ein ${label}: ${fields}`,
      {
        params: { kind, fields },
      },
    );
  }
}

const urlMessages: Record<WebhookUrlProblem, string> = {
  webhook_url_invalid: "URL ist ungültig",
  webhook_url_protocol: "URL muss mit http:// oder https:// beginnen",
  webhook_url_userinfo: "URL darf keine Zugangsdaten (@) enthalten",
  webhook_url_placeholder_host: "Host der URL darf keinen Platzhalter enthalten",
};

function validateWebhook(input: Partial<WebhookFields>) {
  rejectPlaceholders([
    input.url ?? "",
    ...Object.values(input.headers ?? {}),
    ...Object.values(input.params ?? {}),
  ]);
  if (input.url !== undefined) {
    const problem = webhookUrlProblem(input.url);
    if (problem) throw new ServiceError(400, problem, urlMessages[problem]);
  }
}

function validateEmail(input: Partial<EmailFields>) {
  if (input.to !== undefined && !isAddress(input.to.trim())) {
    throw new ServiceError(400, "email_to_invalid", "Empfänger ist keine E-Mail-Adresse");
  }
  if (input.subject !== undefined && !input.subject.trim()) {
    throw new ServiceError(400, "email_subject_missing", "Betreff fehlt");
  }
  if (input.from?.trim() && !isAddress(input.from.trim())) {
    throw new ServiceError(400, "email_from_invalid", "Absender ist keine E-Mail-Adresse");
  }
  rejectPlaceholders([input.subject ?? "", input.text ?? ""]);
}

export function validate(
  kind: "webhook" | "email",
  input: Partial<WebhookFields> & Partial<EmailFields>,
) {
  rejectForeign(kind, input);
  if (kind === "email") validateEmail(input);
  else validateWebhook(input);
}
