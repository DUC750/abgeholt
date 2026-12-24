/** Von den Routen der Einstellungen gemeinsam genutzt (settings.ts, settings-smtp.ts). */
import { z } from "@hono/zod-openapi";
import { CLIENT_ID_PATTERN, TENANT_PATTERN } from "../microsoft.ts";
import { unreadableAsNull } from "../secrets.ts";

export const UNREADABLE =
  "Gespeichert, aber nicht lesbar (secret.key fehlt oder passt nicht): neu hinterlegen";

/** data ist null, wenn nichts gespeichert oder das Gespeicherte nicht lesbar ist; unreadable unterscheidet das */
export const readStored = async <T>(read: Promise<T>) =>
  (await unreadableAsNull(
    read.then((data) => ({ data, unreadable: undefined as true | undefined })),
  )) ?? {
    data: null,
    unreadable: true as const,
  };

/** Verbindung eines mit Microsoft verbundenen Kontos, ohne Tokens */
export const MicrosoftConnection = z.object({
  /** Eigene Client-ID, leer bei der mitgelieferten */
  clientId: z.string(),
  tenant: z.string(),
  /** Microsoft hat die Verbindung abgelehnt (abgelaufen, widerrufen): erneut verbinden */
  needsReconnect: z.boolean(),
});

export const MicrosoftStatus = z
  .object({
    status: z.enum(["idle", "pending", "connected", "declined", "expired", "failed"]),
    /** Code zum Eintippen bei Microsoft und der Link dorthin, solange das Verbinden läuft */
    userCode: z.string().nullable(),
    verificationUri: z.string().nullable(),
    user: z.string().nullable(),
    /** Bei „failed“: consent (Zustimmung fehlt, Administrator fragen), client (App falsch eingerichtet) */
    reason: z.enum(["consent", "client"]).nullable(),
    message: z.string().nullable(),
    /** Bei „failed“: Code der Meldung wie bei den Fehlern (#80) und die rohe Antwort von Microsoft */
    messageCode: z.string().nullable(),
    detail: z.string().nullable(),
  })
  .openapi("MicrosoftStatus");

/** Adresse (Anmeldung an IMAP und SMTP) und App, für Postfach und Versandkonto */
export const microsoftAccount = {
  user: z
    .string()
    .max(320)
    .regex(/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/, "E-Mail-Adresse"),
  /** Eigene App bei Microsoft; leer nimmt die mitgelieferte */
  clientId: z.union([z.literal(""), z.string().regex(CLIENT_ID_PATTERN, "GUID")]).optional(),
  tenant: z.union([z.literal(""), z.string().regex(TENANT_PATTERN, "Mandant")]).optional(),
};

export const DeviceCodeStart = z.object({
  userCode: z.string(),
  verificationUri: z.string(),
  expiresIn: z.number(),
});
