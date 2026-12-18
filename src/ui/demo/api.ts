/**
 * Die REST-API der Demo, ganz im Browser (Build mit VITE_DEMO=1, wie in Soll): beantwortet dieselben Aufrufe wie
 * der Server aus einem Zustand im Speicher. Abrufe, Anmeldung und Zustellung laufen nur zum Schein, mit kurzen
 * Pausen; GitHub fragt beim ersten Abruf einen Code ab, damit man den Dialog sieht. Neuladen setzt alles zurück.
 */
import type { Account, Delivery, Run } from "../api.ts";
import {
  credentialSources,
  type DemoState,
  daysAgo,
  initialState,
  recipes,
  targetTemplates,
} from "./data.ts";
import { releaseAccount } from "./held-invoices.ts";
import { samplePdf } from "./pdf.ts";
import { type Body, DemoError, type Route } from "./route.ts";
import { resetSettings, settingsRoutes } from "./settings.ts";
import {
  discardForDeletedAccount,
  discardOutside,
  receivesAccount,
  selectionFrom,
  toggledSelection,
} from "./target-accounts.ts";
import { placeholders, targetData } from "./target-data.ts";

let state: DemoState = initialState();
let codeAsked = false;
let fetchingAll = false;

const now = () => new Date().toISOString();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type DemoTarget = DemoState["webhooks"][number];

const run = (id: string | null) => state.runs.find((r) => r.id === id) ?? null;

function account(id: string): Account {
  const a = state.accounts.find((x) => x.id === id);
  if (!a) throw new DemoError("Konto nicht gefunden");
  const { lastRunId, released: _, ...rest } = a;
  return { ...rest, lastRun: run(lastRunId), heldInvoices: null };
}

const invoice = (i: DemoState["invoices"][number]) => ({
  ...i,
  deliveries: state.deliveries
    .filter((d) => d.invoiceId === i.id)
    .map(({ id, webhookId, status, attempts, responseStatus, lastError }) => ({
      id,
      webhookId,
      status,
      attempts,
      responseStatus,
      lastError,
    })),
});

function delivery(d: DemoState["deliveries"][number]): Delivery {
  const i = state.invoices.find((x) => x.id === d.invoiceId);
  return {
    ...d,
    recipeId: i?.recipeId ?? "",
    externalInvoiceId: i?.invoiceId ?? "",
    date: i?.date ?? "",
    accountName: state.accounts.find((a) => a.id === i?.accountId)?.name ?? null,
  };
}

const webhook = (w: DemoTarget) => {
  const counts: Record<string, number> = {};
  for (const d of state.deliveries.filter((x) => x.webhookId === w.id))
    counts[d.status] = (counts[d.status] ?? 0) + 1;
  return { ...w, deliveries: counts };
};

/** Ein Abruf zum Schein: läuft kurz, fragt bei GitHub einmal einen Code ab, findet nichts Neues */
async function fetchRun(accountId: string): Promise<Run> {
  const a = state.accounts.find((x) => x.id === accountId);
  if (!a) throw new DemoError("Konto nicht gefunden");
  if (run(a.lastRunId)?.status === "running")
    throw new DemoError("Für dieses Konto läuft schon ein Abruf");
  const known = state.invoices.filter((i) => i.accountId === accountId).length;
  const r: Run = {
    id: `lauf-${crypto.randomUUID()}`,
    accountId,
    recipeId: a.recipeId,
    recipeVersion: recipes.find((x) => x.id === a.recipeId)?.version ?? "1.0.0",
    status: "running",
    since: daysAgo(31).slice(0, 10),
    found: 0,
    downloaded: 0,
    skipped: 0,
    errors: [],
    log: ["Sitzung geladen"],
    startedAt: now(),
    finishedAt: null,
    prompt: null,
  };
  state.runs.push(r);
  a.lastRunId = r.id;
  void (async () => {
    await wait(1500);
    if (a.recipeId === "github" && !codeAsked) {
      codeAsked = true;
      Object.assign(r, {
        status: "waiting",
        prompt: {
          id: `frage-${r.id}`,
          kind: "code",
          label: "Bestätigungscode aus der E-Mail von GitHub",
        },
      });
      r.log.push("GitHub fragt nach einem Bestätigungscode");
      return;
    }
    finish(
      r,
      a.recipeId === "smartmobil-de" && (a.sessionSavedAt ?? "") < daysAgo(1)
        ? "login_required"
        : "ok",
      known,
    );
  })();
  return r;
}

function finish(r: Run, status: Run["status"], known: number) {
  Object.assign(r, {
    status,
    found: known,
    skipped: status === "ok" ? known : 0,
    finishedAt: now(),
    prompt: null,
  });
  r.log.push(status === "ok" ? "Rechnungen gelesen, nichts Neues" : "Anmeldung nötig");
}

/** Stand des Login-Fensters ohne Fehler */
const noLoginError = { message: null, messageCode: null, params: {}, detail: null };

async function login(accountId: string) {
  const a = state.accounts.find((x) => x.id === accountId);
  if (!a) throw new DemoError("Konto nicht gefunden");
  a.login = { status: "open", ...noLoginError };
  void wait(3000).then(() => {
    a.login = { status: "ok", ...noLoginError };
    a.sessionSavedAt = now();
  });
  return account(accountId);
}

function answer(runId: string, body: { promptId: string; code: string }) {
  const r = run(runId);
  if (!r?.prompt || r.prompt.id !== body.promptId) throw new DemoError("Keine offene Frage");
  if (!/^\d{4,8}$/.test(body.code))
    throw new DemoError("In der Demo passt jeder Code aus 4 bis 8 Ziffern");
  Object.assign(r, { status: "running", prompt: null });
  r.log.push("Code eingegeben");
  const known = state.invoices.filter((i) => i.accountId === r.accountId).length;
  void wait(1200).then(() => finish(r, "ok", known));
  return r;
}

function fetchAll() {
  if (fetchingAll) throw new DemoError("„Alle abrufen“ läuft schon");
  const ids = state.accounts.map((a) => a.id);
  fetchingAll = true;
  void (async () => {
    for (const id of ids) {
      await fetchRun(id).catch(() => null);
      await wait(1800);
    }
    fetchingAll = false;
  })();
  return { queued: ids.length };
}

function overview() {
  return {
    accountsNeedingAttention: state.accounts.filter((a) =>
      ["failed", "login_required", "waiting"].includes(run(a.lastRunId)?.status ?? ""),
    ).length,
    failedDeliveries: state.deliveries.filter((d) => d.status === "failed").length,
    fetchingAll: fetchingAll,
  };
}

function deliver(d: DemoState["deliveries"][number]) {
  void wait(1200).then(() =>
    Object.assign(d, {
      status: "sent",
      attempts: d.attempts + 1,
      responseStatus: 201,
      lastError: null,
      deliveredAt: now(),
    }),
  );
}

/** Rechnungen der ausgewählten Konten, die noch nicht an das Ziel gingen */
function existingFor(webhookId: string) {
  const selection = state.webhooks.find((w) => w.id === webhookId)?.accounts ?? "all";
  return state.invoices.filter(
    (i) =>
      receivesAccount(selection, i.accountId) &&
      !state.deliveries.some((d) => d.webhookId === webhookId && d.invoiceId === i.id),
  );
}

function countExisting(webhookId: string) {
  return { count: existingFor(webhookId).length };
}

function sendExisting(webhookId: string) {
  let queued = 0;
  for (const i of existingFor(webhookId)) {
    const d = {
      id: `zustellung-${crypto.randomUUID()}`,
      webhookId,
      invoiceId: i.id,
      status: "pending" as const,
      attempts: 0,
      nextAttemptAt: now(),
      responseStatus: null,
      lastError: null,
      lastErrorCode: null,
      lastErrorParams: null,
      lastErrorDetail: null,
      createdAt: now(),
      deliveredAt: null,
    };
    state.deliveries.push(d);
    deliver(d);
    queued++;
  }
  return { queued };
}

const routes: Route[] = [
  ["GET", /^\/recipes$/, () => ({ data: recipes, errors: [] })],
  ["GET", /^\/accounts$/, () => ({ data: state.accounts.map((a) => account(a.id)) })],
  ["GET", /^\/credential-sources$/, () => ({ data: credentialSources })],
  ["POST", /^\/accounts$/, (_, b) => createAccount(b)],
  ["PATCH", /^\/accounts\/([^/]+)$/, (m, b) => updateAccount(m[1] ?? "", b)],
  ["DELETE", /^\/accounts\/([^/]+)$/, (m) => deleteAccount(m[1] ?? "")],
  ["POST", /^\/accounts\/([^/]+)\/login$/, (m) => login(m[1] ?? "")],
  ["POST", /^\/accounts\/([^/]+)\/release$/, (m) => releaseAccount(state, m[1] ?? "")],
  ["POST", /^\/accounts\/([^/]+)\/runs$/, (m) => fetchRun(m[1] ?? "")],
  ["POST", /^\/runs\/all$/, () => fetchAll()],
  ["GET", /^\/overview$/, () => overview()],
  [
    "POST",
    /^\/runs\/([^/]+)\/answer$/,
    (m, b) => answer(m[1] ?? "", b as { promptId: string; code: string }),
  ],
  [
    "GET",
    /^\/runs\?accountId=([^&]+)/,
    (m) => ({
      data: state.runs.filter((r) => r.accountId === decodeURIComponent(m[1] ?? "")).reverse(),
    }),
  ],
  [
    "GET",
    /^\/invoices/,
    () => ({
      data: [...state.invoices].sort((a, b) => b.date.localeCompare(a.date)).map(invoice),
      total: state.invoices.length,
    }),
  ],
  ["GET", /^\/webhooks$/, () => ({ data: state.webhooks.map(webhook), placeholders })],
  ["GET", /^\/target-templates$/, () => ({ data: targetTemplates })],
  ["POST", /^\/webhooks$/, (_, b) => saveWebhook(null, b)],
  ["PATCH", /^\/webhooks\/([^/]+)$/, (m, b) => saveWebhook(m[1] ?? "", b)],
  ["DELETE", /^\/webhooks\/([^/]+)$/, (m) => deleteWebhook(m[1] ?? "")],
  [
    "PUT",
    /^\/webhooks\/([^/]+)\/accounts\/([^/]+)$/,
    (m, b) => setWebhookAccount(m[1] ?? "", { ...b, accountId: m[2] }),
  ],
  ["GET", /^\/webhooks\/([^/]+)\/send-existing$/, (m) => countExisting(m[1] ?? "")],
  ["POST", /^\/webhooks\/([^/]+)\/send-existing$/, (m) => sendExisting(m[1] ?? "")],
  ["GET", /^\/deliveries/, () => ({ data: [...state.deliveries].reverse().map(delivery) })],
  ["POST", /^\/deliveries\/([^/]+)\/retry$/, (m) => retry(m[1] ?? "")],
  ...settingsRoutes,
];

function createAccount(b: Body) {
  const id = `konto-${crypto.randomUUID()}`;
  const source = b.credentialMode === "source";
  state.accounts.push({
    id,
    recipeId: String(b.recipeId),
    name: String(b.name),
    secretNames: Object.entries(b.secrets ?? {})
      .filter(([k, v]) => v && !(source && k.startsWith("login.")))
      .map(([k]) => k),
    credentialMode: source ? "source" : "stored",
    credentialTemplate:
      source && typeof b.credentialTemplate === "string" ? b.credentialTemplate : null,
    credentialRef: source && typeof b.credentialRef === "string" ? b.credentialRef : null,
    sessionSavedAt: null,
    startDate: typeof b.startDate === "string" ? b.startDate : null,
    login: null,
    createdAt: now(),
    lastRunId: null,
    released: false,
  });
  return account(id);
}

function deleteAccount(id: string) {
  discardForDeletedAccount(state, id);
  state.accounts = state.accounts.filter((a) => a.id !== id);
  // Wie on delete cascade: das Konto fällt aus jeder Auswahl
  for (const w of state.webhooks)
    if (w.accounts !== "all") w.accounts = w.accounts.filter((a) => a !== id);
  for (const i of state.invoices) if (i.accountId === id) i.accountId = null;
}

function updateAccount(id: string, b: Body) {
  const a = state.accounts.find((x) => x.id === id);
  if (!a) throw new DemoError("Konto nicht gefunden");
  if (typeof b.name === "string") a.name = b.name;
  if (b.credentialMode === "source" || b.credentialMode === "stored") {
    a.credentialMode = b.credentialMode;
    a.credentialTemplate =
      b.credentialMode === "source" && typeof b.credentialTemplate === "string"
        ? b.credentialTemplate
        : null;
    a.credentialRef =
      b.credentialMode === "source" && typeof b.credentialRef === "string" ? b.credentialRef : null;
  }
  return account(id);
}

function saveWebhook(id: string | null, b: Body) {
  const index = state.webhooks.findIndex((w) => w.id === id);
  const existing = state.webhooks[index];
  const accounts = selectionFrom(state, b.accounts);
  if (existing) {
    const { accounts: _, discardOpen, ...rest } = b;
    if (accounts !== undefined) discardOutside(state, existing.id, accounts, discardOpen === true);
    const merged = { ...existing, ...rest } as Body;
    state.webhooks[index] = {
      ...existing,
      ...targetData(existing.kind, merged),
      accounts: accounts ?? existing.accounts,
    } as DemoTarget;
    return webhook(state.webhooks[index]!);
  }
  const kind = b.kind === "email" ? "email" : "webhook";
  const created = {
    id: `ziel-${crypto.randomUUID()}`,
    createdAt: now(),
    template: typeof b.template === "string" ? b.template : null,
    accounts: accounts ?? "all",
    ...targetData(kind, b),
  } as DemoTarget;
  state.webhooks.push(created);
  return webhook(created);
}

function setWebhookAccount(id: string, b: Body) {
  const target = state.webhooks.find((w) => w.id === id);
  if (!target) throw new DemoError("Ziel nicht gefunden");
  const next = toggledSelection(state, target.accounts, b);
  discardOutside(state, id, next, b.discardOpen === true);
  target.accounts = next;
  return webhook(target);
}

function deleteWebhook(id: string) {
  state.webhooks = state.webhooks.filter((w) => w.id !== id);
  state.deliveries = state.deliveries.filter((d) => d.webhookId !== id);
}

function retry(id: string) {
  const d = state.deliveries.find((x) => x.id === id);
  if (!d) throw new DemoError("Zustellung nicht gefunden");
  deliver(d);
  return delivery(d);
}

/** Antwort auf einen Aufruf von /api/v1…, wie vom Server; ein Fehler mit der Meldung, die der Server gäbe */
export async function demoResponse<T>(method: string, path: string, body?: unknown): Promise<T> {
  await wait(120);
  for (const [m, pattern, fn] of routes) {
    const match = method === m ? path.match(pattern) : null;
    if (match) return (await fn(match, (body ?? {}) as Body)) as T;
  }
  throw new DemoError(`In der Demo nicht verfügbar: ${method} ${path}`);
}

const files = new Map<string, string>();

/** Adresse der Beispielrechnung als PDF im Browser */
export function demoFileUrl(invoiceId: string) {
  const existing = files.get(invoiceId);
  if (existing) return existing;
  const i = state.invoices.find((x) => x.id === invoiceId);
  if (!i) return "about:blank";
  const name = state.accounts.find((a) => a.id === i.accountId)?.name ?? "";
  const url = URL.createObjectURL(samplePdf(i, name));
  files.set(invoiceId, url);
  return url;
}

/** Für Tests: zurück auf den Anfang */
export function resetDemo() {
  state = initialState();
  resetSettings();
  codeAsked = false;
  fetchingAll = false;
}
