---
description: Developing recipes for Abgeholt – from the app with your agent (MCP), in the repo with the skills browser-profile and recipe-author, or by hand. API and browser recipes, contract and rules.
---

# Developing recipes

**An AI agent writes recipes, a program runs them.** The agent explores the portal once, writes down the path as
code and tests it in the app. After that the recipe runs without AI, the same every month.

## Check e-mail first { #mailweg }

Before you build a recipe, look in the portal's help and billing settings: does the invoice arrive by e-mail as an
attachment, perhaps after switching on a setting? Then no recipe is needed;
[a mailbox rule forwards it](weitergabe.md#rechnungen-per-mail). An e-mail that only links to the portal doesn't
count. The order is: e-mail, then API, then browser. If you build a recipe anyway, its README says that the invoice
also comes by e-mail and where to switch it on.

## Two types { #zwei-arten }

| Type | When | How | Example |
| --- | --- | --- | --- |
| **API recipe** (`defineApiRecipe`) | The portal has an API that delivers invoices as PDF | `ctx.fetch` with a token the user stores on the account. Always preferred | [`recipes/global/cloudflare/`](https://github.com/Speicherstadt/abgeholt/tree/main/recipes/global/cloudflare) |
| **Browser recipe** (`defineBrowserRecipe`) | No API | Playwright in the portal: `isLoggedIn`, `loginUrl`, optionally `login` | [`recipes/global/github/`](https://github.com/Speicherstadt/abgeholt/tree/main/recipes/global/github) |

## From the app { #aus-der-app }

Without the repo and without a development setup, with the app from the release ([Quick start](schnellstart.md)):
under **Recipes › Create recipe**. For browser recipes, the window needs an installed Chrome, Edge, Brave or
Chromium (not as a Flatpak or Snap), just like the fetches.

1. **Connect the agent:** in **Settings › AI and API**, switch on **Allow access with API tokens** and create a
   token with the **Develop recipes** permission (it doesn't need the other permissions for this). The dialog shows
   the token once and the ready-made command for Claude Code:

    ```sh
    claude mcp add --transport http abgeholt http://localhost:4317/api/mcp --header "Authorization: Bearer abg_…"
    ```

    Then restart Claude Code; `/mcp` shows the Abgeholt tools. Other agents connect via Streamable HTTP to the
    same address with the same header ([AI assistants](ki-assistenten.md#einrichten)).
2. Copy the task from the dialog and give it to the agent. It reads the contract and the rules with
   `recipe_guide`.
3. The agent opens the portal with `portal_open` in a window on your computer. **You sign in and handle
   captchas and confirmations yourself**; it waits meanwhile and then reads the page and the network.
4. It saves the recipe with `recipe_save` and tests it with `recipe_test` until an invoice arrives as a PDF.
   It tests API recipes with an account where you have entered the token. If a recipe doesn't load,
   `recipe_save` names the error (for syntax errors with line and column) and keeps the previous version (for
   a new recipe: none). If the agent has a shell, it checks and formats the recipe like the repo before saving and
   fixes whatever Biome still reports, otherwise the pull request fails at lint:
   `npx @biomejs/biome@2 check --write --error-on-warnings --indent-style=space --line-width=100 recipe.ts`.
5. The recipe shows up in the catalog under **Own**. Add an account with it and sign in there once with
   **Sign in** (for API recipes: enter the token); then it fetches like any other.
6. **Submit for everyone:** in the recipe's details under **Test and submit for everyone**. Abgeholt checks first:
   a README is present, the current version has a passed test run, and the recipe contains no personal data (your
   invoice numbers, IBAN, e-mail addresses, long digit sequences; you see any findings and confirm them yourself).
   Then you sign in to GitHub with a code; Abgeholt creates a fork, writes `recipe.ts` and `README.md` in one commit
   and opens the pull request “Rezept: Name” (for a repair “Rezept Name: Reparatur”). The token is discarded
   afterwards. Submitting only works in the interface, never via MCP or a token.

```mermaid
sequenceDiagram
  actor Du as You
  participant Agent as Your agent
  participant App as Abgeholt
  participant Portal
  Du->>Agent: “Build a recipe for stadtwerke-xy.de”
  Agent->>App: portal_open
  App->>Portal: visible window on your computer
  Du->>Portal: sign in, captcha, second factor
  Agent->>App: portal_page, portal_network
  Agent->>App: recipe_save
  loop until an invoice arrives as a PDF
    Agent->>App: recipe_test
    App-->>Agent: invoices, samples, errors with step
  end
  App-->>Du: recipe under “Own”, add account
```

Your own recipes are in the data folder under `recipes/<id>/`, one level instead of the repo's
`recipes/<country>/<name>/`: `recipe.ts` imports the contract via `../../src/recipe/contract.ts`, which Abgeholt
puts into the data folder for this. Only this import and types from `playwright` are allowed; that way you can
submit your own recipe unchanged, and submitting puts it into the right folder (`stadtwerke-ulm-de` into
`recipes/de/stadtwerke-ulm/`) with the import one level deeper. The same ID as a
built-in recipe overrides it, for example for a repair; once deleted (only in the interface, under **Own**), the
built-in one applies again.

!!! warning "A recipe is code"
    Your own recipe runs with Abgeholt's permissions; there is no sandbox. Only use recipes that you or your own
    agent wrote. Other people's recipes only reach you as a built-in recipe after review and a release.

## With an agent { #mit-einem-agenten }

The repo has two skills under `.agents/skills/` (for Claude Code also under `.claude/skills/`):

| Skill | Purpose |
|---|---|
| [`browser-profile`](https://github.com/Speicherstadt/abgeholt/blob/main/.agents/skills/browser-profile/SKILL.md) | Starts a **developer browser profile** (Brave, Chrome, Chromium, Edge, Vivaldi; native, Flatpak or macOS) with debug port 9223; the Playwright MCP from `.mcp.json` attaches to it. There you sign in to the portal yourself |
| [`recipe-author`](https://github.com/Speicherstadt/abgeholt/blob/main/.agents/skills/recipe-author/SKILL.md) | Writes a new recipe or repairs a broken one |

**A new recipe**, using netcup as an example:

1. `bun run browser` starts the developer profile. Sign in to netcup there.
2. Tell your agent: “Write a recipe for netcup.”
3. The agent first checks whether the invoice [comes by e-mail](#mailweg), then whether there is an API with
   invoices. If neither, it explores the way to the invoices in the
   profile and looks at the login page in an empty browser. It never sees your credentials.
4. It writes `recipes/global/netcup/recipe.ts` and a README, adds an account in Abgeholt, takes over your session from
   the profile (`bun scripts/session-from-profile.ts <Konto-ID> netcup.de`), fetches and checks the PDFs.
5. Pull request “Rezept: netcup”.

**Repairing a broken recipe:** Give the agent the fetch's error report (log in the app or
`GET /api/v1/runs/{id}`), for example “amazon-de 1.0.0, Schritt ‚Bestellungen lesen‘: …”. It replays the path,
fixes the recipe, bumps the version and tests.

## By hand { #von-hand }

In the repo as `recipes/de/beispiel/recipe.ts` (a recipe for every country under `recipes/global/<name>/`):

```ts
import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

export default defineBrowserRecipe({
  id: "beispiel-de", // from the folder: recipes/de/beispiel/
  name: "Beispiel.de",
  version: "1.0.0", // bump with every repair
  loginUrl: "https://www.beispiel.de/login",

  async isLoggedIn({ page }) {
    await page.goto("https://www.beispiel.de/konto/rechnungen");
    return !page.url().includes("/login");
  },

  async listInvoices({ page, step }) {
    await step("Rechnungsliste öffnen", () =>
      page.goto("https://www.beispiel.de/konto/rechnungen"),
    );
    return step("Rechnungen lesen", async () => [
      // { id, date: "YYYY-MM-DD", total: cents, title, data: { … for download } }
    ]);
  },

  async download({ step, fetchFile }, invoice) {
    const { url } = invoice.data as { url: string };
    const file = await step("PDF herunterladen", () => fetchFile(url));
    return { bytes: file.bytes };
  },
});
```

A recipe's context (`ctx`) offers:

| | |
|---|---|
| `step(name, fn)` | Named step; an error in it names recipe, version and step |
| `log(text)` | Line in the fetch's log (without personal data) |
| `signal` | `AbortSignal`; when it aborts is described at `signal` in the contract (`src/recipe/contract.ts`) |
| `secrets` | Secrets of the account (API recipes, for example `token`) |
| `fetch` | API recipes only |
| `page`, `context` | Browser recipes only: own tab and context with the account's session |
| `fetchFile(url)` | Loads a URL with the session: `{ status, contentType, bytes }` |
| `download(trigger, { timeoutMs? })` | Triggers a download in the browser and returns the file; waits `timeoutMs` (default 30 seconds, at most 5 minutes) |
| `totp()`, `hasTotp` | TOTP code from the stored secret (for `login`) |
| `mail.code({ from, subject?, pattern?, label })` | Code from an e-mail: reads it from the mailbox under Settings; without a mailbox or without a mail it asks like `ask.code`. Only call it once the portal has triggered the mail |
| `ask.code(label)` | Asks the user in the app for a code, for example by SMS |

If the portal asks for a new login in the middle of a fetch (the session expired), throw
`new LoginRequiredError("…")` from the contract in `listInvoices` or `download`, directly or in a `step`. A browser
recipe then ends with “sign-in required” instead of “failed”, with the message and step in the error report.
Nothing more is loaded; invoices loaded before stay saved. The session of this fetch is not saved; the stored one
stays as it was. An API recipe has no login window: there it is an ordinary error.

Testing: `bun run start`, add an account, fetch, look at every step in the log. Then `bun run check` and a pull
request.

## Documents other than invoices { #dokumentenarten }

A recipe can fetch more than invoices, for example payout statements. It declares its additional kinds in the recipe
metadata and names one on each document; without `documentKind`, a document is an invoice (`invoice`):

```ts
export default defineApiRecipe({
  // …
  documentKinds: [{ id: "payout", label: { de: "Auszahlung", en: "Payout" } }],
  async listInvoices() {
    return [
      { id: "INV-1", date: "2026-11-01" }, // invoice
      { id: "PAYOUT-1-PDF", date: "2026-11-02", documentKind: "payout" },
      { id: "PAYOUT-1-CSV", date: "2026-11-02", documentKind: "payout" },
    ];
  },
  // …
});
```

- Kind IDs begin with a lowercase letter, continue with lowercase letters, digits and `-`, and have at most 32
  characters; `invoice` is always present and must not be declared. Every kind needs a German and an English label.
  Documents naming an undeclared kind fail the fetch with an error.
- One document is one file (an `InvoiceRef` becomes one download). PDF and CSV of the same payout are separate
  documents with their own IDs, so each is fetched once.
- Invoices accept PDF and e-invoice XML: root element `Invoice` or `CreditNote` (UBL), `CrossIndustryInvoice` (CII),
  `CrossIndustryDocument` (ZUGFeRD 1), `FatturaElettronica`, `FatturaElettronicaSemplificata` or `Facturae`. Any other
  XML or HTML, such as an error page, fails the file check, and the next run fetches the document again. Other kinds
  accept PDF and CSV; XML fails the file check.
  CSV is recognized by a `filename` ending in `.csv` and must be valid UTF-8 text without NUL bytes, not empty and
  not starting with `<` (an HTML page instead of the file fails the check); set the filename in `download`.
  Invoices with CSV fail the file check.
- Destinations receive only invoices by default. In Abgeholt you tick which kinds a destination gets; the
  [forwarding docs](weitergabe.md#arten-je-ziel) describe the rules.

## Rules { #regeln }

- No AI at runtime.
- A recipe is one file, `recipe.ts`, that imports only the contract (and types from `playwright`): at most 800
  lines, a function at most 80.
- Selectors by role and text (`getByRole`, `getByLabel`) or internal JSON endpoints of the portal, no generated CSS
  classes. Better still without language: roles without a name, links and their `href`, `data-` attributes, the JSON
  calls behind the page; text only in the language of the country folder. Exception: if the portal takes its
  language from the user's account and not from the browser (Amazon.de), the recipe reads that language too.
- The browser speaks the language of the recipe's country, with its time zone: `recipes/de/` German with Berlin time
  (`de-DE`), `recipes/uk/` British English (`en-GB`), `recipes/global/` English (`en-US`) with your computer's time
  zone. A country Abgeholt doesn't know yet gets the defaults of the browser; add it to the table in
  `src/recipe/recipe-path.ts`. Your own recipes follow the same rule by their ID.
- No personal data in the repo: no customer numbers, invoice numbers, names or recordings.
- Missing required fields are an error, not “0 invoices”: the step fails if the portal's answer lacks the list, if an
  entry has no readable date, or if an entry in the fetch period lacks its `id` or an amount the list otherwise shows.
  Entries dated before `since` may be skipped, and an explicitly empty list may stay empty. Add a test, and check that
  it fails without the check.
- Credit notes are always negative (`-Math.abs(total)`, however the portal delivers the sign). The pull request says
  whether this was checked on a real account or only on made-up data.
- Read only: never order, cancel or confirm anything.
- The recipe doesn't solve captchas; that's what the login window is for.
- Only trust endpoints from an API doc once a real fetch confirms them. At Cloudflare, for example, the documented
  PDF endpoint returns 404, while the dashboard's one works.
