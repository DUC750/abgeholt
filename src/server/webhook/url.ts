/**
 * Prüfung einer Webhook-Adresse, gemeinsam für Ziel-Vorlagen (../targets.ts) und Ziele (../service/webhooks.ts):
 * http(s), keine Zugangsdaten (@) zum Vortäuschen des Hosts und kein Platzhalter der Rechnung im Host. Die Werte der
 * Platzhalter kommen aus den Portalen; bestimmte einer den Host, könnte ein Portal Token und Rechnung umlenken.
 */
import { PLACEHOLDER, placeholders } from "./template.ts";

export type WebhookUrlProblem =
  | "webhook_url_invalid"
  | "webhook_url_protocol"
  | "webhook_url_userinfo"
  | "webhook_url_placeholder_host";

/** Entfernt wie der WHATWG-URL-Parser führende/nachgestellte C0-/Leerzeichen sowie Tab, CR und LF. */
function stripUrlNoise(value: string) {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) start++;
  while (end > start && value.charCodeAt(end - 1) <= 0x20) end--;
  return value.slice(start, end).replace(/[\t\n\r]/g, "");
}

/**
 * Ein @ dort, wo man die Authority liest: nach dem Schema und den Schrägstrichen (auch Backslash) bis zum ersten
 * Pfad-, Query- oder Fragment-Zeichen. Ein Backslash danach beendet sie hier bewusst nicht, obwohl der Parser ihn wie
 * / liest: https://evil.example\\@example.org sähe sonst nach example.org aus und ginge an evil.example. NFKC, weil
 * der Host-Parser (IDNA) etwa ＠ in voller Breite zu @ macht; so eine Adresse gälte sonst nur als ungültig.
 */
function hasUserinfo(url: string) {
  const authority =
    stripUrlNoise(url)
      .replace(/^[a-z][a-z0-9+.-]*:/i, "")
      .replace(/^[/\\]+/, "")
      .split(/[/?#]/)[0] ?? "";
  return authority.normalize("NFKC").includes("@");
}

/**
 * Prüft die Adresse mit Probewerten für die Platzhalter der Rechnung: Unterscheiden sich die Origins, bestimmt ein
 * Platzhalter den Host. Zwei Buchstaben reichen nicht: Nach einer offenen Prozent-Kodierung (%EF%B8%8{{title}})
 * ergeben a und b Zeichen, die der Host-Parser als „ignored“ (UTS #46) entfernt. Darum zusätzlich „/“: Es beendet
 * nach dem WHATWG URL Standard (authority state) die Authority; steht der Platzhalter darin, ändert sich der Host
 * oder die Adresse wird ungültig. `sampleFor` liefert Probewerte für eigene Platzhalter (Felder einer Vorlage),
 * sonst „x“.
 */
export function webhookUrlProblem(
  url: string,
  sampleFor: (name: string) => string | undefined = () => undefined,
): WebhookUrlProblem | null {
  const sample = (invoiceValue: string) =>
    url.replace(PLACEHOLDER, (_, name: string) =>
      Object.hasOwn(placeholders, name) ? invoiceValue : (sampleFor(name) ?? "x"),
    );
  const sampleA = sample("a");
  let parsedA: URL;
  let parsedB: URL;
  try {
    parsedA = new URL(sampleA);
    parsedB = new URL(sample("b"));
  } catch {
    // Etwa ＠: der Parser weist die Adresse ab, die Meldung soll trotzdem die Zugangsdaten nennen
    return hasUserinfo(sampleA) ? "webhook_url_userinfo" : "webhook_url_invalid";
  }
  if (parsedA.protocol !== "https:" && parsedA.protocol !== "http:") return "webhook_url_protocol";
  if (parsedA.username || parsedA.password || hasUserinfo(sampleA)) return "webhook_url_userinfo";
  if (parsedA.origin !== parsedB.origin) return "webhook_url_placeholder_host";
  if (URL.parse(sample("/"))?.origin !== parsedA.origin) return "webhook_url_placeholder_host";
  return null;
}
