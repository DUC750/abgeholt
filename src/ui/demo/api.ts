/**
 * Die REST-API der Demo, ganz im Browser (Build mit VITE_DEMO=1, wie in Soll): beantwortet dieselben Aufrufe wie
 * der Server aus einem Zustand im Speicher. Abrufe, Anmeldung und Zustellung laufen nur zum Schein, mit kurzen
 * Pausen; GitHub fragt beim ersten Abruf einen Code ab, damit man den Dialog sieht. Neuladen setzt alles zurück.
 */
import type { Account, Run } from "../api.ts";
import { demoTexts } from "../demo-texts.ts";
import { m } from "../paraglide/messages.js";
import { credentialFields, credentialSourceRoutes, secretNamesOf } from "./credentials.ts";
import { type DemoState, daysAgo, initialState, recipes, targetTemplates } from "./data.ts";
import { delivery, deliveryList } from "./deliveries.ts";
import { releaseAccount } from "./held-invoices.ts";
import { invoiceList } from "./invoices.ts";
import { samplePdf } from "./pdf.ts";
import { type Body, DemoError, type Route } from "./route.ts";
import { resetSettings, settingsRoutes } from "./settings.ts";
import {
  discardChanged,
  discardForDeletedAccount,
  discardOutside,
  kindsFrom,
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
  if (!a) throw new DemoError(m.error_account_not_found());
  const { lastRunId, released: _, ...rest } = a;
  return { ...rest, lastRun: run(lastRunId), heldInvoices: null };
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
  if (!a) throw new DemoError(m.error_account_not_found());
  if (run(a.lastRunId)?.status === "running") throw new DemoError(m.error_run_already_running());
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
    log: ["Anmeldung geprüft"],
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
  if (!a) throw new DemoError(m.error_account_not_found());
  a.login = { status: "open", ...noLoginError };
  void wait(3000).then(() => {
    a.login = { status: "ok", ...noLoginError };
    a.sessionSavedAt = now();
  });
  return account(accountId);
}

function answer(runId: string, body: { promptId: string; code: string }) {
  const r = run(runId);
  if (!r?.prompt || r.prompt.id !== body.promptId) throw new DemoError(m.error_prompt_closed());
  if (!/^\d{4,8}$/.test(body.code)) throw new DemoError(demoTexts.codeDigits());
  Object.assign(r, { status: "running", prompt: null });
  r.log.push("Code eingegeben");
  const known = state.invoices.filter((i) => i.accountId === r.accountId).length;
  void wait(1200).then(() => finish(r, "ok", known));
  return r;
}

function fetchAll() {
  if (fetchingAll) throw new DemoError(m.error_fetch_all_running());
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

/** Dokumente der ausgewählten Konten und Arten, die noch nicht an das Ziel gingen */
function existingFor(webhookId: string) {
  const target = state.webhooks.find((w) => w.id === webhookId);
  const selection = target?.accounts ?? "all";
  const kinds = target?.documentKinds ?? ["invoice"];
  return state.invoices.filter(
    (i) =>
      receivesAccount(selection, i.accountId) &&
      kinds.includes(i.documentKind) &&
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
  ["POST", /^\/accounts$/, (_, b) => createAccount(b)],
  ["PATCH", /^\/accounts\/([^/]+)$/, (match, b) => updateAccount(match[1] ?? "", b)],
  ["DELETE", /^\/accounts\/([^/]+)$/, (match) => deleteAccount(match[1] ?? "")],
  ["POST", /^\/accounts\/([^/]+)\/login$/, (match) => login(match[1] ?? "")],
  ["POST", /^\/accounts\/([^/]+)\/release$/, (match) => releaseAccount(state, match[1] ?? "")],
  ["POST", /^\/accounts\/([^/]+)\/runs$/, (match) => fetchRun(match[1] ?? "")],
  ["POST", /^\/runs\/all$/, () => fetchAll()],
  ["GET", /^\/overview$/, () => overview()],
  [
    "POST",
    /^\/runs\/([^/]+)\/answer$/,
    (match, b) => answer(match[1] ?? "", b as { promptId: string; code: string }),
  ],
  [
    "GET",
    /^\/runs\?accountId=([^&]+)/,
    (match) => ({
      data: state.runs.filter((r) => r.accountId === decodeURIComponent(match[1] ?? "")).reverse(),
    }),
  ],
  ["GET", /^\/invoices(?:\?(.*))?$/, (match) => invoiceList(state, new URLSearchParams(match[1]))],
  ["GET", /^\/webhooks$/, () => ({ data: state.webhooks.map(webhook), placeholders })],
  ["GET", /^\/target-templates$/, () => ({ data: targetTemplates })],
  ["POST", /^\/webhooks$/, (_, b) => saveWebhook(null, b)],
  ["PATCH", /^\/webhooks\/([^/]+)$/, (match, b) => saveWebhook(match[1] ?? "", b)],
  ["DELETE", /^\/webhooks\/([^/]+)$/, (match) => deleteWebhook(match[1] ?? "")],
  [
    "PUT",
    /^\/webhooks\/([^/]+)\/accounts\/([^/]+)$/,
    (match, b) => setWebhookAccount(match[1] ?? "", { ...b, accountId: match[2] }),
  ],
  ["GET", /^\/webhooks\/([^/]+)\/send-existing$/, (match) => countExisting(match[1] ?? "")],
  ["POST", /^\/webhooks\/([^/]+)\/send-existing$/, (match) => sendExisting(match[1] ?? "")],
  ["GET", /^\/deliveries(?:\?status=(\w+))?/, (match) => ({ data: deliveryList(state, match[1]) })],
  ["POST", /^\/deliveries\/([^/]+)\/retry$/, (match) => retry(match[1] ?? "")],
  ...settingsRoutes,
  ...credentialSourceRoutes,
];

function createAccount(b: Body) {
  const id = `konto-${crypto.randomUUID()}`;
  state.accounts.push({
    id,
    recipeId: String(b.recipeId),
    name: String(b.name),
    secretNames: secretNamesOf(b),
    ...credentialFields(b),
    secretsUnreadable: false,
    sessionUnreadable: false,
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
  if (!a) throw new DemoError(m.error_account_not_found());
  if (typeof b.name === "string") a.name = b.name;
  if (b.credentialMode === "source" || b.credentialMode === "stored")
    Object.assign(a, credentialFields(b));
  return account(id);
}

function saveWebhook(id: string | null, b: Body) {
  const index = state.webhooks.findIndex((w) => w.id === id);
  const existing = state.webhooks[index];
  const accounts = selectionFrom(state, b.accounts);
  if (existing) {
    const { accounts: _, discardOpen, documentKinds: rawKinds, ...rest } = b;
    const nextKinds = kindsFrom(rawKinds);
    const kinds = nextKinds ?? existing.documentKinds;
    if (accounts !== undefined || nextKinds !== undefined)
      discardChanged(state, existing.id, accounts, nextKinds, discardOpen === true);
    const merged = { ...existing, ...rest } as Body;
    state.webhooks[index] = {
      ...existing,
      ...targetData(existing.kind, merged),
      accounts: accounts ?? existing.accounts,
      documentKinds: kinds,
    } as DemoTarget;
    return webhook(state.webhooks[index]!);
  }
  const kind = b.kind === "email" ? "email" : "webhook";
  const created = {
    id: `ziel-${crypto.randomUUID()}`,
    createdAt: now(),
    template: typeof b.template === "string" ? b.template : null,
    accounts: accounts ?? "all",
    documentKinds: kindsFrom(b.documentKinds) ?? ["invoice"],
    ...targetData(kind, b),
  } as DemoTarget;
  state.webhooks.push(created);
  return webhook(created);
}

function setWebhookAccount(id: string, b: Body) {
  const target = state.webhooks.find((w) => w.id === id);
  if (!target) throw new DemoError(m.error_target_not_found());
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
  if (!d) throw new DemoError(m.error_delivery_not_found());
  deliver(d);
  return delivery(state, d);
}

/** Antwort auf einen Aufruf von /api/v1…, wie vom Server; ein Fehler mit der Meldung, die der Server gäbe */
export async function demoResponse<T>(method: string, path: string, body?: unknown): Promise<T> {
  await wait(120);
  for (const [verb, pattern, fn] of routes) {
    const match = method === verb ? path.match(pattern) : null;
    if (match) return (await fn(match, (body ?? {}) as Body)) as T;
  }
  throw new DemoError(demoTexts.unavailable(`${method} ${path}`));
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
