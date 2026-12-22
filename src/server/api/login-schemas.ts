/** Schemas der Anmeldung an Rezept und Konto: Anmeldewege (#143, #144) und Zugangsdaten-Quelle (#65) */
import { z } from "@hono/zod-openapi";
import { AUTOMATIC_LOGIN_METHODS, WINDOW_LOGIN_METHODS } from "../../recipe/login-methods.ts";

export const loginMethod = z.enum([...AUTOMATIC_LOGIN_METHODS, ...WINDOW_LOGIN_METHODS]);

export const recipeLogin = {
  loginMethods: z
    .array(z.object({ method: loginMethod, mode: z.enum(["auto", "window"]) }))
    .describe(
      "Anmeldewege des Portals in der Reihenfolge des Rezepts; auto: Abgeholt meldet sich selbst an, window: nur im Login-Fenster. Leer: Das Rezept nennt keine",
    ),
  defaultLoginMethod: loginMethod
    .nullable()
    .describe("Weg eines Kontos, an dem keiner gewählt ist; null, wenn das Rezept keine nennt"),
};

export const accountLogin = {
  loginMethod: loginMethod
    .optional()
    .describe(
      "Anmeldeweg aus loginMethods des Rezepts. Ohne Wahl gilt password, wenn das Rezept es automatisch kann, sonst der erste automatische Weg",
    ),
  credentialMode: z
    .enum(["stored", "source"])
    .optional()
    .describe(
      "stored: Zugangsdaten verschlüsselt am Konto (wie bisher). source: Vorlage und Verweis, kein Befehl und keine Zugangsdaten am Konto",
    ),
  credentialTemplate: z
    .string()
    .max(100)
    .optional()
    .describe("Kennung einer Vorlage aus GET /credential-sources (nur bei credentialMode source)"),
  credentialRef: z
    .string()
    .max(200)
    .optional()
    .describe(
      "Vom Nutzer bestätigter Verweis für die Vorlage, etwa Domain oder Eintrags-ID; nur Buchstaben, Ziffern und . _ : -, nicht mit -, höchstens 200 Zeichen",
    ),
};

export const accountLoginUpdate = {
  ...accountLogin,
  loginMethod: accountLogin.loginMethod
    .nullable()
    .describe("Wie beim Anlegen; null vergisst die Wahl, dann gilt die Vorgabe des Rezepts"),
};
