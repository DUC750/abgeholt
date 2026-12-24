/**
 * Anmeldung bei Microsoft per Gerätecode (OAuth 2.0 Device Authorization Grant, RFC 8628) mit delegierten Rechten,
 * für Postfach (IMAP) und Versand (SMTP) eines Microsoft-Kontos (#85). Nur die Aufrufe bei Microsoft und die
 * Übersetzung ihrer Fehler; Speichern und Ablauf stehen in service/microsoft.ts. Quellen:
 * learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code (devicecode, token, Fehler beim Warten),
 * learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow#refresh-the-access-token (Refresh),
 * learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes (AADSTS-Codes).
 * Kein Token und kein Gerätecode kommt in eine Fehlermeldung: Meldungen entstehen nur aus `error` und `error_codes`.
 */

/**
 * Client-ID der App von Abgeholt bei Microsoft (Entra ID, öffentlicher Client ohne Secret).
 * PLATZHALTER: Die Speicherstadt registriert die App; bis die ID da ist, bleibt die Konstante leer, und man trägt in
 * den Einstellungen eine eigene Client-ID ein.
 */
export const MICROSOFT_CLIENT_ID = "";

/**
 * Delegierte Rechte je Verbindung: Postfach lesen (IMAP), senden (SMTP), Refresh-Token (offline_access). Ein eigenes
 * Versandkonto ohne Postfach fragt nur nach Senden und Refresh-Token (#170). Scope-Namen:
 * learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth
 */
export const MICROSOFT_SCOPES = {
  mailbox:
    "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access",
  smtp: "https://outlook.office.com/SMTP.Send offline_access",
} as const;

/** Wofür verbunden wird: Postfach für Einmalcodes oder eigenes Versandkonto */
export type MicrosoftTarget = keyof typeof MICROSOFT_SCOPES;

export const DEFAULT_TENANT = "common";

/** Client-ID als GUID; Mandant als GUID, Domain oder common/organizations/consumers (nur Zeichen für einen Pfadteil) */
export const CLIENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TENANT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/;

export interface MicrosoftApp {
  clientId: string;
  tenant: string;
}

export interface DeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export interface Tokens {
  accessToken: string;
  /** Fehlt, wenn Microsoft keinen neuen schickt; dann gilt der bisherige */
  refreshToken?: string;
  expiresIn: number;
}

/** Warum Microsoft ablehnt: für Meldung und Oberfläche */
export type FailureReason =
  | "pending"
  | "slow_down"
  | "declined"
  | "expired"
  | "consent"
  | "client"
  | "revoked"
  | "unreachable"
  | "no_token"
  | "other";

/** `detail`: was Microsoft (oder die Verbindung) wörtlich gemeldet hat; steht in der Meldung hinter dem Satz */
export class MicrosoftError extends Error {
  constructor(
    readonly reason: FailureReason,
    message: string,
    readonly detail?: string,
  ) {
    super(detail ? `${message}: ${detail}` : message);
  }
}

const RECONNECT =
  "Die Verbindung zu Microsoft gilt nicht mehr (abgelaufen oder widerrufen). Verbinde das Konto unter Einstellungen → Abrufen → Postfach erneut";

/** Fehlerantwort von Microsoft in einen Grund und einen verständlichen Satz übersetzen */
function microsoftFailure(body: { error?: unknown; error_codes?: unknown }): MicrosoftError {
  const error = typeof body.error === "string" ? body.error : "";
  const codes = Array.isArray(body.error_codes)
    ? body.error_codes.filter((c) => typeof c === "number")
    : [];
  const has = (...wanted: number[]) => codes.some((c) => wanted.includes(c));
  if (error === "authorization_pending")
    return new MicrosoftError("pending", "Warte auf Bestätigung");
  if (error === "slow_down") return new MicrosoftError("slow_down", "Warte auf Bestätigung");
  // AADSTS65001: keine Zustimmung; 90094/90095: nur ein Administrator darf zustimmen
  if (has(65001, 90094, 90095)) {
    return new MicrosoftError(
      "consent",
      "Microsoft verlangt eine Zustimmung, die fehlt: Bei Konten einer Firma muss oft ein Administrator Abgeholt einmal freigeben. Frag deine IT und verbinde danach erneut",
    );
  }
  if (error === "authorization_declined") {
    return new MicrosoftError("declined", "Die Anmeldung bei Microsoft wurde abgelehnt");
  }
  if (error === "expired_token") {
    return new MicrosoftError("expired", "Der Code ist abgelaufen. Starte das Verbinden neu");
  }
  // AADSTS700016: App unbekannt; 7000218: „Öffentliche Clientflows zulassen“ ist aus; 90002: Mandant unbekannt
  if (
    error === "invalid_client" ||
    error === "unauthorized_client" ||
    has(700016, 7000218, 90002)
  ) {
    return new MicrosoftError(
      "client",
      "Microsoft kennt die Client-ID oder den Mandanten nicht, oder die App erlaubt keinen Gerätecode („Öffentliche Clientflows zulassen“)",
    );
  }
  if (error === "invalid_grant" || error === "interaction_required") {
    return new MicrosoftError("revoked", RECONNECT);
  }
  const code = codes.length > 0 ? ` (AADSTS${codes[0]})` : "";
  return new MicrosoftError(
    "other",
    "Microsoft hat die Anmeldung abgelehnt",
    `${error || "unbekannter Fehler"}${code}`,
  );
}

const endpoint = (tenant: string, path: "devicecode" | "token") =>
  `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/${path}`;

async function post(fetcher: typeof fetch, url: string, form: Record<string, string>) {
  let response: Response;
  try {
    response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new MicrosoftError("unreachable", "Microsoft nicht erreichbar", (error as Error).name);
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw microsoftFailure(body);
  return body;
}

/** Schritt 1: Gerätecode anfordern; den Code (user_code) und den Link zeigt die Oberfläche */
export async function requestDeviceCode(
  fetcher: typeof fetch,
  app: MicrosoftApp,
  target: MicrosoftTarget,
): Promise<DeviceCode> {
  const body = await post(fetcher, endpoint(app.tenant, "devicecode"), {
    client_id: app.clientId,
    scope: MICROSOFT_SCOPES[target],
  });
  return {
    deviceCode: String(body.device_code ?? ""),
    userCode: String(body.user_code ?? ""),
    verificationUri: String(body.verification_uri ?? "https://microsoft.com/devicelogin"),
    expiresIn: Number(body.expires_in ?? 900),
    interval: Number(body.interval ?? 5),
  };
}

function tokens(body: Record<string, unknown>): Tokens {
  if (typeof body.access_token !== "string" || body.access_token === "") {
    throw new MicrosoftError("no_token", "Microsoft hat kein Access-Token geschickt");
  }
  return {
    accessToken: body.access_token,
    refreshToken:
      typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : undefined,
    expiresIn: Number(body.expires_in ?? 0),
  };
}

/** Schritt 2: einmal nachfragen, ob bestätigt ist; wirft MicrosoftError mit Grund „pending“, solange nicht */
export async function pollDeviceCode(fetcher: typeof fetch, app: MicrosoftApp, deviceCode: string) {
  return tokens(
    await post(fetcher, endpoint(app.tenant, "token"), {
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      client_id: app.clientId,
      device_code: deviceCode,
    }),
  );
}

/** Neues Access-Token über den Refresh-Token; ein mitgeschickter neuer Refresh-Token ersetzt den alten */
export async function refreshTokens(
  fetcher: typeof fetch,
  app: MicrosoftApp,
  refreshToken: string,
  target: MicrosoftTarget,
) {
  return tokens(
    await post(fetcher, endpoint(app.tenant, "token"), {
      grant_type: "refresh_token",
      client_id: app.clientId,
      refresh_token: refreshToken,
      scope: MICROSOFT_SCOPES[target],
    }),
  );
}
