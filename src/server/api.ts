/**
 * REST unter /api/v1 mit OpenAPI-Beschreibung (/api/v1/openapi.json). Die eigene UI nutzt dieselbe
 * API. Abgeholt läuft lokal ohne Anmeldung; geschützt wird über die Bindung an 127.0.0.1 und eine
 * Prüfung von Gegenstelle, Host und Origin (localGuard), damit weder ein anderer Rechner noch eine Webseite im Browser
 * die API aufruft.
 */
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { registerAccess } from "./api/access.ts";
import { registerAccounts } from "./api/accounts.ts";
import { registerInvoices } from "./api/invoices.ts";
import { registerRecipes } from "./api/recipes.ts";
import { registerRuns } from "./api/runs.ts";
import { registerSettings } from "./api/settings.ts";
import { registerUpdate } from "./api/update.ts";
import { registerWebhooks } from "./api/webhooks.ts";
import { UnreadableSecretError } from "./secrets.ts";
import { type Service, ServiceError } from "./service.ts";
export function createApi(service: Service) {
  const api = new OpenAPIHono({
    defaultHook: (result, c) => {
      if (!result.success) {
        const message = result.error.issues
          .map((i) => `${i.path.join(".") || "Eingabe"}: ${i.message}`)
          .join("; ");
        return c.json({ error: { code: "validation_failed", message } }, 400);
      }
    },
  });

  api.onError((error, c) => {
    if (error instanceof ServiceError) {
      const code = { 400: "validation_failed", 404: "not_found", 409: "conflict" }[error.status];
      const { message, messageCode, params, detail } = error;
      return c.json({ error: { code, message, messageCode, params, detail } }, error.status);
    }
    if (error instanceof UnreadableSecretError) {
      const { message, messageCode, params } = error;
      return c.json({ error: { code: "conflict", message, messageCode, params } }, 409);
    }
    // Hono wirft eine HTTPException. An Endpunkten mit Body: Content-Type nicht JSON oder fehlend bei gesendetem Body
    // (415), Body kein JSON (400); 400 gilt als invalid_json, solange die API keine Form-Bodies annimmt
    if (error instanceof HTTPException && error.status === 415) {
      const message = "Content-Type muss application/json sein";
      return c.json({ error: { code: "unsupported_media_type", message } }, 415);
    }
    if (error instanceof SyntaxError || (error instanceof HTTPException && error.status === 400)) {
      return c.json({ error: { code: "invalid_json", message: "Kein gültiges JSON" } }, 400);
    }
    console.error(error);
    return c.json({ error: { code: "internal_error", message: "Interner Fehler" } }, 500);
  });

  registerRecipes(api, service);
  registerAccounts(api, service);
  registerRuns(api, service);
  registerInvoices(api, service);
  registerWebhooks(api, service);
  registerSettings(api, service);
  registerUpdate(api, service);
  registerAccess(api, service);

  api.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: {
      title: "Abgeholt",
      version: "1",
      description: "Rechnungen aus Online-Portalen abholen und per Datei-Webhook weitergeben",
    },
  });

  return api;
}

/** Bun.serve gibt sich als `env` mit; in Tests (app.request) gibt es keinen Server */
type PeerEnv = { requestIP?: (request: Request) => { address: string } | null };

const LOOPBACK = /^(::1$|(::ffff:)?127\.)/;

/** Kommt die Verbindung von diesem Rechner? Den Host-Header wählt der Aufrufer, die Gegenstelle nicht. */
function fromThisMachine(c: Context) {
  const env = c.env as PeerEnv | undefined;
  if (!env?.requestIP) return true;
  return LOOPBACK.test(env.requestIP(c.req.raw)?.address ?? "");
}

const withoutBrackets = (host: string) => host.replace(/^\[|\]$/g, "");

/**
 * Die eigene Seite: ein erlaubter Name und derselbe Port wie in der Anfrage. Sonst zählte jede andere Anwendung auf
 * localhost als eigene Seite.
 */
function ownOrigin(origin: string, host: string, allowedHosts: string[]) {
  try {
    const from = new URL(origin);
    // Mit dem Schema des Origin gelesen, damit ein weggelassener Standardport auf beiden Seiten gleich zählt
    const to = new URL(`${from.protocol}//${host}`);
    return allowedHosts.includes(withoutBrackets(from.hostname)) && from.port === to.port;
  } catch {
    return false;
  }
}

/**
 * Nur Aufrufe von diesem Rechner an localhost/127.0.0.1 und, wenn der Browser einen Origin schickt, nur von der
 * eigenen Seite: schützt bei ABGEHOLT_HOST vor anderen Rechnern, dazu vor DNS-Rebinding und fremden Webseiten (CSRF).
 */
export function localGuard(allowedHosts: string[]): MiddlewareHandler {
  return async (c: Context, next) => {
    if (!fromThisMachine(c)) {
      const message = "Ohne API-Token nur von diesem Rechner";
      return c.json({ error: { code: "forbidden", message } }, 403);
    }
    const host = c.req.header("host") ?? "";
    if (!allowedHosts.includes(withoutBrackets(host.replace(/:\d+$/, "")))) {
      return c.json({ error: { code: "forbidden", message: "Host nicht erlaubt" } }, 403);
    }
    const origin = c.req.header("origin");
    if (origin && origin !== "null") {
      if (!ownOrigin(origin, host, allowedHosts)) {
        return c.json({ error: { code: "forbidden", message: "Origin nicht erlaubt" } }, 403);
      }
    } else if (origin === "null" && c.req.method !== "GET") {
      return c.json({ error: { code: "forbidden", message: "Origin nicht erlaubt" } }, 403);
    }
    await next();
  };
}
