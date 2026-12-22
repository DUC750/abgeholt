/**
 * Ausgedachte Daten der Demo (speicherstadt.org/abgeholt/demo/): dieselben Konten und Nummern wie die Screenshots
 * (scripts/screenshots.ts), nie echte Rechnungen. Zeiten relativ zu jetzt, damit die Demo immer frisch aussieht.
 */

import { countryOfRecipe, recipeIdFromPath } from "../../recipe/recipe-path.ts";
import type {
  Account,
  CredentialSource,
  Delivery,
  EmailTarget,
  Invoice,
  Recipe,
  Run,
  WebhookTarget,
} from "../api.ts";
import { exampleValues, type TargetTemplate, targetFromTemplate } from "../target-template.ts";

export const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const isoDaysAgo = (days: number) => daysAgo(days).slice(0, 10);

// Alle Rezepte des Repos, Angaben aus dem Quelltext gelesen: der Katalog der Demo zeigt, was es wirklich gibt
const sources = import.meta.glob<string>("../../../recipes/*/*/recipe.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});
const readmes = import.meta.glob<string>("../../../recipes/*/*/README.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Wie offeredLoginMethods in src/recipe/login-methods.ts, aus dem Quelltext statt aus dem geladenen Rezept */
function loginMethodsFrom(source: string): Recipe["loginMethods"] {
  const declared = source.match(/\bloginMethods: \{([^}]*)\}/)?.[1];
  if (declared === undefined)
    return /\basync login\(/.test(source) ? [{ method: "password", mode: "auto" }] : [];
  return [...declared.matchAll(/"?([a-z-]+)"?: "(auto|window)"/g)].map(([, method, mode]) => ({
    method,
    mode,
  })) as Recipe["loginMethods"];
}

export const recipes: Recipe[] = Object.entries(sources).map(([path, source]) => {
  const id = recipeIdFromPath(path.split("/").slice(-3, -1).join("/"));
  const field = (name: string) => source.match(new RegExp(`${name}: "([^"]+)"`))?.[1];
  const kind = source.includes("defineApiRecipe") ? "api" : "browser";
  const secrets = [...source.matchAll(/\{ name: "([^"]+)", label: "([^"]+)" \}/g)].map((t) => ({
    name: t[1]!,
    label: t[2]!,
  }));
  const loginMethods = kind === "browser" ? loginMethodsFrom(source) : [];
  return {
    id,
    name: field("name") ?? id,
    kind,
    version: field("version") ?? "1.0.0",
    readme: readmes[path.replace("recipe.ts", "README.md")] ?? null,
    secrets,
    autoLogin: loginMethods.some((o) => o.mode === "auto"),
    loginMethods,
    defaultLoginMethod:
      (loginMethods.find((o) => o.mode === "auto") ?? loginMethods[0])?.method ?? null,
    origin: "builtin" as const,
    hosts: [],
    country: countryOfRecipe(id),
  };
});

type Sample = {
  recipe: string;
  name: string;
  invoices: [string, number, number, string, string][];
};

const SAMPLES: Sample[] = [
  {
    recipe: "amazon-de",
    name: "Amazon privat",
    invoices: [
      ["302-0000000-0000001", 3, 3499, "EUR", "Amazon Rechnung"],
      ["302-0000000-0000002", 9, 1299, "EUR", "Amazon Rechnung"],
      ["302-0000000-0000003", 16, 5990, "EUR", "Amazon Gutschrift"],
    ],
  },
  {
    recipe: "cloudflare",
    name: "Cloudflare",
    invoices: [
      ["IN-10000001", 5, 820, "USD", "Cloudflare Rechnung"],
      ["IN-10000002", 35, 820, "USD", "Cloudflare Rechnung"],
    ],
  },
  {
    recipe: "github",
    name: "GitHub",
    invoices: [["ch_beispiel0001", 12, 1000, "USD", "GitHub Zahlung"]],
  },
  {
    recipe: "ebay-de",
    name: "eBay",
    invoices: [["01-00000-00001", 20, 7599, "EUR", "eBay Ladekabel Typ 2"]],
  },
  {
    recipe: "smartmobil-de",
    name: "Handyvertrag",
    invoices: [
      ["B000000001", 1, 1499, "EUR", "smartmobil Rechnung 11/2026"],
      ["B000000002", 31, 1499, "EUR", "smartmobil Rechnung 10/2026"],
    ],
  },
];

export type DemoState = {
  /**
   * `released` wie am Server (#84). Abrufe der Demo holen nichts Neues, also hält kein Konto etwas zurück und die
   * Frage „An die Ziele senden?“ erscheint in der Demo nie
   */
  accounts: (Omit<Account, "lastRun" | "heldInvoices"> & {
    lastRunId: string | null;
    released: boolean;
  })[];
  runs: Run[];
  invoices: Omit<Invoice, "deliveries">[];
  webhooks: (Omit<WebhookTarget, "deliveries"> | Omit<EmailTarget, "deliveries">)[];
  deliveries: Omit<Delivery, "recipeId" | "externalInvoiceId" | "date" | "accountName">[];
};

// Die Ziel-Vorlagen des Repos (targets/), wie GET /target-templates sie liefert; ungeprüft, der Server prüft sie
const templateFiles = import.meta.glob<string>("../../../targets/*/target.json", {
  query: "?raw",
  import: "default",
  eager: true,
});
const templateReadmes = import.meta.glob<string>("../../../targets/*/README.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

export const targetTemplates: TargetTemplate[] = Object.entries(templateFiles)
  .map(([path, json]) => ({
    ...(JSON.parse(json) as Omit<TargetTemplate, "id" | "readme">),
    id: path.split("/").at(-2) ?? "",
    readme: templateReadmes[path.replace(/target\.json$/, "README.md")] ?? null,
  }))
  .sort((a, b) => a.name.localeCompare(b.name, "de"));

// Die Zugangsdaten-Vorlagen (credential-sources/) wie GET /credential-sources sie liefert: ohne Befehl
const credentialSourceFiles = import.meta.glob<string>(
  "../../../credential-sources/*/source.json",
  {
    query: "?raw",
    import: "default",
    eager: true,
  },
);
const credentialSourceReadmes = import.meta.glob<string>(
  "../../../credential-sources/*/README.md",
  { query: "?raw", import: "default", eager: true },
);
export const credentialSources: CredentialSource[] = Object.entries(credentialSourceFiles)
  .map(([path, json]) => {
    const source = JSON.parse(json) as {
      name: string;
      description?: { de: string; en: string };
    };
    return {
      id: path.split("/").at(-2) ?? "",
      name: source.name,
      description: source.description ?? null,
      readme: credentialSourceReadmes[path.replace(/source\.json$/, "README.md")] ?? null,
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name, "de"));

/**
 * Ein Ziel je Vorlage mit eigener Adresse, wie nach „Ziel hinzufügen“ mit den Beispielwerten der Vorlage. Das letzte
 * steht für eine Buchhaltung, die gerade nicht erreichbar ist (Zustellungen warten noch).
 */
const demoTemplates = targetTemplates.filter((t) => t.fields.some((f) => f.type === "url"));
const sampleWebhooks = (): DemoState["webhooks"] =>
  demoTemplates.map((t) => {
    const { headers, ...target } = targetFromTemplate(t, exampleValues(t));
    return {
      ...target,
      id: t.id,
      kind: "webhook",
      headerNames: Object.keys(headers),
      accounts: "all",
      createdAt: daysAgo(40),
    };
  });

/** Zustellungen einer Rechnung an jedes Ziel; an das letzte warten die jüngsten noch */
const sampleDeliveries = (
  invoiceNumber: string,
  id: string,
  age: number,
): DemoState["deliveries"] =>
  demoTemplates.map((t, i) => {
    const waiting = i === demoTemplates.length - 1 && age < 2;
    return {
      id: `zustellung-${t.id}-${invoiceNumber}`,
      webhookId: t.id,
      invoiceId: id,
      status: waiting ? "pending" : "sent",
      attempts: 1,
      nextAttemptAt: daysAgo(-0.01),
      responseStatus: waiting ? null : 201,
      lastError: waiting ? "Nicht erreichbar (Zeitüberschreitung)" : null,
      lastErrorCode: null,
      lastErrorParams: null,
      lastErrorDetail: null,
      createdAt: daysAgo(age),
      deliveredAt: waiting ? null : daysAgo(age - 0.5),
    };
  });

/** Der Anfangszustand; jedes Neuladen der Seite beginnt wieder hier */
export function initialState(): DemoState {
  const state: DemoState = {
    accounts: [],
    runs: [],
    invoices: [],
    webhooks: [],
    deliveries: [],
  };
  state.webhooks.push(...sampleWebhooks());
  for (const [i, sample] of SAMPLES.entries()) {
    const accountId = `konto-${sample.recipe}`;
    const runId = `lauf-${sample.recipe}`;
    const status = sample.recipe === "smartmobil-de" ? "login_required" : "ok";
    state.runs.push({
      id: runId,
      accountId,
      recipeId: sample.recipe,
      recipeVersion: recipes.find((r) => r.id === sample.recipe)?.version ?? "1.0.0",
      status,
      since: isoDaysAgo(365),
      found: sample.invoices.length + 4,
      downloaded: status === "ok" ? sample.invoices.length : 0,
      skipped: status === "ok" ? 4 : 0,
      errors: [],
      log: [
        "Sitzung geladen",
        "Rechnungen gelesen",
        status === "ok" ? "fertig" : "Anmeldung nötig",
      ],
      startedAt: daysAgo(0.02 * (i + 1)),
      finishedAt: daysAgo(0.02 * (i + 1)),
      prompt: null,
    });
    state.accounts.push({
      id: accountId,
      recipeId: sample.recipe,
      name: sample.name,
      secretNames: sample.recipe === "cloudflare" ? ["token"] : [],
      credentialMode: "stored",
      credentialTemplate: null,
      credentialRef: null,
      loginMethod: null,
      // Die Sitzung des Handyvertrags ist älter als der Abruf: nächster Schritt „Anmelden“
      sessionSavedAt:
        sample.recipe === "cloudflare" ? null : daysAgo(sample.recipe === "smartmobil-de" ? 40 : 2),
      startDate: isoDaysAgo(425),
      login: null,
      createdAt: daysAgo(60),
      lastRunId: runId,
      released: true,
    });
    for (const [invoiceNumber, age, total, currency, title] of sample.invoices) {
      const id = `rechnung-${invoiceNumber}`;
      state.invoices.push({
        id,
        recipeId: sample.recipe,
        accountId,
        runId,
        invoiceId: invoiceNumber,
        date: isoDaysAgo(age),
        total: total,
        currency: currency,
        title: title,
        kind: "pdf",
        sha256: "",
        size: 0,
        originalFilename: null,
        fetchedAt: daysAgo(age > 10 ? age - 1 : 0.1),
      });
      state.deliveries.push(...sampleDeliveries(invoiceNumber, id, age));
    }
  }
  return state;
}
