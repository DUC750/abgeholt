/** Anmeldung eines mit Microsoft verbundenen Kontos, wie sie verschlüsselt im Eintrag der Einstellungen liegt (#85) */
export interface MicrosoftLogin {
  /** Eigene Client-ID; leer heißt die mitgelieferte (MICROSOFT_CLIENT_ID) */
  clientId: string;
  tenant: string;
  refreshToken: string;
  accessToken: string;
  /** Ablauf des Access-Tokens (ISO) */
  accessExpires: string;
  /** Microsoft hat den Refresh-Token abgelehnt: neu verbinden */
  needsReconnect: boolean;
}

export function readMicrosoftLogin(v: Record<string, string>): MicrosoftLogin | undefined {
  if (v.auth !== "microsoft") return undefined;
  return {
    clientId: v.clientId ?? "",
    tenant: v.tenant ?? "",
    refreshToken: v.refreshToken ?? "",
    accessToken: v.accessToken ?? "",
    accessExpires: v.accessExpires ?? "",
    needsReconnect: v.needsReconnect === "1",
  };
}

export const microsoftRecord = (ms: MicrosoftLogin): Record<string, string> => ({
  auth: "microsoft",
  clientId: ms.clientId,
  tenant: ms.tenant,
  refreshToken: ms.refreshToken,
  accessToken: ms.accessToken,
  accessExpires: ms.accessExpires,
  needsReconnect: ms.needsReconnect ? "1" : "",
});

/** Für die Oberfläche: ohne Tokens */
export const publicMicrosoftLogin = ({ clientId, tenant, needsReconnect }: MicrosoftLogin) => ({
  clientId,
  tenant,
  needsReconnect,
});
