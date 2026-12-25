/** Felder eines Ziels der Demo aus einem Aufruf, mit den Prüfungen des Servers in kurz (aus api.ts gezogen). */
import { m } from "../paraglide/messages.js";
import { type Body, DemoError } from "./route.ts";

/** Die Platzhalter, die GET /webhooks mitliefert */
export const placeholders: Record<string, string> = {
  recipe: "Rezept-ID",
  recipe_name: "Name des Rezepts",
  account: "Name des Kontos",
  invoice_id: "Rechnungs-ID im Portal",
  date: "Rechnungsdatum",
  title: "Titel der Rechnung",
  filename: "Dateiname",
};

/** Ein Ziel anlegen oder ändern; die Art bleibt beim Ändern */
export function targetData(kind: "webhook" | "email", b: Body) {
  const common = { name: String(b.name), enabled: b.enabled !== false };
  if (kind === "email") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.to)))
      throw new DemoError(m.error_email_to_invalid());
    return {
      ...common,
      kind,
      to: String(b.to),
      subject: String(b.subject),
      text: String(b.text ?? ""),
      from: String(b.from ?? ""),
    };
  }
  if (!/^https?:\/\//.test(String(b.url))) throw new DemoError(m.error_webhook_url_protocol());
  return {
    ...common,
    kind,
    url: String(b.url),
    headerNames: Object.keys((b.headers ?? {}) as object),
    headersUnreadable: false,
    fileField: String(b.fileField),
    params: (b.params ?? {}) as Record<string, string>,
  };
}
