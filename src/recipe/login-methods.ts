/**
 * Anmeldewege: was ein Rezept angibt (`loginMethods` in contract.ts) und welchen Weg ein Konto geht. Ohne Browser und
 * ohne Server, damit Ausführung, API und Oberfläche dieselben Regeln nutzen.
 */
import type { Credentials, LoginMethod, LoginMethodMode, Recipe } from "./contract.ts";

/** Wege, die `login` selbst gehen kann */
export const AUTOMATIC_LOGIN_METHODS = ["password", "email-code", "sms-code"] as const;
/** Fremd-Anmeldung und Passkey: immer im Login-Fenster */
export const WINDOW_LOGIN_METHODS = ["google", "apple", "microsoft", "passkey"] as const;

export interface OfferedLoginMethod {
  method: LoginMethod;
  mode: LoginMethodMode;
}

/**
 * Angebotene Wege in der Reihenfolge des Rezepts. Ohne Angabe zählt ein Rezept mit `login` als Anmeldung mit
 * Passwort; sonst ist die Liste leer (nur Login-Fenster, Wege unbekannt).
 */
export function offeredLoginMethods(recipe: Recipe): OfferedLoginMethod[] {
  if (recipe.kind !== "browser") return [];
  if (recipe.loginMethods)
    return Object.entries(recipe.loginMethods).map(([method, mode]) => ({
      method: method as LoginMethod,
      mode,
    }));
  return typeof recipe.login === "function" ? [{ method: "password", mode: "auto" }] : [];
}

/** Kann sich das Rezept auf mindestens einem Weg selbst anmelden? */
export const canLogInAutomatically = (recipe: Recipe) =>
  offeredLoginMethods(recipe).some((o) => o.mode === "auto");

/** Weg eines Kontos ohne Wahl: automatisch mit Passwort, sonst der erste automatische, sonst der erste Weg */
export function defaultLoginMethod(offered: OfferedLoginMethod[]): OfferedLoginMethod | undefined {
  const automatic = offered.filter((o) => o.mode === "auto");
  return automatic.find((o) => o.method === "password") ?? automatic[0] ?? offered[0];
}

/** Der Weg eines Kontos; `gone`: gewählt, aber das Rezept bietet ihn nicht mehr an */
export type AccountLoginMethod =
  | { mode: "auto"; method: Credentials["method"] }
  | { mode: "window" }
  | { mode: "gone"; method: string };

export function accountLoginMethod(
  recipe: Recipe,
  chosen: string | null | undefined,
): AccountLoginMethod {
  const offered = offeredLoginMethods(recipe);
  const found = chosen ? offered.find((o) => o.method === chosen) : defaultLoginMethod(offered);
  if (chosen && !found) return { mode: "gone", method: chosen };
  return found?.mode === "auto"
    ? { mode: "auto", method: found.method as Credentials["method"] }
    : { mode: "window" };
}

/**
 * Zugangsdaten für den Weg vorhanden? Mit Code reicht der Benutzer. Eine Funktion (Quelle) zählt, geholt wird erst im
 * Schritt Anmelden.
 */
export const hasCredentials = (
  credentials: Pick<Credentials, "username" | "password"> | (() => unknown),
  method: Credentials["method"],
) =>
  typeof credentials === "function" ||
  Boolean(credentials.username && (method !== "password" || credentials.password));
