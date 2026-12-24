/*
 * Werkzeuge für KI-Assistenten über MCP, wie in Haben (apps/web/src/server/modules/mcp/tools.ts): je Werkzeug Name,
 * Beschreibung, Eingabe als Zod-Form, das nötige Recht und eine dünne Hülle um den Dienst. Antworten statt Rohdaten:
 * Beträge in Euro (nicht in Cent), Datum als JJJJ-MM-TT, Links auf die Seite in Abgeholt.
 *
 * Kein Werkzeug gibt Sitzungen, Tokens, Passwörter oder Header von Webhook-Zielen aus.
 */
import { toolError } from "@speicherstadt/mcp";
import { z } from "zod";
import { DEVELOP_TOOLS } from "./develop-tools.ts";
import { type Account, defineTool, findAccount, type McpTool, stepErrorText } from "./tool.ts";

export type { McpTool, ToolContext } from "./tool.ts";

const euros = (cents: number | null) => (cents === null ? null : cents / 100);
const limitSchema = z
  .number()
  .int()
  .min(1)
  .max(200)
  .default(50)
  .describe("At most this many entries (default 50)");

function accountView(a: Account) {
  const run = a.lastRun;
  return {
    id: a.id,
    name: a.name,
    recipe: a.recipeId,
    sessionSavedAt: a.sessionSavedAt,
    secretsUnreadable: a.secretsUnreadable,
    loginWindowOpen: a.login?.status === "open",
    lastRun: run && {
      id: run.id,
      status: run.status,
      startedAt: run.startedAt,
      downloaded: run.downloaded,
      skipped: run.skipped,
      errors: run.errors.map(stepErrorText),
      waitingForCode: run.prompt?.label ?? null,
    },
    /** Offene Frage eines neuen Kontos (#84); beantworten kann sie nur ein Mensch in Abgeholt */
    heldInvoices: a.heldInvoices && {
      count: a.heldInvoices.count,
      targets: a.heldInvoices.targets.map((t) => t.name),
    },
  };
}

/** Was der Nutzer selbst tun muss, damit ein Konto wieder abholt */
function nextStep(a: Account): string | null {
  const status = a.lastRun?.status;
  // secret.key fehlt oder passt nicht
  if (a.secretsUnreadable)
    return "In Abgeholt, under Accounts, edit the account and enter its secrets again";
  if (a.sessionUnreadable) return "In Abgeholt, under Accounts, click “Sign in”";
  if (status === "waiting")
    return `Enter code: ${a.lastRun?.prompt?.label ?? "code"} (tool enter_code)`;
  if (status === "login_required") return "In Abgeholt, under Accounts, click “Sign in”";
  if (status === "failed") return "Fetch again; if it fails again, the recipe needs a repair";
  // Offene Frage eines neuen Kontos (#84): beantworten kann sie nur ein Mensch in Abgeholt
  const held = a.heldInvoices;
  if (!held) return null;
  const n = held.count === 1 ? "1 invoice waits" : `${held.count} invoices wait`;
  const targets = held.targets.map((t) => t.name).join(", ");
  return `${n} for the answer “Send” or “Don’t send” to ${targets}: answer in Abgeholt, under Accounts (not possible through MCP)`;
}

export const MCP_TOOLS: McpTool[] = [
  defineTool({
    name: "overview",
    title: "Overview",
    description:
      "Status at a glance: accounts with their last fetch and what needs action (login, code, error, " +
      "an open question whether to send a new account's first invoices), " +
      "invoices in total and the latest ones, failed deliveries. A good start before any other question.",
    scope: "read",
    input: {},
    run: async (_args, { service, base }) => {
      const [accounts, invoices, overview] = await Promise.all([
        service.listAccounts(),
        Promise.resolve(service.listInvoices({ limit: 5 })),
        Promise.resolve(service.overview()),
      ]);
      return {
        accounts: accounts.map((a) => ({
          name: a.name,
          recipe: a.recipeId,
          lastRun: a.lastRun?.status ?? "never",
          startedAt: a.lastRun?.startedAt ?? null,
          nextStep: nextStep(a),
        })),
        invoicesTotal: invoices.total,
        latestInvoices: invoices.data.map((i) => ({
          date: i.date,
          number: i.invoiceId,
          title: i.title,
          amount: euros(i.total),
          currency: i.currency,
        })),
        failedDeliveries: overview.failedDeliveries,
        fetchingAll: overview.fetchingAll,
        link: base,
      };
    },
  }),
  defineTool({
    name: "accounts",
    title: "Accounts",
    description:
      "All accounts (one per portal) with recipe, login and the last fetch: status, new and skipped, " +
      "errors with the recipe's step, and whether the fetch is waiting for a code. heldInvoices: a new account " +
      "holds its first invoices back until someone answers in Abgeholt (Accounts page) whether to send them to " +
      "the targets named; you cannot answer it.",
    scope: "read",
    input: {},
    run: async (_args, { service }) => (await service.listAccounts()).map(accountView),
  }),
  defineTool({
    name: "invoices",
    title: "Invoices",
    description:
      "Fetched invoices and other documents, newest first, with date, account, number, title, amount in euros or the " +
      "currency, document kind, file type, delivery status and a link to the file. Filter by account, kind, period " +
      "and search text.",
    scope: "read",
    input: {
      account: z
        .string()
        .optional()
        .describe("Name or ID of the account, for example “Amazon private”"),
      documentKind: z
        .string()
        .optional()
        .describe("Document kind, for example invoice or a kind declared by a recipe"),
      from: z.string().date().optional().describe("Invoice date from (YYYY-MM-DD)"),
      to: z.string().date().optional().describe("Invoice date to (YYYY-MM-DD)"),
      search: z.string().optional().describe("Part of the number or title"),
      limit: limitSchema,
    },
    run: async ({ account, documentKind, from, to, search, limit }, { service, base }) => {
      const accountId = account ? (await findAccount(service, account)).id : undefined;
      const accountNames = new Map((await service.listAccounts()).map((a) => [a.id, a.name]));
      const q = search?.toLowerCase();
      const matches = service
        .listInvoices({ accountId, documentKind, limit: 500 })
        .data.filter(
          (i) =>
            (!from || i.date >= from) &&
            (!to || i.date <= to) &&
            (!q || `${i.invoiceId} ${i.title ?? ""}`.toLowerCase().includes(q)),
        );
      return {
        count: matches.length,
        totalEuro: euros(
          matches
            .filter((i) => (i.currency ?? "EUR") === "EUR")
            .reduce((s, i) => s + (i.total ?? 0), 0),
        ),
        invoices: matches.slice(0, limit).map((i) => ({
          id: i.id,
          date: i.date,
          account: (i.accountId && accountNames.get(i.accountId)) ?? null,
          recipe: i.recipeId,
          number: i.invoiceId,
          title: i.title,
          amount: euros(i.total),
          currency: i.currency,
          documentKind: i.documentKind,
          kind: i.kind,
          deliveries: i.deliveries.map((d) => d.status),
          link: `${base}/api/v1/invoices/${i.id}/file`,
        })),
      };
    },
  }),
  defineTool({
    name: "deliveries",
    title: "Deliveries",
    description:
      "Forwarding of invoices to the destinations (webhook or e-mail): failed and pending first, with attempts and the last response.",
    scope: "read",
    input: {
      status: z
        .enum(["pending", "sent", "failed"])
        .optional()
        .describe("Only pending, sent or failed"),
      limit: limitSchema,
    },
    run: async ({ status, limit }, { service }) => {
      const targetNames = new Map((await service.listWebhooks()).map((w) => [w.id, w.name]));
      const rank = { failed: 0, pending: 1, sent: 2 } as const;
      return service
        .listDeliveries({ status, limit: 200 })
        .sort((a, b) => rank[a.status] - rank[b.status] || b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((d) => ({
          id: d.id,
          invoice: d.externalInvoiceId,
          account: d.accountName,
          date: d.date,
          destination: targetNames.get(d.webhookId) ?? null,
          status: d.status,
          attempts: d.attempts,
          lastError: d.lastError,
          nextAttemptAt: d.status === "pending" ? d.nextAttemptAt : null,
        }));
    },
  }),
  defineTool({
    name: "fetch",
    title: "Fetch invoices",
    description:
      "Fetches new invoices: without an account all accounts one after another, otherwise only the one named. Runs in " +
      "the background; accounts shows the status afterwards. If an account needs a login or a code, the result there says what to do.",
    scope: "fetch",
    writes: true,
    input: {
      account: z.string().optional().describe("Name or ID of the account; empty: all"),
      since: z
        .string()
        .date()
        .optional()
        .describe("Invoices from this date (YYYY-MM-DD); default as in the app"),
    },
    run: async ({ account, since }, { service }) => {
      if (!account) {
        const { queued } = service.startAllRuns();
        return {
          started: queued,
          hint: "All accounts are fetched one after another; check the status with accounts.",
        };
      }
      const a = await findAccount(service, account);
      const run = await service.startRun(a.id, since ? { since } : {});
      return {
        account: a.name,
        run: run.id,
        status: run.status,
        hint: "Check the status with accounts.",
      };
    },
  }),
  defineTool({
    name: "enter_code",
    title: "Enter code",
    description:
      "Answers a running fetch's request for a code (for example from an email or text message). " +
      "Only with a code the user has just given you; never guess.",
    scope: "fetch",
    writes: true,
    input: {
      account: z.string().describe("Name or ID of the account whose fetch is waiting"),
      code: z.string().min(1).describe("The code"),
    },
    run: async ({ account, code }, { service }) => {
      const a = await findAccount(service, account);
      const run = a.lastRun;
      if (run?.status !== "waiting" || !run.prompt)
        throw toolError(`The fetch of “${a.name}” is not waiting for a code`);
      const after = service.answerPrompt(run.id, { promptId: run.prompt.id, code: code.trim() });
      return { account: a.name, status: after.status };
    },
  }),
  defineTool({
    name: "resend",
    title: "Resend delivery",
    description: "Sends a failed or pending delivery again right away (ID from deliveries).",
    scope: "fetch",
    writes: true,
    input: { delivery: z.string().describe("ID of the delivery") },
    run: async ({ delivery }, { service }) => {
      const d = await service.retryDelivery(delivery);
      return { status: d.status, attempts: d.attempts, lastError: d.lastError };
    },
  }),
  ...DEVELOP_TOOLS,
];
