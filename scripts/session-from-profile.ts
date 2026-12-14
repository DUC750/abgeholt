/**
 * Zum Entwickeln: übernimmt die Sitzung eines Portals aus dem Entwickler-Browserprofil (Skill
 * browser-profile) in ein Konto von Abgeholt, damit ein Test-Abruf ohne erneutes Anmelden läuft.
 *
 *   bun scripts/session-from-profile.ts <Konto-ID> <Domain> [CDP, Vorgabe http://127.0.0.1:9223] [Abgeholt, Vorgabe http://localhost:4317]
 *
 * Übernommen werden nur Cookies und localStorage der Domain (und ihrer Subdomains), nichts anderes aus dem Profil.
 * Den localStorage liest das Werkzeug aus den offenen Tabs der Domain: das Portal vorher im Profil aufrufen und offen lassen.
 */
import { chromium } from "playwright";
import { sessionForDomain } from "./session-state.ts";

const [accountId, domain, cdp = "http://127.0.0.1:9223", base = "http://localhost:4317"] =
  process.argv.slice(2);
if (!accountId || !domain) {
  console.error("Aufruf: bun scripts/session-from-profile.ts <Konto-ID> <Domain> [CDP] [Abgeholt]");
  process.exit(2);
}
const browser = await chromium.connectOverCDP(cdp);
const context = browser.contexts()[0];
if (!context) throw new Error("Kein Kontext im Browser");
const session = await sessionForDomain(context, domain);
await browser.close();
// Ein PUT mit leerer Sitzung würde die gespeicherte des Kontos leeren
if (session.cookies.length === 0 && session.origins.length === 0) {
  console.error(
    `Keine Cookies und kein localStorage für ${domain} im Profil, nichts gesendet. Portal im Profil öffnen und anmelden.`,
  );
  process.exit(1);
}
const response = await fetch(`${base}/api/v1/accounts/${accountId}/session`, {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(session),
});
console.log(
  response.status,
  `${session.cookies.length} Cookies, ${session.origins.length} Ursprünge mit nicht leerem localStorage für ${domain} übernommen`,
);
