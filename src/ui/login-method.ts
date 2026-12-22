/** Name eines Anmeldewegs in der Sprache der Oberfläche; ein unbekannter bleibt, wie er ist. */
import { m } from "./paraglide/messages.js";

const labels: Record<string, () => string> = {
  password: m.login_method_password,
  "email-code": m.login_method_email_code,
  "sms-code": m.login_method_sms_code,
  google: () => "Google", // i18n-ignore
  apple: () => "Apple", // i18n-ignore
  microsoft: () => "Microsoft", // i18n-ignore
  passkey: () => "Passkey", // i18n-ignore
};

export const loginMethodLabel = (method: string) => labels[method]?.() ?? method;
