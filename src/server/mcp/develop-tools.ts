/**
 * MCP-Werkzeuge zum Entwickeln von Rezepten (Recht „develop“): Anleitung und Vertrag, Rezept lesen, speichern und
 * testen, Portal im sichtbaren Fenster öffnen und lesen. Ein Rezept ist Code, der mit den Rechten der App läuft.
 */
import { z } from "zod";
import type { TestOutcome } from "../service/development.ts";
import { defineTool, findAccount, type McpTool, stepErrorText } from "./tool.ts";

/** Was ein Agent vor dem ersten Rezept wissen muss (Kurzfassung des Skills recipe-author), englisch wie das ganze MCP */
const GUIDE = `How to build a recipe with Abgeholt:

1. Choose an ID: the portal's name in lowercase letters, digits and -, for one country with its code at the end
   (such as stadtwerke-ulm-de, see below); without a country it does not end in - and two letters. If there is an
   API with invoices as PDF and a token, it becomes an API recipe (defineApiRecipe, token in secrets); otherwise a
   browser recipe (defineBrowserRecipe).
2. Browser recipe: portal_open with the login page. The human logs in THEMSELVES (password, captcha, second
   factor); you neither see nor type credentials and you do not solve captchas. Wait until they say they are done.
3. Use portal_page and portal_network to find the way to the invoice list and the PDF. Internal JSON endpoints
   (portal_response) are more stable than HTML; selectors by role and text, never generated classes.
   The window uses the language of the country in the ID, as the fetch will later.
4. recipe_save with recipe.ts and README.md. Examples: recipe_read tesla-de (browser, JSON), github (browser with
   login), cloudflare (API). The contract is below.
5. recipe_test until status is ok and samples show a file; check the date (YYYY-MM-DD), the amount in cents and
   stable IDs. API recipe: the human creates an account with the recipe in Abgeholt and enters the token, then
   recipe_test with account.
6. portal_close when you are done.

Rules:
- Missing required fields are an error, never “0 invoices”: the list is missing, an entry has no readable date, or an
  entry dated \`since\` or later has no id or no total the list otherwise shows. Credit notes have a negative total.
- No personal data in the recipe or the README: no names, customer numbers, invoice numbers, addresses,
  recordings. What you see in the page and the network is private.
- Read only: do not order, cancel, confirm or change settings; only navigate in the window.
- Every step has a name in the recipe's language: await ctx.step("Open invoice list", () => …), in a recipe with
  a country code in that country's language (-de: German); error messages too; identifiers in English.
- Imports only: import { defineBrowserRecipe } from "../../src/recipe/contract.ts" (or defineApiRecipe) and
  import type … from "playwright". The app provides everything else through ctx. The path is for own recipes in
  the data folder (recipe_read returns built-in ones like that too); in the repo a recipe sits one level deeper
  under recipes/<country>/<name>/ or recipes/global/<name>/, and submitting adjusts the path.
- Format as in the repo (Biome: 2 spaces, double quotes, semicolons, at most 100 characters per line, trailing newline,
  no unused imports), otherwise the pull request fails the lint. With a shell, before recipe_save, then fix what it
  reports:
  npx @biomejs/biome@2 check --write --error-on-warnings --indent-style=space --line-width=100 recipe.ts
- TypeScript in the repo uses strict mode with noUncheckedIndexedAccess (e.g. handle regex captures with \`match[1] ?? null\`
  instead of assuming \`match[1]\` is defined). Keep functions under ~80 lines (extract small helpers).
- Selectors without language where possible: roles without names, links and their href, data attributes, the JSON
  calls behind the page. Text only in the language of the country folder. The browser uses the language of the
  country in the ID (-de: German with Berlin time; no country: English en-US with the computer's time zone).
- In isLoggedIn, check \`new URL(page.url()).pathname\` rather than \`page.url().includes(…)\` (avoids false positives on
  login redirect query parameters). In listInvoices, respect \`since\` and avoid downloading every PDF during listing.
- hosts: the domains the recipe calls (shown for the review).
- Documents other than invoices: declare their kinds in documentKinds (id plus label de/en; invoice is always
  present) and set documentKind on those InvoiceRefs. Invoices are PDF or XML; other kinds may also be CSV (filename
  ending in .csv). One document is one file, so PDF and CSV are separate entries with unique IDs. Destinations get
  only invoices unless configured otherwise.
- If the recipe needs the portal's German page (German text in selectors, German date or amount formats, a German
  address such as /de/ or hl=de), the ID ends in -de, the name is the portal's name without the country (the
  catalog shows it) and the README is in German; otherwise in English.
  README: first one short sentence (at most 80 characters) on what you get, shown on the recipe card; then what the
  recipe fetches, where the invoices are in the portal, login, and at the end
  "Last checked: YYYY-MM-DD" or "Zuletzt geprüft: JJJJ-MM-TT".
- New recipes start at version "1.0.0". Repairing a built-in recipe: save it with the same ID (it overrides the
  built-in one) and raise the version.`;

/** Ergebnis von recipe_test als Hinweis für den Assistenten */
const TEST_HINTS: Record<TestOutcome, string> = {
  passed: "Passed: invoices found and downloaded as files",
  login_required:
    "Not logged in: portal_open with the login page, let the user log in, then test again",
  no_invoice: "Ran through, but without an invoice to check; set since earlier or check the list",
  failed: "Failed: step and message in errors",
};

export const DEVELOP_TOOLS: McpTool[] = [
  defineTool({
    name: "recipe_guide",
    title: "Guide: develop a recipe",
    description:
      "Read first, before you build or repair a recipe: the steps, the rules and the contract (contract.ts) " +
      "a recipe fulfils, plus the existing recipes.",
    scope: "develop",
    input: {},
    run: async (_args, { service }) => ({
      guide: GUIDE,
      recipes: service
        .listRecipes()
        .map((r) => ({ id: r.id, name: r.name, kind: r.kind, origin: r.origin })),
      contractTs: await service.contractSource(),
    }),
  }),
  defineTool({
    name: "recipe_read",
    title: "Read recipe",
    description:
      "Source (recipe.ts) and README of a recipe, an own or a built-in one, as an example or to repair it.",
    scope: "develop",
    input: { id: z.string().describe("ID of the recipe, for example tesla-de") },
    run: ({ id }, { service }) => service.getRecipeSource(id),
  }),
  defineTool({
    name: "recipe_save",
    title: "Save recipe",
    description:
      "Saves an own recipe (recipe.ts, optionally README.md) in the data folder and loads it right away; the same ID " +
      "as a built-in one overrides it. Answers with the load error if it does not load. Then recipe_test.",
    scope: "develop",
    writes: true,
    input: {
      id: z.string().describe("ID, the same as the id in the recipe"),
      source: z.string().min(1).describe("Content of recipe.ts"),
      readme: z.string().optional().describe("Content of README.md"),
    },
    run: ({ id, source, readme }, { service }) => service.saveOwnRecipe({ id, source, readme }),
  }),
  defineTool({
    name: "recipe_test",
    title: "Test recipe",
    description:
      "Test run: lists the invoices and downloads up to two as samples, without saving anything. Browser recipes use " +
      "the session from portal_open; API recipes need account (an account with this recipe and its token entered).",
    scope: "develop",
    writes: true,
    input: {
      id: z.string().describe("ID of the recipe"),
      since: z.string().date().optional().describe("Invoices from (YYYY-MM-DD); default one year"),
      account: z.string().optional().describe("Name or ID of an account with this recipe"),
    },
    run: async ({ id, since, account }, { service }) => {
      const { outcome, errors, ...result } = await service.testRecipe(id, {
        since,
        accountId: account ? (await findAccount(service, account)).id : null,
      });
      return { ...result, hint: TEST_HINTS[outcome], errors: errors.map(stepErrorText) };
    },
  }),
  defineTool({
    name: "portal_open",
    title: "Open portal in a window",
    description:
      "Opens the address in a visible window on the user's computer, with its own session per recipe (or goes " +
      "there in the open window). The human logs in, solves captchas and confirms; ask them and wait.",
    scope: "develop",
    writes: true,
    input: {
      id: z.string().describe("ID of the recipe you are developing"),
      url: z.string().url().describe("https address, such as the login page or the invoice list"),
    },
    run: ({ id, url }, { service }) => service.openPortal(id, url),
  }),
  defineTool({
    name: "portal_page",
    title: "Read page in the window",
    description:
      "Address, title and content of the page in the window as an accessibility tree (headings, text, links, buttons, " +
      "fields with roles and names): derive selectors by role and text from it.",
    scope: "develop",
    input: { id: z.string().describe("ID of the recipe") },
    run: ({ id }, { service }) => service.readPortalPage(id),
  }),
  defineTool({
    name: "portal_network",
    title: "Network of the window",
    description:
      "The window's latest requests with method, address, status and content type; by default only data (fetch, xhr) " +
      "and pages. This is where the invoice list's internal JSON endpoints show up.",
    scope: "develop",
    input: {
      id: z.string().describe("ID of the recipe"),
      filter: z.string().optional().describe("Only addresses that contain this, such as invoice"),
      all: z.boolean().optional().describe("Also images, scripts and styles"),
    },
    run: async ({ id, filter, all }, { service }) => service.readPortalNetwork(id, { filter, all }),
  }),
  defineTool({
    name: "portal_response",
    title: "Read response",
    description:
      "Content of a response from portal_network (JSON, HTML, text), shortened. Private: none of it goes into the recipe.",
    scope: "develop",
    input: {
      id: z.string().describe("ID of the recipe"),
      url: z.string().describe("Address from portal_network or a unique part of it"),
    },
    run: ({ id, url }, { service }) => service.readPortalResponse(id, url),
  }),
  defineTool({
    name: "portal_close",
    title: "Close window",
    description: "Saves the session for further test runs and closes the window.",
    scope: "develop",
    writes: true,
    input: { id: z.string().describe("ID of the recipe") },
    run: ({ id }, { service }) => service.closePortal(id),
  }),
];
