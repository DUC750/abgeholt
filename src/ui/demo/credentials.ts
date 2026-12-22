/** Zugangsdaten-Quellen in der Demo: die Vorlagen und Modus, Vorlage und Verweis am Konto, wie der Server sie hält. */
import type { Account } from "../api.ts";
import { credentialSources } from "./data.ts";
import type { Body, Route } from "./route.ts";

export const credentialSourceRoutes: Route[] = [
  ["GET", /^\/credential-sources$/, () => ({ data: credentialSources })],
];

/** Modus, Vorlage und Verweis aus dem Body; bei gespeicherten Zugangsdaten ohne Vorlage und Verweis */
export function credentialFields(
  b: Body,
): Pick<Account, "credentialMode" | "credentialTemplate" | "credentialRef"> {
  const source = b.credentialMode === "source";
  return {
    credentialMode: source ? "source" : "stored",
    credentialTemplate:
      source && typeof b.credentialTemplate === "string" ? b.credentialTemplate : null,
    credentialRef: source && typeof b.credentialRef === "string" ? b.credentialRef : null,
  };
}

/** Namen der Geheimnisse mit Wert; bei einer Quelle ohne login.* */
export const secretNamesOf = (b: Body) =>
  Object.entries((b.secrets ?? {}) as Record<string, string>)
    .filter(([k, v]) => v && !(b.credentialMode === "source" && k.startsWith("login.")))
    .map(([k]) => k);

/** Gewählter Anmeldeweg aus dem Body; ohne Wahl bleibt der bisherige */
export const loginMethodOf = (b: Body, previous: Account["loginMethod"]) =>
  typeof b.loginMethod === "string" ? (b.loginMethod as Account["loginMethod"]) : previous;
