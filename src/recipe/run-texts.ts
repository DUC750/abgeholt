/**
 * Texte, die Abgeholt selbst in einen Abruf schreibt (Schritte, Protokoll, Fehler). Sie stehen neben den
 * Schritten des Rezepts und darum in dessen Sprache: deutsch, wenn sich der Browser des Rezepts deutsch meldet
 * (`-de`, `-at`, `-ch`), sonst englisch (docs/mitwirken.md, „Language“).
 */
import { browserRegion } from "./recipe-path.ts";

const de = {
  checkAccount: "Konto prüfen",
  startBrowser: "Browser starten",
  browserMissing:
    "Kein Browser gefunden: Google Chrome, Microsoft Edge, Brave oder Chromium installieren (nicht als Flatpak oder Snap), oder den Pfad in ABGEHOLT_BROWSER angeben bzw. prüfen",
  checkLogin: "Anmeldung prüfen",
  logIn: "Anmelden",
  listInvoices: "Rechnungen auflisten",
  checkFile: "Datei prüfen",
  unknownStep: "unbekannt",
  secretMissing: (labels: string) => `Geheimnis fehlt: ${labels}`,
  notLoggedInAfterLogin: "Nach dem Login nicht angemeldet",
  notLoggedIn: "Nicht angemeldet: bitte am Konto „Anmelden“ wählen.",
  loginMethodGone: (method: string) =>
    `Das Rezept bietet den gewählten Anmeldeweg „${method}“ nicht mehr an: bitte am Konto unter „Bearbeiten“ neu wählen`,
  sessionNotSaved: (message: string) => `Sitzung nicht gespeichert: ${message}`,
  invoiceWithoutId: "Rechnung ohne id",
  invalidDate: (date: string) => `Datum „${date}“ ist nicht JJJJ-MM-TT`,
  found: (count: number) => `${count} ${count === 1 ? "Rechnung" : "Rechnungen"} gefunden`,
  notPdfOrXml: "Download ist weder PDF noch XML",
  aborted: "abgebrochen",
  noOneToAnswer: (label: string) => `Eingabe nötig („${label}“), aber niemand kann antworten`,
  noAnswer: (label: string) => `Eingabe nötig: keine Antwort auf „${label}“ in 10 Minuten`,
  noTotpSecret: "Kein TOTP-Geheimnis am Konto hinterlegt",
  totpNotBase32: "TOTP-Geheimnis ist kein Base32",
  mailCodeRead: "Code aus dem Postfach gelesen",
  mailbox: (message: string) => `Postfach: ${message}`,
};

export type RunTexts = typeof de;

const en: RunTexts = {
  checkAccount: "Check account",
  startBrowser: "Start browser",
  browserMissing:
    "No browser found: install Google Chrome, Microsoft Edge, Brave or Chromium (not as a Flatpak or Snap), or set or check the path in ABGEHOLT_BROWSER",
  checkLogin: "Check login",
  logIn: "Log in",
  listInvoices: "List invoices",
  checkFile: "Check file",
  unknownStep: "unknown",
  secretMissing: (labels) => `Secret missing: ${labels}`,
  notLoggedInAfterLogin: "Not logged in after the login",
  notLoggedIn: "Not logged in: please choose “Log in” on the account.",
  loginMethodGone: (method) =>
    `The recipe no longer offers the chosen sign-in method “${method}”: please choose again under “Edit” on the account`,
  sessionNotSaved: (message) => `Session not saved: ${message}`,
  invoiceWithoutId: "Invoice without id",
  invalidDate: (date) => `Date “${date}” is not YYYY-MM-DD`,
  found: (count) => `${count} ${count === 1 ? "invoice" : "invoices"} found`,
  notPdfOrXml: "Download is neither PDF nor XML",
  aborted: "aborted",
  noOneToAnswer: (label) => `Input needed (“${label}”), but no one can answer`,
  noAnswer: (label) => `Input needed: no answer to “${label}” within 10 minutes`,
  noTotpSecret: "No TOTP secret stored on the account",
  totpNotBase32: "TOTP secret is not Base32",
  mailCodeRead: "Code read from the mailbox",
  mailbox: (message) => `Mailbox: ${message}`,
};

/** Die Texte für ein Rezept, aus der Sprache, mit der sich sein Browser meldet */
export function runTexts(recipeId: string): RunTexts {
  return browserRegion(recipeId).locale?.startsWith("de-") ? de : en;
}
