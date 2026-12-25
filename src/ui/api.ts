/** Aufrufe der eigenen REST-API; die Typen kommen aus dem Server, damit beide Seiten passen. */
import type { Service } from "../server/service.ts";
import { type ErrorText, ServerUnreachableError } from "./errors.ts";
import { getLocale } from "./paraglide/runtime.js";
import type { TargetTemplate } from "./target-template.ts";

export type Recipe = ReturnType<Service["listRecipes"]>[number];
export type Account = Awaited<ReturnType<Service["listAccounts"]>>[number];
export type CredentialSource = ReturnType<Service["listCredentialSources"]>[number];
export type Run = ReturnType<Service["getRun"]>;
export type Invoice = ReturnType<Service["getInvoice"]>;
export type InvoiceList = ReturnType<Service["listInvoices"]>;
/** Filter der Rechnungsliste; leere Werte lässt man weg */
export type InvoiceFilter = Partial<
  Record<"accountId" | "documentKind" | "from" | "to" | "q", string>
>;
export type Webhook = Awaited<ReturnType<Service["listWebhooks"]>>[number];
export type WebhookTarget = Extract<Webhook, { kind: "webhook" }>;
export type EmailTarget = Extract<Webhook, { kind: "email" }>;
export type Delivery = ReturnType<Service["listDeliveries"]>[number];

export type AccessSettings = Awaited<ReturnType<Service["getAccessSettings"]>>;
export type AccessToken = AccessSettings["tokens"][number];
export type TokenScope = AccessToken["scopes"][number];

export type Schedule = Awaited<ReturnType<Service["getSchedule"]>>;
export type RecipeTest = Awaited<ReturnType<Service["testRecipe"]>>;
export type RecipeSubmission = Awaited<ReturnType<Service["getSubmission"]>>;
export type UpdateStatus = Awaited<ReturnType<Service["getUpdateStatus"]>>;
export type WindowSettings = Awaited<ReturnType<Service["getWindowSettings"]>>;

export type MailSettings = NonNullable<Awaited<ReturnType<Service["getMailSettings"]>>>;
export type SmtpSettings = NonNullable<Awaited<ReturnType<Service["getSmtpSettings"]>>>;
/** Stand von „Mit Microsoft verbinden“ (#85) */
export type MicrosoftStatus = ReturnType<Service["getMicrosoftStatus"]>;
/** Vorlage eines Anbieters: Server zum Abholen der Codes (IMAP) und zum Senden (SMTP) */
export type MailPreset = { host: string; port: number; smtp: { host: string; port: number } };

/** Fehler einer Antwort der API; Code, Werte und rohe Antwort übersetzt errorText (errors.ts) */
class ApiError extends Error {
  constructor(body: { message: string } & ErrorText) {
    super(body.message);
    Object.assign(this, body);
  }
}

/** Die Demo (Build mit VITE_DEMO=1) beantwortet die Aufrufe im Browser; main.tsx lädt sie vor dem Start */
type Demo = typeof import("./demo/api.ts");
let demo: Demo | null = null;
export const startDemo = (mod: Demo) => {
  demo = mod;
};
export const isDemo = () => demo !== null;

async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  if (demo) return demo.demoResponse<T>(method, path, body);
  const response = await request(`/api/v1${path}`, {
    method,
    signal,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  if (!response.ok) throw await apiError(response);
  return (await response.json().catch(() => null)) as T;
}

async function apiError(response: Response) {
  const data = (await response.json().catch(() => null)) as {
    error?: { message: string } & ErrorText;
  } | null;
  return new ApiError({
    ...data?.error,
    message: data?.error?.message ?? `HTTP ${response.status}`,
  });
}

/** fetch, das einen nicht erreichbaren Server als solchen meldet */
const request = (url: string, init?: RequestInit) =>
  fetch(url, init).catch((caught: unknown) => {
    // Alle Browser werfen bei einem Netzwerkfehler einen TypeError (nur der Text unterscheidet sich)
    throw caught instanceof TypeError ? new ServerUnreachableError(caught) : caught;
  });

/** So viele Rechnungen lädt die Oberfläche auf einmal, die neuesten, die zum Filter passen */
const INVOICE_LIMIT = 500;

/** So viele Zustellungen je Stand lädt die Seite Weitergabe */
export const DELIVERY_LIMIT = 200;

export const api = {
  recipes: () =>
    call<{ data: Recipe[]; errors: { id: string; message: string }[] }>("GET", "/recipes"),
  recipeSource: (id: string) =>
    call<{ id: string; origin: "builtin" | "own"; source: string; readme: string | null }>(
      "GET",
      `/recipes/${encodeURIComponent(id)}/source`,
    ),
  testRecipe: (id: string) =>
    call<RecipeTest>("POST", `/recipes/${encodeURIComponent(id)}/test`, {}),
  submission: (id: string) =>
    call<RecipeSubmission>("GET", `/recipes/${encodeURIComponent(id)}/submission`),
  startSubmission: (id: string, findingsReviewed: boolean) =>
    call<RecipeSubmission>("POST", `/recipes/${encodeURIComponent(id)}/submission`, {
      findingsReviewed,
    }),
  deleteRecipe: (id: string) => call<void>("DELETE", `/recipes/${encodeURIComponent(id)}`),
  accounts: () => call<{ data: Account[] }>("GET", "/accounts").then((r) => r.data),
  credentialSources: () =>
    call<{ data: CredentialSource[] }>("GET", "/credential-sources").then((r) => r.data),
  createAccount: (body: unknown) => call<Account>("POST", "/accounts", body),
  updateAccount: (id: string, body: unknown) => call<Account>("PATCH", `/accounts/${id}`, body),
  deleteAccount: (id: string) => call<void>("DELETE", `/accounts/${id}`),
  startLogin: (id: string) => call<Account>("POST", `/accounts/${id}/login`),
  forgetSession: (id: string) => call<Account>("DELETE", `/accounts/${id}/session`),
  /** Frage eines neuen Kontos beantworten (#84) */
  releaseAccount: (id: string, send: boolean) =>
    call<ReturnType<Service["releaseAccount"]>>("POST", `/accounts/${id}/release`, { send }),
  answer: (runId: string, promptId: string, code: string) =>
    call<Run>("POST", `/runs/${runId}/answer`, { promptId, code }),
  startAll: () => call<{ queued: number }>("POST", "/runs/all"),
  overview: () =>
    call<{ accountsNeedingAttention: number; failedDeliveries: number; fetchingAll: boolean }>(
      "GET",
      "/overview",
    ),
  startRun: (accountId: string, since?: string) =>
    call<Run>("POST", `/accounts/${accountId}/runs`, since ? { since } : {}),
  runs: (accountId: string) =>
    call<{ data: Run[] }>("GET", `/runs?accountId=${encodeURIComponent(accountId)}&limit=20`).then(
      (r) => r.data,
    ),
  invoices: (filter: InvoiceFilter) =>
    call<InvoiceList>(
      "GET",
      `/invoices?${new URLSearchParams({ limit: String(INVOICE_LIMIT), ...filter })}`,
    ),
  webhooks: () =>
    call<{ data: Webhook[]; placeholders: Record<string, string> }>("GET", "/webhooks"),
  targetTemplates: () => call<{ data: TargetTemplate[] }>("GET", "/target-templates"),
  createWebhook: (body: unknown) => call<Webhook>("POST", "/webhooks", body),
  updateWebhook: (id: string, body: unknown) => call<Webhook>("PATCH", `/webhooks/${id}`, body),
  deleteWebhook: (id: string) => call<void>("DELETE", `/webhooks/${id}`),
  setWebhookAccount: (
    id: string,
    accountId: string,
    body: { selected: boolean; discardOpen?: boolean },
  ) => call<Webhook>("PUT", `/webhooks/${id}/accounts/${accountId}`, body),
  countExisting: (id: string) => call<{ count: number }>("GET", `/webhooks/${id}/send-existing`),
  sendExisting: (id: string) => call<{ queued: number }>("POST", `/webhooks/${id}/send-existing`),
  mailSettings: () =>
    call<{
      data: MailSettings | null;
      unreadable?: boolean;
      presets: Record<string, MailPreset>;
      microsoft: { builtInClientId: boolean };
    }>("GET", "/settings/mail"),
  saveMailSettings: (body: unknown) => call<MailSettings>("PUT", "/settings/mail", body),
  deleteMailSettings: () => call<void>("DELETE", "/settings/mail"),
  testMail: () => call<{ messages: number }>("POST", "/settings/mail/test"),
  startMicrosoft: (body: unknown) =>
    call<{ userCode: string; verificationUri: string; expiresIn: number }>(
      "POST",
      "/settings/mail/microsoft",
      body,
    ),
  microsoftStatus: (signal?: AbortSignal) =>
    call<MicrosoftStatus>("GET", "/settings/mail/microsoft", undefined, signal),
  cancelMicrosoft: () => call<void>("DELETE", "/settings/mail/microsoft"),
  startSenderMicrosoft: (body: unknown) =>
    call<{ userCode: string; verificationUri: string; expiresIn: number }>(
      "POST",
      "/settings/smtp/microsoft",
      body,
    ),
  senderMicrosoftStatus: (signal?: AbortSignal) =>
    call<MicrosoftStatus>("GET", "/settings/smtp/microsoft", undefined, signal),
  cancelSenderMicrosoft: () => call<void>("DELETE", "/settings/smtp/microsoft"),
  smtpState: () =>
    call<{ data: SmtpSettings | null; unreadable?: boolean }>("GET", "/settings/smtp"),
  smtpSettings: () => api.smtpState().then((r) => r.data),
  saveSmtpSettings: (body: unknown) => call<SmtpSettings>("PUT", "/settings/smtp", body),
  saveSmtpSender: (from: string) => call<SmtpSettings>("PATCH", "/settings/smtp", { from }),
  deleteSmtpSettings: () => call<void>("DELETE", "/settings/smtp"),
  testSmtp: () => call<{ to: string }>("POST", "/settings/smtp/test"),
  windowSettings: () => call<WindowSettings>("GET", "/settings/window"),
  saveWindowSettings: (open: WindowSettings["open"]) =>
    call<WindowSettings>("PUT", "/settings/window", { open }),
  updateStatus: () => call<UpdateStatus>("GET", "/settings/update"),
  saveUpdateSettings: (enabled: boolean) =>
    call<UpdateStatus>("PUT", "/settings/update", { enabled }),
  schedule: () => call<Schedule>("GET", "/settings/schedule"),
  saveSchedule: (enabled: boolean, time: string) =>
    call<Schedule>("PUT", "/settings/schedule", { enabled, time }),
  access: () => call<AccessSettings>("GET", "/settings/access"),
  setAccess: (enabled: boolean) => call<AccessSettings>("PUT", "/settings/access", { enabled }),
  createToken: (name: string, scopes: TokenScope[]) =>
    call<AccessToken & { token: string }>("POST", "/settings/access/tokens", { name, scopes }),
  revokeToken: (id: string) => call<void>("DELETE", `/settings/access/tokens/${id}`),
  /** Je Stand einzeln: So fehlt keine offene Zustellung, wenn danach viele andere angekommen sind */
  deliveries: async (): Promise<Record<Delivery["status"], Delivery[]>> => {
    const [failed, pending, sent] = await Promise.all(
      (["failed", "pending", "sent"] as const).map((status) =>
        call<{ data: Delivery[] }>("GET", `/deliveries?status=${status}&limit=${DELIVERY_LIMIT}`),
      ),
    );
    return {
      failed: failed?.data ?? [],
      pending: pending?.data ?? [],
      sent: sent?.data ?? [],
    };
  },
  retryDelivery: (id: string) => call<Delivery>("POST", `/deliveries/${id}/retry`),
};

export const fileUrl = (invoiceId: string, download = false) =>
  demo
    ? demo.demoFileUrl(invoiceId)
    : `/api/v1/invoices/${invoiceId}/file${download ? "?download=1" : ""}`;

/**
 * Rechnung herunterladen, ohne sichtbaren Link: im App-Fenster zeigt Chrome sonst beim Überfahren unten links die
 * Adresse (localhost:4317/…). Der Server schickt das PDF als Anhang mit Dateinamen.
 */
export function downloadInvoice(invoiceId: string) {
  const a = document.createElement("a");
  a.href = fileUrl(invoiceId, true);
  if (demo) a.download = `${invoiceId}.pdf`;
  a.click();
}

/** Die zum Filter passenden Rechnungen als ZIP mit CSV in der Sprache der Oberfläche; in der Demo gibt es das nicht */
export async function downloadExport(filter: InvoiceFilter) {
  const url = `/api/v1/invoices/export?${new URLSearchParams({ ...filter, language: getLocale() })}`;
  // Erst anfragen: Eine Absage soll als Text erscheinen, nicht als JSON an Stelle der App
  const response = await request(url);
  if (!response.ok) throw await apiError(response);
  await response.body?.cancel();
  const a = document.createElement("a");
  a.href = url;
  a.click();
}

/** Sprache der Oberfläche als Locale für Datum und Betrag */
const intl = () => (getLocale() === "en" ? "en-GB" : "de-DE");

/** Ein Datumsformat überall: 01.12.2026, auf Englisch 1 Dec 2026 (eindeutig, anders als 01/12/2026) */
const dateFormat = (): Intl.DateTimeFormatOptions =>
  getLocale() === "en"
    ? { day: "numeric", month: "short", year: "numeric" }
    : { day: "2-digit", month: "2-digit", year: "numeric" };

export const formatMoney = (cents: number | null, currency: string | null) =>
  cents === null
    ? ""
    : new Intl.NumberFormat(intl(), { style: "currency", currency: currency ?? "EUR" }).format(
        cents / 100,
      );

export const formatDate = (iso: string | null) =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(intl(), dateFormat())
    : "";

export const formatDateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(intl(), {
        ...dateFormat(),
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

/** Monat einer Rechnung als Schlüssel (2026-11) und lesbar (November 2026) */
export const formatMonth = (iso: string) =>
  new Date(`${iso.slice(0, 7)}-01T00:00:00`).toLocaleDateString(intl(), {
    month: "long",
    year: "numeric",
  });
