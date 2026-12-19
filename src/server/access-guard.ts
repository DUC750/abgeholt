/**
 * Anfragen mit „Authorization: Bearer …“ von KI-Assistenten (MCP) und Programmen (REST), wie in Haben: Sie brauchen ein
 * gültiges API-Token bei eingeschaltetem Zugang, sonst 401; die Prüfung von Host und Origin (localGuard) entfällt
 * für sie. Ein Token darf auf der REST-API nur, was seine Rechte erlauben: read (GET, ohne Einstellungen) und
 * fetch (Abrufe starten, Codes beantworten, Zustellungen erneut senden). Konten, Ziele und den Zugang selbst
 * verwaltet nur die Oberfläche.
 */
import type { Context, MiddlewareHandler } from "hono";
import { handleMcpRequest } from "./mcp/server.ts";
import type { Service, TokenScope } from "./service.ts";

const RUN_PATHS = [
  /^\/api\/v1\/accounts\/[^/]+\/runs$/,
  /^\/api\/v1\/runs\/all$/,
  /^\/api\/v1\/runs\/[^/]+\/answer$/,
  /^\/api\/v1\/deliveries\/[^/]+\/retry$/,
];

/** Das Recht, das eine REST-Anfrage braucht; null: mit einem Token gar nicht */
export function requiredScope(method: string, path: string): TokenScope | null {
  if (!path.startsWith("/api/v1/") || path.startsWith("/api/v1/settings")) return null;
  // Einreichen als Pull Request nur aus der Oberfläche; der Stand enthält den Code für GitHub
  if (/^\/api\/v1\/recipes\/[^/]+\/submission$/.test(path)) return null;
  if (method === "GET") return "read";
  if (method === "POST" && RUN_PATHS.some((r) => r.test(path))) return "fetch";
  return null;
}

const deny = (c: Context, status: 401 | 403, message: string) =>
  c.json({ error: { code: status === 401 ? "unauthorized" : "forbidden", message } }, status, {
    "WWW-Authenticate": 'Bearer realm="abgeholt"',
  });

export function accessGuard(service: Service, localGuard: MiddlewareHandler): MiddlewareHandler {
  return async (c, next) => {
    // Derselbe (dekodierte) Pfad, nach dem Hono routet; der rohe Pfad aus c.req.url ließe sich prozentkodiert an
    // der Rechteprüfung vorbeiführen (GHSA-cjhc-v3hv-rm57)
    const path = c.req.path;
    if (path === "/api/mcp") return handleMcpRequest(service, c.req.raw);
    const authorization = c.req.header("authorization");
    if (!authorization) return localGuard(c, next);
    const access = await service.authenticate(authorization);
    if (!access) return deny(c, 401, "API-Token ungültig oder Zugang ausgeschaltet");
    const scope = requiredScope(c.req.method, path);
    if (!scope || !access.scopes.includes(scope)) {
      return deny(
        c,
        403,
        scope ? `Das Token hat das Recht „${scope}“ nicht` : "Mit einem Token nicht erlaubt",
      );
    }
    const started = performance.now();
    await next();
    await service
      .recordCall(
        access,
        `${c.req.method} ${path}`,
        c.res.status < 400,
        performance.now() - started,
      )
      .catch((error: unknown) => console.error(error));
  };
}
