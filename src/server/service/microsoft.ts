/**
 * „Mit Microsoft verbinden“ (#85): der Gerätecode-Ablauf im Hintergrund und das Access-Token, für das Postfach
 * (`mailbox`, auch zum Versand) und ein eigenes Versandkonto (`smtp`, #170). Beide sind unabhängig voneinander. Der Gerätecode und die Tokens bleiben auf dem Server; die Oberfläche sieht nur den Code zum Eintippen, den
 * Link und den Stand. Teil von createService (../service.ts).
 */

import { mailPresets, microsoftSmtpServer } from "../mail.ts";
import {
  DEFAULT_TENANT,
  type DeviceCode,
  type FailureReason,
  MICROSOFT_CLIENT_ID,
  type MicrosoftApp,
  MicrosoftError,
  type MicrosoftTarget,
  pollDeviceCode,
  refreshTokens,
  requestDeviceCode,
  type Tokens,
} from "../microsoft.ts";
import { type Ctx, ServiceError } from "./context.ts";
import type { ServiceErrorCode } from "./error-codes.ts";
import { updateMailSettings } from "./mail-store.ts";
import type { MicrosoftLogin } from "./microsoft-login.ts";
import { checkedSender, updateSmtpSettings } from "./smtp-store.ts";

/** Stand des Verbindens für die Oberfläche */
export type MicrosoftStatus = "idle" | "pending" | "connected" | "declined" | "expired" | "failed";

export interface MicrosoftFlow {
  target: MicrosoftTarget;
  status: MicrosoftStatus;
  userCode: string;
  verificationUri: string;
  user: string;
  /** Bei „failed“: consent (Zustimmung fehlt), client (App falsch eingerichtet) oder null */
  reason: "consent" | "client" | null;
  message: string | null;
  /** Bei „failed“: Code der Meldung (#80), die Oberfläche übersetzt ihn; `detail` ist Microsofts Antwort */
  messageCode: ServiceErrorCode | null;
  detail: string | null;
  cancelled: boolean;
  /** Stand von c.state.mailSaves beim Start; nur für saveConnection, geht nicht nach außen */
  savesAtStart: number;
  /** Nur Versandkonto: eingegebener Standard-Absender; ohne Angabe bleibt der gespeicherte */
  from?: string;
}

export interface MicrosoftInput {
  user: string;
  folder?: string;
  clientId?: string;
  tenant?: string;
  /** Nur Versandkonto: Standard-Absender (#131); leer entfernt ihn */
  from?: string;
}

/** Code der Meldung je Grund (#80); was Microsoft sonst ablehnt, ist „microsoft_refused“ mit der Antwort dahinter */
const ERROR_CODES: Partial<Record<FailureReason, ServiceErrorCode>> = {
  revoked: "microsoft_reconnect",
  consent: "microsoft_consent_missing",
  client: "microsoft_app_unknown",
  unreachable: "microsoft_unreachable",
  no_token: "microsoft_no_token",
};

/** Fehler beim Gerätecode oder bei der Erneuerung als Meldung mit Code */
function microsoftServiceError(error: unknown, target: MicrosoftTarget): ServiceError {
  if (!(error instanceof MicrosoftError)) {
    const detail = error instanceof Error ? error.message : String(error);
    return new ServiceError(
      400,
      "microsoft_refused",
      `Microsoft hat die Anmeldung abgelehnt: ${detail}`,
      {
        detail,
      },
    );
  }
  // Die Meldung zu „erneut verbinden“ nennt, wo: beim Versandkonto unter Weitergabe statt beim Postfach
  if (error.reason === "revoked" && target === "smtp") {
    return new ServiceError(
      400,
      "microsoft_smtp_reconnect",
      "Die Verbindung zu Microsoft gilt nicht mehr (abgelaufen oder widerrufen). Verbinde das Konto unter Einstellungen → Weitergabe → Versand per E-Mail erneut",
    );
  }
  return new ServiceError(400, ERROR_CODES[error.reason] ?? "microsoft_refused", error.message, {
    ...(error.detail ? { detail: error.detail } : {}),
  });
}

/** So lange vor dem Ablauf holt Abgeholt ein neues Access-Token (ein Abruf wartet bis zu einigen Minuten auf Codes) */
const RENEW_BEFORE_MS = 5 * 60_000;

const fetcher = (c: Ctx) => c.options.fetch ?? fetch;
const expiresAt = (c: Ctx, tokens: Tokens) =>
  new Date(c.now().getTime() + tokens.expiresIn * 1000).toISOString();

/** Startet das Verbinden: Gerätecode bei Microsoft holen, im Hintergrund auf die Bestätigung warten */
export async function startMicrosoft(
  c: Ctx,
  input: MicrosoftInput,
  target: MicrosoftTarget = "mailbox",
) {
  const app: MicrosoftApp = {
    clientId: input.clientId?.trim() || MICROSOFT_CLIENT_ID,
    tenant: input.tenant?.trim() || DEFAULT_TENANT,
  };
  if (!app.clientId) {
    throw new ServiceError(
      400,
      "microsoft_client_id_missing",
      "Abgeholt bringt noch keine Client-ID für Microsoft mit: Trag unter „Eigene App bei Microsoft“ die Client-ID deiner App ein",
    );
  }
  // Vor dem Gerätecode geprüft, damit sich niemand erst bei Microsoft anmeldet und dann nichts gespeichert wird
  const from = input.from === undefined ? undefined : checkedSender(input.from);
  cancelMicrosoft(c, target);
  const slot = c.state.microsoft[target];
  // Vor dem Warten auf Microsoft gemerkt: Entfernen oder Speichern eines anderen Zugangs bricht auch diesen Start ab
  const generation = slot.generation;
  const savesAtStart = c.state.mailSaves;
  let code: DeviceCode;
  try {
    code = await requestDeviceCode(fetcher(c), app, target);
  } catch (error) {
    throw microsoftServiceError(error, target);
  }
  const flow: MicrosoftFlow = {
    target,
    status: "pending",
    userCode: code.userCode,
    verificationUri: code.verificationUri,
    user: input.user.trim(),
    reason: null,
    message: null,
    messageCode: null,
    detail: null,
    cancelled: generation !== slot.generation,
    savesAtStart,
    from,
  };
  // Abgebrochen, während der Gerätecode geholt wurde: nicht warten, der Stand bleibt „idle“
  if (!flow.cancelled) {
    slot.flow = flow;
    const save = target === "mailbox" ? saveMailbox : saveSender;
    void waitForConfirmation(c, flow, app, code, (tokens) => save(c, flow, input, app, tokens));
  }
  return {
    userCode: code.userCode,
    verificationUri: code.verificationUri,
    expiresIn: code.expiresIn,
  };
}

/** Fragt im Takt von Microsoft nach, bis bestätigt, abgelehnt, abgelaufen oder abgebrochen ist */
async function waitForConfirmation(
  c: Ctx,
  flow: MicrosoftFlow,
  app: MicrosoftApp,
  code: DeviceCode,
  save: (tokens: Tokens) => Promise<void>,
) {
  let interval = Math.max(0, code.interval);
  // Echte Uhr, nicht c.now: Tests halten c.now fest
  const deadline = Date.now() + code.expiresIn * 1000;
  while (!flow.cancelled) {
    await new Promise((r) => setTimeout(r, interval * 1000));
    if (flow.cancelled) return;
    if (Date.now() > deadline) {
      Object.assign(flow, { status: "expired", message: "Der Code ist abgelaufen" });
      return;
    }
    try {
      const tokens = await pollDeviceCode(fetcher(c), app, code.deviceCode);
      if (flow.cancelled) return;
      await save(tokens);
      flow.status = "connected";
      return;
    } catch (error) {
      if (flow.cancelled) return;
      if (error instanceof MicrosoftError && error.reason === "pending") continue;
      if (error instanceof MicrosoftError && error.reason === "slow_down") {
        // RFC 8628, Abschnitt 3.5: bei slow_down das Intervall um 5 Sekunden verlängern
        interval += 5;
        continue;
      }
      finishFailed(flow, error);
      return;
    }
  }
}

function finishFailed(flow: MicrosoftFlow, error: unknown) {
  const reason = error instanceof MicrosoftError ? error.reason : "other";
  flow.message = (error as Error).message;
  // Beim Versandkonto nennt „erneut verbinden“ die Weitergabe, nicht das Postfach
  if (reason === "revoked" && flow.target === "smtp") {
    const coded = microsoftServiceError(error, flow.target);
    flow.status = "failed";
    flow.message = coded.message;
    flow.messageCode = coded.messageCode ?? null;
  } else if (reason === "declined" || reason === "expired") flow.status = reason;
  else {
    flow.status = "failed";
    flow.reason = reason === "consent" || reason === "client" ? reason : null;
    flow.messageCode = ERROR_CODES[reason] ?? "microsoft_refused";
    flow.detail =
      error instanceof MicrosoftError ? (error.detail ?? null) : (error as Error).message;
  }
}

const loginFrom = (
  c: Ctx,
  input: MicrosoftInput,
  app: MicrosoftApp,
  tokens: Tokens,
): MicrosoftLogin => ({
  clientId: input.clientId?.trim() ?? "",
  tenant: app.tenant,
  refreshToken: tokens.refreshToken ?? "",
  accessToken: tokens.accessToken,
  accessExpires: expiresAt(c, tokens),
  needsReconnect: false,
});

/** Das verbundene Konto als eigenes Versandkonto speichern; ein früherer Zugang zum Senden wird ersetzt */
async function saveSender(
  c: Ctx,
  flow: MicrosoftFlow,
  input: MicrosoftInput,
  app: MicrosoftApp,
  tokens: Tokens,
) {
  const user = input.user.trim();
  await updateSmtpSettings(c, (current) =>
    flow.cancelled
      ? null
      : {
          source: "own",
          ...microsoftSmtpServer(user),
          user,
          password: "",
          // Gilt für alle E-Mail-Ziele, nicht für ein Konto: ohne Angabe bleibt er beim Wechsel
          from: flow.from ?? current?.from ?? "",
          mailboxHost: "",
          microsoft: loginFrom(c, input, app, tokens),
        },
  );
}

/** Das verbundene Konto als Postfach speichern; ein früheres Postfach (auch mit Passwort) wird ersetzt */
async function saveMailbox(
  c: Ctx,
  flow: MicrosoftFlow,
  input: MicrosoftInput,
  app: MicrosoftApp,
  tokens: Tokens,
) {
  // Abgebrochen (auch durch „Postfach entfernen“): nichts speichern
  await updateMailSettings(c, (current) =>
    flow.cancelled
      ? null
      : {
          host: mailPresets.microsoft.host,
          port: mailPresets.microsoft.port,
          user: input.user.trim(),
          password: "",
          // Der Ordner aus dem Formular, außer jemand hat seit dem Start gespeichert (auch A→B→A): dann der gespeicherte
          folder:
            current?.microsoft && c.state.mailSaves !== flow.savesAtStart
              ? current.folder
              : input.folder?.trim() || current?.folder || "INBOX",
          microsoft: loginFrom(c, input, app, tokens),
        },
  );
}

export function getMicrosoftStatus(c: Ctx, target: MicrosoftTarget = "mailbox") {
  const { flow } = c.state.microsoft[target];
  if (!flow) {
    return {
      status: "idle" as const,
      userCode: null,
      verificationUri: null,
      user: null,
      reason: null,
      message: null,
      messageCode: null,
      detail: null,
    };
  }
  const { status, userCode, verificationUri, user, reason, message, messageCode, detail } = flow;
  return { status, userCode, verificationUri, user, reason, message, messageCode, detail };
}

/** Bricht ein laufendes Verbinden ab; danach fragt Abgeholt Microsoft nicht mehr */
export function cancelMicrosoft(c: Ctx, target: MicrosoftTarget = "mailbox") {
  const slot = c.state.microsoft[target];
  slot.generation += 1;
  if (slot.flow) slot.flow.cancelled = true;
  slot.flow = null;
}

/**
 * Access-Token eines verbundenen Kontos, bei Bedarf über den Refresh-Token erneuert. Lehnt Microsoft den Refresh-Token
 * ab (abgelaufen, widerrufen, Zustimmung entzogen), merkt sich Abgeholt das, damit die Oberfläche „erneut verbinden“
 * anbietet, und wirft eine verständliche Meldung.
 */
export async function microsoftAccessToken(
  c: Ctx,
  target: MicrosoftTarget,
  ms: MicrosoftLogin | undefined,
): Promise<string> {
  if (!ms)
    throw new ServiceError(
      400,
      "microsoft_not_connected",
      "Das Postfach ist nicht mit Microsoft verbunden",
    );
  if (ms.accessToken && Date.parse(ms.accessExpires) - RENEW_BEFORE_MS > c.now().getTime()) {
    return ms.accessToken;
  }
  // Mehrere gleichzeitige Nutzer (Abruf, Zustellung, Test) teilen sich eine Erneuerung, aber nur für dieselbe
  // Verbindung (derselbe Refresh-Token): nach einem neuen Verbinden bekommt niemand das Token der alten
  const slot = c.state.microsoft[target];
  if (slot.refreshing?.refreshToken === ms.refreshToken) return slot.refreshing.done;
  const done = renew(c, target, ms).finally(() => {
    if (slot.refreshing?.done === done) slot.refreshing = null;
  });
  slot.refreshing = { refreshToken: ms.refreshToken, done };
  return done;
}

async function renew(c: Ctx, target: MicrosoftTarget, ms: MicrosoftLogin) {
  const app = { clientId: ms.clientId || MICROSOFT_CLIENT_ID, tenant: ms.tenant || DEFAULT_TENANT };
  let tokens: Tokens;
  try {
    tokens = await refreshTokens(fetcher(c), app, ms.refreshToken, target);
  } catch (error) {
    if (
      error instanceof MicrosoftError &&
      ["revoked", "consent", "client"].includes(error.reason)
    ) {
      await updateLogin(c, target, ms.refreshToken, { needsReconnect: true });
    }
    throw microsoftServiceError(error, target);
  }
  await updateLogin(c, target, ms.refreshToken, {
    accessToken: tokens.accessToken,
    // Ein neuer Refresh-Token ersetzt den alten; ohne neuen bleibt der bisherige
    ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
    accessExpires: expiresAt(c, tokens),
    needsReconnect: false,
  });
  return tokens.accessToken;
}

/**
 * Ändert die Anmeldung im gerade gespeicherten Zugang (frisch gelesen, damit eine Änderung am Ordner bleibt), aber
 * nur, wenn es noch die Verbindung ist, für die die Erneuerung lief (`refreshToken`): Wurde das Konto inzwischen neu
 * verbunden oder entfernt, schreibt eine ältere Erneuerung nichts.
 */
async function updateLogin(
  c: Ctx,
  target: MicrosoftTarget,
  refreshToken: string,
  patch: Partial<MicrosoftLogin>,
) {
  const apply = <T extends { microsoft?: MicrosoftLogin }>(latest: T | null): T | null =>
    latest?.microsoft?.refreshToken === refreshToken
      ? { ...latest, microsoft: { ...latest.microsoft, ...patch } }
      : null;
  await (target === "mailbox" ? updateMailSettings(c, apply) : updateSmtpSettings(c, apply));
}
