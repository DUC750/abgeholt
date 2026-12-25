/**
 * Zugang für KI-Assistenten (MCP) und Programme (REST) mit API-Tokens, wie in Haben: einschaltbar, Tokens mit Rechten,
 * nur einmal im Klartext gezeigt und als SHA-256 gespeichert, dazu ein Protokoll der letzten Aufrufe. Alles liegt
 * verschlüsselt in der Tabelle settings unter „access“. Teil von createService (../service.ts).
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { settings } from "../db/schema.ts";
import { unreadableAsNull } from "../secrets.ts";
import { type Ctx, ServiceError } from "./context.ts";

/**
 * read: Konten, Rechnungen, Zustellungen lesen; fetch: Abrufe starten, Codes beantworten, Zustellungen erneut senden;
 * develop: eigene Rezepte schreiben und testen. Ein Rezept ist Code, der mit den Rechten der App läuft: Dieses
 * Recht gibt also Ausführung auf dem Rechner und ist nie vorausgewählt.
 */
export const TOKEN_SCOPES = ["read", "fetch", "develop"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

const TOKEN_PREFIX = "abg_";
/** So viele Aufrufe merkt sich das Protokoll */
const CALL_LOG_LIMIT = 50;

interface Token {
  id: string;
  name: string;
  /** Die ersten Zeichen zum Wiedererkennen, etwa „abg_x7Kq“ */
  prefix: string;
  hash: string;
  scopes: TokenScope[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface Call {
  at: string;
  tokenId: string;
  /** Werkzeug (MCP) oder Methode und Pfad (REST) */
  action: string;
  ok: boolean;
  ms: number;
}

interface AccessState {
  enabled: boolean;
  tokens: Token[];
  calls: Call[];
  /** Gespeicherter Stand nicht lesbar (secret.key): Zugang aus, Tokens neu anlegen */
  unreadable?: boolean;
}

export interface Access {
  tokenId: string;
  name: string;
  scopes: TokenScope[];
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

async function load(c: Ctx): Promise<AccessState> {
  const row = c.db.select().from(settings).where(eq(settings.key, "access")).get();
  if (!row) return { enabled: false, tokens: [], calls: [] };
  const v = await unreadableAsNull(c.cipher.decrypt(row.valueCiphertext));
  if (!v) return { enabled: false, tokens: [], calls: [], unreadable: true };
  return JSON.parse(v.data ?? "{}") as AccessState;
}

async function save(c: Ctx, { unreadable: _, ...state }: AccessState) {
  const valueCiphertext = await c.cipher.encrypt({ data: JSON.stringify(state) });
  c.db
    .insert(settings)
    .values({ key: "access", valueCiphertext, updatedAt: c.iso() })
    .onConflictDoUpdate({ target: settings.key, set: { valueCiphertext, updatedAt: c.iso() } })
    .run();
}

/**
 * Ändert den Zugang. Alles liegt in einem Eintrag, deshalb laufen alle Änderungen nacheinander und lesen den Stand erst
 * dann: Sonst schriebe etwa das Protokoll eines Aufrufs einen gleichzeitig widerrufenen Token als gültig zurück.
 * `change` gibt den neuen Stand zurück.
 */
function updateAccess(c: Ctx, change: (latest: AccessState) => AccessState): Promise<void> {
  const run = c.state.accessWrites.then(async () => save(c, change(await load(c))));
  c.state.accessWrites = run.catch(() => {});
  return run;
}

const tokenView = ({ hash: _hash, ...t }: Token) => t;

/** Für die Einstellungen: Schalter, Tokens ohne Hash, die letzten Aufrufe mit dem Namen des Tokens */
export async function getAccessSettings(c: Ctx) {
  const z = await load(c);
  const tokenNames = new Map(z.tokens.map((t) => [t.id, t.name]));
  return {
    enabled: z.enabled,
    unreadable: z.unreadable,
    tokens: z.tokens.map(tokenView),
    calls: z.calls.map((call) => ({ ...call, tokenName: tokenNames.get(call.tokenId) ?? null })),
  };
}

export async function setAccessEnabled(c: Ctx, enabled: boolean) {
  await updateAccess(c, (z) => ({ ...z, enabled }));
  return getAccessSettings(c);
}

/** Neues Token; der Klartext steht nur in dieser Antwort */
export async function createAccessToken(c: Ctx, input: { name: string; scopes: TokenScope[] }) {
  const name = input.name.trim();
  if (!name) throw new ServiceError(400, "token_name_missing", "Name fehlt");
  const scopes = TOKEN_SCOPES.filter((s) => input.scopes.includes(s));
  if (scopes.length === 0)
    throw new ServiceError(400, "token_scope_missing", "Mindestens ein Recht wählen");
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const entry: Token = {
    id: crypto.randomUUID(),
    name,
    prefix: token.slice(0, TOKEN_PREFIX.length + 4),
    hash: hash(token),
    scopes,
    createdAt: c.iso(),
    lastUsedAt: null,
    revokedAt: null,
  };
  await updateAccess(c, (z) => ({ ...z, tokens: [...z.tokens, entry] }));
  return { token, ...tokenView(entry) };
}

export async function revokeAccessToken(c: Ctx, id: string) {
  await updateAccess(c, (z) => {
    const t = z.tokens.find((x) => x.id === id);
    if (!t) throw new ServiceError(404, "token_not_found", "Token nicht gefunden");
    t.revokedAt ??= c.iso();
    return z;
  });
}

/**
 * Prüft ein Token aus „Authorization: Bearer …“. Null, wenn der Zugang aus ist, das Token unbekannt oder widerrufen.
 * Vergleicht die Hashes in konstanter Zeit.
 */
export async function authenticate(
  c: Ctx,
  authorization: string | undefined,
): Promise<Access | null> {
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token?.startsWith(TOKEN_PREFIX)) return null;
  const z = await load(c);
  if (!z.enabled) return null;
  const wanted = Buffer.from(hash(token), "hex");
  const t = z.tokens.find(
    (x) => !x.revokedAt && timingSafeEqual(Buffer.from(x.hash, "hex"), wanted),
  );
  return t ? { tokenId: t.id, name: t.name, scopes: t.scopes } : null;
}

/** Ein Aufruf ins Protokoll; vorne die neuesten */
export async function recordCall(c: Ctx, access: Access, action: string, ok: boolean, ms: number) {
  const call: Call = { at: c.iso(), tokenId: access.tokenId, action, ok, ms: Math.round(ms) };
  await updateAccess(c, (z) => {
    const t = z.tokens.find((x) => x.id === access.tokenId);
    if (t) t.lastUsedAt = c.iso();
    return { ...z, calls: [call, ...z.calls].slice(0, CALL_LOG_LIMIT) };
  });
}
