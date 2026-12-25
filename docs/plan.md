---
description: The plan behind Abgeholt – recipes, skills, browser and sign-in, interfaces, technologies and phases.
---

# Abgeholt – plan

Fetches invoices from online portals and forwards them through open interfaces. Runs on the user's machine,
headless in the background. Integrations come from the community.

## Flow { #ablauf }

1. Develop: an agent with Playwright MCP on the developer browser profile (remote debugging) goes through the
   click path once and writes a recipe.
2. Use: the app starts a Chromium itself and runs the recipe headless, deterministically, without an LLM, and
   stores the invoice.
3. If a recipe breaks, the agent repairs it → pull request.

## Browser and sign-in { #browser-und-anmeldung }

- **Fetches run headless.** Abgeholt starts the browser itself (an installed Chrome, Edge, Brave or Chromium,
  otherwise Playwright's Chromium) and closes it afterwards; the user doesn't start anything.
- **Session per account:** each account has its own browser context; cookies and local storage
  (`storageState`) are stored encrypted on the account. That way several accounts at the same portal work too.
- **Signing in, in this order:**
  1. Session valid (`isLoggedIn`) → fetch.
  2. Credentials stored on the account and the recipe supports `login` → sign in automatically and invisibly;
     Abgeholt generates the TOTP code from the stored secret.
  3. Otherwise, or with captcha, SMS code, passkey → “sign-in required”. The “Sign in” button opens a
     visible window with the portal's login page; the user signs in themselves, Abgeholt stores the session
     and closes the window.
- The default is the login window (no password in the app); credentials are optional, for fully automatic
  fetches. The UI asks for a code by SMS/mail during a fetch in a dialog (`ctx.ask.code`).
- If a portal blocks headless, the recipe marks itself with `headless: false`.
- Later on a server: fetches headless; for signing in, transfer the session from your own computer or show the
  login window remotely.

## Recipes { #rezepte }

One folder per portal, no central list, sorted by country (`recipes/global/` for every country); the ID comes from
the path (`recipes/de/amazon/` is `amazon-de`). The country decides the browser's language and time zone and shows in
the catalog, as a badge and a filter:

```
recipes/de/amazon/
  recipe.ts
  README.md    requirements (2FA …), line “Last checked: YYYY-MM-DD”; German for a recipe under de/
```

| Type | When | Technique |
|---|---|---|
| API recipe | Portal has an API | `fetch`, token as a secret – always preferred |
| Browser recipe | no API | Playwright, own context per account, headless |

Contract:

```ts
listInvoices(ctx, { since })  // → [{ id, date, total?, title?, data }]
download(ctx, invoice)        // → PDF or XML (XRechnung)
isLoggedIn(ctx)               // browser recipes only
loginUrl                      // browser recipes: login page for the window
login(ctx, zugang)            // optional: user, password, ctx.totp()
// plus: id, name, version, secrets?, hosts?, headless?
```

Rules: no LLM at runtime · selectors by role/text or internal JSON endpoints ·
named steps (an error says where) · no personal data in the repo · credentials only
encrypted on the account, the agent doesn't see them.

## Skills { #skills }

**`browser-profile`** (for development, not for users) – create a separate profile for any Chromium
browser (Brave, Chrome, Chromium, Edge, Vivaldi; native, as a Flatpak (for example Brave under
`~/.var/app/com.brave.Browser/`) or on macOS), start the browser with `--remote-debugging-port` on
127.0.0.1, `@playwright/mcp` with `--cdp-endpoint` in `.mcp.json`.

**`recipe-author`**
- New: API available? → API recipe. Otherwise explore the click path via MCP, write the recipe, test it in the
  app, PR.
- Repair: the fetch's error report (recipe, version, step) → replay the path, fix the recipe, bump the
  version, test, PR.

## Interfaces { #schnittstellen }

Abgeholt knows no other apps.

- **REST** `/api/v1` with OpenAPI: recipes, accounts, fetches, invoices (also for its own UI)
- **Forwarding via file webhook**, like the “Webhook” workflow action of Paperless-ngx: for every
  new invoice a `multipart/form-data` POST with the file. URL, headers and parameters are freely
  configurable, with placeholders (`{{recipe}}`, `{{invoice_id}}`, `{{date}}`, `{{title}}`).
  A destination can be added more than once; failed attempts are retried.

**Haben** needs no change for this. It already has `POST /api/v1/belege` for tools “that fetch invoices
from a mailbox or customer portal” (docs/api.md in Speicherstadt/haben):

| Setting | Value |
|---|---|
| URL | `https://<haben>/api/v1/belege` |
| Header | `Authorization: Bearer <Token mit belege:anlegen>` |
| File field | `datei` |
| `externalSource` | `abgeholt` |
| `externalId` | `{{recipe}}:{{invoice_id}}` |
| `dateiname` | `{{recipe}} {{date}} {{invoice_id}}` |

Haben reads e-invoices and (with AI) PDFs and creates every file and every
`externalSource`/`externalId` only once. Sending again is therefore safe.
## Technologies { #technologien }

| Purpose | Choice |
|---|---|
| Language, runtime | TypeScript strict, Bun |
| Browser control | `playwright` (`chromium.launch`, for development `connectOverCDP`), `@playwright/mcp` |
| UI | Solid 2, shadcn style without a component library as in Soll: own components on native elements (`<dialog>`, Popover API), own `cn()` and `variants()`, icons from `lucide` through an own `Icon` component (`lucide-solid` only knows Solid 1), Tailwind 4, Geist, Zinc – plain, functions first |
| Solid reference | `docs/solid-2.0/` – RFCs, `MIGRATION.md`, `CHEATSHEET.md` copied unchanged from `solidjs/solid` as in Soll; Solid code relies on it, not on memory (1.x); not part of the website |
| REST | Hono with `@hono/zod-openapi` |
| Validation | Zod |
| Database | SQLite (`bun:sqlite`) with Drizzle |
| Tests | Vitest for flow and forwarding (the request to Haben checked against its upload schema); no fake portals: recipes are checked on the real portal in the browser profile (skill `recipe-author`) |
| Lint, format | Biome, `tsc --noEmit` |
| Docs | Zensical as in Haben (`mkdocs.yml`, `requirements-docs.txt`, `.github/workflows/docs.yml`) |
| CI, release | Workflows from `firsttris/workflows`; tests in the official Playwright image |
| App on the computer | a single file from `bun build --compile` (`scripts/app.ts`), interface in its own window in the app mode of an installed Chromium (also Flatpak) or as a tab; no desktop framework (see “As an app on the computer”) |
| AI assistants | MCP server with `@speicherstadt/mcp` (`@modelcontextprotocol/server`) as in Haben, API tokens also for REST |

## Phases { #phasen }

An app with a simple UI from the start; what matters are the functions, not the looks.

| | |
|---|---|
| 1 | Both skills, recipe contract; app (Hono server, REST, SQLite, plain Solid UI): run recipes, download and show invoices; don't download already fetched invoices (recipe + invoice ID) again |
| 2 | Pilot recipes: GitHub, Smartmobil, Amazon.de (browser), one API recipe (candidate: Cloudflare) |
| 3 | File webhook with retries → hand-off to Haben |
| 4 | Regular fetching, 2FA (TOTP), recipe CI (schema, lint, PII check), repair PRs by agent |
| 5 | Expand the UI; MCP server and API tokens as in Haben (done) |
| 6 | App on the computer: one file per system, `abgeholt install` with autostart, window in app mode, schedule, desktop notifications, release workflow (done) |
| 7 | Develop recipes from the app: catalog, own recipes in the data folder, MCP tools `recipe_*` and `portal_*` with the “develop” permission (done); submitting as a pull request from the app with device flow (done) |
| later | own download of Chromium if no browser is installed; home server with login as in Haben and a live view for signing in to portals |

## As an app on the computer { #als-app-auf-dem-rechner }

**Decision (December 2026):** Abgeholt runs on the user's machine, not in the cloud and for now not on a server.
Signing in and fetching belong in the same place: portals bind sessions to browser and IP (Cloudflare rejected a
taken-over session for Claude), data center IPs get more captchas, passkeys are tied to the device.
GetMyInvoices went the same way and offers a desktop app next to the cloud that fetches locally and only uploads the
finished invoices. With us they go via file webhook to Haben, wherever Haben runs.

**Form:** no desktop framework, but one executable file per system (`bun run app`, in the release for Linux,
Windows, macOS). It contains server, interface, recipes, destination templates and migrations.
- `abgeholt install` copies it to a fixed location and sets up the start at login (systemd user service,
  Run key, LaunchAgent) as well as a start menu entry (`abgeholt open`: interface as a window in Chromium's app mode or as a tab, configurable); `abgeholt uninstall` removes that, the data stays.
- The interface opens in its own window (`--app`, own profile in the data folder) or as a tab, configurable.
- Data in the system's folder (`~/.local/share/abgeholt`, `%LOCALAPPDATA%\Abgeholt`,
  `~/Library/Application Support/Abgeholt`).
- Portals are opened by an installed Chrome, Edge, Brave or Chromium (a completely normal browser for the portals),
  otherwise Playwright's Chromium. Browsers as a Flatpak or Snap can't be remote-controlled; for the interface
  window, a Flatpak is enough too, after Playwright's Chromium (under Wayland a Flatpak reports its own app ID, and
  the taskbar then shows its icon).
- Hint about new versions: at most one anonymous request a day to the GitHub releases, can be switched off; nothing
  is installed automatically ([details](schnellstart.md)).
- “Fetch automatically” schedule (daily at a set time, missed fetches caught up at start) and desktop notifications
  with built-in tools (`notify-send`, toast via PowerShell, `osascript`) when an account needs a sign-in or code.

**Rejected:** Tauri (like Schreibzeug) brings a Rust toolchain and a sidecar for the Bun server;
Electrobun has needed its own, very young toolchain (Hutch) since version 2 and depends on one developer;
Electron would mean porting the server to Node and a large app. An iframe of the portals doesn't work (embedding
forbidden, cookies would end up in the wrong browser).

**Open:** If no browser is installed, Abgeholt doesn't download Chromium itself yet (Playwright's installer doesn't
run in the compiled file); until then, the fetch names what to install. Signing the files for
Windows and macOS (otherwise the system warns on the first start).

## Deliberately not in Abgeholt { #bewusst-nicht-in-abgeholt }

- **E-mail import:** Haben already fetches receipts itself via IMAP, with sender approval. Without Haben, a mailbox
  rule [forwards such invoices](weitergabe.md#rechnungen-per-mail) to the bookkeeping.
- **Reading invoice data, duplicates, archive:** Haben does that.
