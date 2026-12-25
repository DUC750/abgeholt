/**
 * Fehlermeldungen in der Sprache der Oberfläche (Issue #80): Ein Fehler des Servers bringt neben der deutschen
 * `message` einen Code (`messageCode`), die eingesetzten Werte (`params`) und die rohe Antwort eines fremden Systems
 * (`detail`). Der Code wird über Paraglide übersetzt, `detail` steht unverändert dahinter. Ohne Code oder mit
 * unbekanntem Code bleibt `message`.
 */
import type { ServiceErrorCode } from "../server/service/error-codes.ts";
import { m } from "./paraglide/messages.js";
import type { Locale } from "./paraglide/runtime.js";

/** Was die API neben `code` und `message` zu einem Fehler aus Abgeholt liefert */
export interface ErrorText {
  messageCode?: string;
  params?: Record<string, string | number>;
  detail?: string;
}

type Translate = (params: never, options?: { locale?: Locale }) => string;

const texts: Record<ServiceErrorCode, Translate> = {
  account_already_released: m.error_account_already_released,
  account_not_found: m.error_account_not_found,
  credential_ref_invalid: m.error_credential_ref_invalid,
  credential_source_failed: m.error_credential_source_failed,
  credential_source_invalid_output: m.error_credential_source_invalid_output,
  credential_source_login_only: m.error_credential_source_login_only,
  credential_source_output_limit: m.error_credential_source_output_limit,
  credential_source_timeout: m.error_credential_source_timeout,
  credential_template_unknown: m.error_credential_template_unknown,
  delivery_already_sent: m.error_delivery_already_sent,
  delivery_not_found: m.error_delivery_not_found,
  delivery_preparation_failed: m.error_delivery_preparation_failed,
  delivery_webhook_status: m.error_delivery_webhook_status,
  delivery_webhook_unreachable: m.error_delivery_webhook_unreachable,
  email_from_invalid: m.error_email_from_invalid,
  email_subject_missing: m.error_email_subject_missing,
  email_to_invalid: m.error_email_to_invalid,
  export_too_large: m.error_export_too_large,
  fetch_all_running: m.error_fetch_all_running,
  invoice_not_found: m.error_invoice_not_found,
  login_browser_missing: m.error_login_browser_missing,
  login_browser_only: m.error_login_browser_only,
  login_cancelled: m.error_login_cancelled,
  login_failed: m.error_login_failed,
  login_timeout: m.error_login_timeout,
  login_window_already_open: m.error_login_window_already_open,
  login_window_closed: m.error_login_window_closed,
  login_window_open: m.error_login_window_open,
  mailbox_auth_refused: m.error_mailbox_auth_refused,
  mailbox_missing: m.error_mailbox_missing,
  mailbox_password_missing: m.error_mailbox_password_missing,
  mailbox_password_new_server: m.error_mailbox_password_new_server,
  mailbox_test_failed: m.error_mailbox_test_failed,
  microsoft_app_unknown: m.error_microsoft_app_unknown,
  microsoft_client_id_missing: m.error_microsoft_client_id_missing,
  microsoft_connect_first: m.error_microsoft_connect_first,
  microsoft_consent_missing: m.error_microsoft_consent_missing,
  microsoft_mailbox_refused: m.error_microsoft_mailbox_refused,
  microsoft_no_token: m.error_microsoft_no_token,
  microsoft_not_connected: m.error_microsoft_not_connected,
  microsoft_password_not_allowed: m.error_microsoft_password_not_allowed,
  microsoft_reconnect: m.error_microsoft_reconnect,
  microsoft_smtp_own_refused: m.error_microsoft_smtp_own_refused,
  microsoft_smtp_reconnect: m.error_microsoft_smtp_reconnect,
  microsoft_smtp_refused: m.error_microsoft_smtp_refused,
  microsoft_refused: m.error_microsoft_refused,
  microsoft_unreachable: m.error_microsoft_unreachable,
  own_recipe_not_found: m.error_own_recipe_not_found,
  portal_not_open: m.error_portal_not_open,
  portal_response_not_found: m.error_portal_response_not_found,
  portal_url_not_https: m.error_portal_url_not_https,
  prompt_closed: m.error_prompt_closed,
  recipe_account_mismatch: m.error_recipe_account_mismatch,
  recipe_id_invalid: m.error_recipe_id_invalid,
  recipe_load_failed: m.error_recipe_load_failed,
  recipe_needs_account_secrets: m.error_recipe_needs_account_secrets,
  recipe_not_found: m.error_recipe_not_found,
  recipe_not_saved: m.error_recipe_not_saved,
  recipe_source_too_large: m.error_recipe_source_too_large,
  recipe_unknown: m.error_recipe_unknown,
  release_no_target: m.error_release_no_target,
  run_already_running: m.error_run_already_running,
  run_in_progress: m.error_run_in_progress,
  run_not_found: m.error_run_not_found,
  run_interrupted: m.error_run_interrupted,
  run_timeout: m.error_run_timeout,
  secret_unreadable: m.error_secret_unreadable,
  session_browser_only: m.error_session_browser_only,
  smtp_app_password_required: m.error_smtp_app_password_required,
  smtp_auth_refused: m.error_smtp_auth_refused,
  smtp_host_missing: m.error_smtp_host_missing,
  smtp_mailbox_missing: m.error_smtp_mailbox_missing,
  smtp_mailbox_password_required: m.error_smtp_mailbox_password_required,
  smtp_mailbox_required: m.error_smtp_mailbox_required,
  smtp_not_configured: m.error_smtp_not_configured,
  smtp_password_missing: m.error_smtp_password_missing,
  smtp_password_new_server: m.error_smtp_password_new_server,
  smtp_rejected: m.error_smtp_rejected,
  smtp_sender_missing: m.error_smtp_sender_missing,
  smtp_server_missing: m.error_smtp_server_missing,
  smtp_server_port_missing: m.error_smtp_server_port_missing,
  smtp_starttls_missing: m.error_smtp_starttls_missing,
  smtp_test_failed: m.error_smtp_test_failed,
  smtp_unreachable: m.error_smtp_unreachable,
  smtp_user_missing: m.error_smtp_user_missing,
  submission_findings_unconfirmed: m.error_submission_findings_unconfirmed,
  submission_github_no_code: m.error_submission_github_no_code,
  submission_readme_missing: m.error_submission_readme_missing,
  submission_running: m.error_submission_running,
  submission_test_missing: m.error_submission_test_missing,
  target_account_duplicate: m.error_target_account_duplicate,
  target_account_unknown: m.error_target_account_unknown,
  target_discards_open_deliveries: m.error_target_discards_open_deliveries,
  target_field_not_applicable: m.error_target_field_not_applicable,
  target_kind_duplicate: m.error_target_kind_duplicate,
  target_kind_invalid: m.error_target_kind_invalid,
  target_not_found: m.error_target_not_found,
  target_template_unknown: m.error_target_template_unknown,
  token_name_missing: m.error_token_name_missing,
  token_not_found: m.error_token_not_found,
  token_scope_missing: m.error_token_scope_missing,
  totp_secret_invalid: m.error_totp_secret_invalid,
  webhook_headers_new_server: m.error_webhook_headers_new_server,
  webhook_unknown_placeholders: m.error_webhook_unknown_placeholders,
  webhook_url_invalid: m.error_webhook_url_invalid,
  webhook_url_placeholder_host: m.error_webhook_url_placeholder_host,
  webhook_url_protocol: m.error_webhook_url_protocol,
  webhook_url_userinfo: m.error_webhook_url_userinfo,
};

/** Der Aufruf der API kam nicht beim Server an (Programm beendet, Netz weg); die rohe Browsermeldung steht in `cause` */
export class ServerUnreachableError extends Error {
  /** Zeitpunkt des Fehlschlags: Ein „Erneut versuchen“ danach lädt auch diesen Aufruf neu */
  readonly at = performance.now();
  constructor(cause: unknown) {
    super("Server unreachable", { cause });
  }
}

/** Text eines Fehlers für die Anzeige; `locale` nur für Tests, sonst die Sprache der Oberfläche */
export function errorText(error: unknown, locale?: Locale): string {
  if (!(error instanceof Error)) return String(error);
  if (error instanceof ServerUnreachableError) return m.error_server_unreachable({}, { locale });
  return storedErrorText(error as Error & ErrorText, locale);
}

/** Ein gespeicherter Fehler, wie ihn die API liefert: Zustellung (`lastError…`) oder Login-Fenster am Konto */
interface StoredError {
  message: string | null;
  messageCode?: string | null;
  params?: Record<string, string | number> | null;
  detail?: string | null;
}

/**
 * Text eines Fehlers aus Meldung, Code, Werten und roher Antwort; ohne Code oder mit unbekanntem Code die Meldung.
 * Die Sprache kommt bei jedem Aufruf aus Paraglide: Nach einem Sprachwechsel stimmt der Text ohne neuen Versuch.
 */
export function storedErrorText(error: StoredError, locale?: Locale): string {
  const { message, messageCode, params, detail } = error;
  if (!messageCode || !Object.hasOwn(texts, messageCode)) return message ?? "";
  const translate = texts[messageCode as ServiceErrorCode] as (
    params: Record<string, string | number>,
    options?: { locale?: Locale },
  ) => string;
  const text = translate(params ?? {}, locale ? { locale } : {});
  return detail ? `${text}: ${detail}` : text;
}

/** Letzter Fehler einer Zustellung für die Anzeige */
export const deliveryErrorText = (delivery: {
  lastError: string | null;
  lastErrorCode: string | null;
  lastErrorParams: Record<string, string | number> | null;
  lastErrorDetail: string | null;
}) =>
  storedErrorText({
    message: delivery.lastError,
    messageCode: delivery.lastErrorCode,
    params: delivery.lastErrorParams,
    detail: delivery.lastErrorDetail,
  });
