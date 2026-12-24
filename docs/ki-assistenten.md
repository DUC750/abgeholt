---
description: Control Abgeholt with Claude Code, Claude Desktop and other AI assistants via MCP – “fetch all new invoices” – and with API tokens from your own programs via the REST API.
---

# AI assistants and API tokens

Abgeholt has an MCP server, like [Haben](https://haben.app/). With it, an AI assistant like Claude Code asks about
your invoices or starts fetches: “Fetch all new invoices”, “What did Google charge this year?”,
“Why did the Amazon fetch fail?”.

## Setting up { #einrichten }

1. In Abgeholt, switch on access under **Settings › AI and API**.
2. **Create token**, give it a name (for example “Claude Code”) and choose the permissions:
    - **Read:** view accounts, invoices and deliveries, download invoices.
    - **Fetch:** start fetches, enter a code you were given, resend deliveries.
    - **Develop recipes:** write and test your own recipes, open portals in a window (see
      [Developing recipes](rezepte-entwickeln.md#aus-der-app)). Never preselected: a recipe is code that runs with
      Abgeholt's permissions. Only give this permission to your own agent.
3. The token appears **only once**. The dialog also shows the command for Claude Code:

```sh
claude mcp add --transport http abgeholt http://localhost:4317/api/mcp --header "Authorization: Bearer abg_…"
```

Other clients connect via Streamable HTTP to `http://localhost:4317/api/mcp` and send the header
`Authorization: Bearer <Token>`.

## Tools { #werkzeuge }

Descriptions and hints of the tools are in English. Some errors from Abgeholt itself, such as an unknown recipe, are
still German. Step names and error messages from a recipe stay in the recipe's language, for example German for
`amazon-de`.

| Tool | Permission | What it does |
|---|---|---|
| `overview` | Read | Accounts with last fetch and what needs action (also an open [question after the first fetch](weitergabe.md#erster-abruf), which only you can answer, under **Accounts**; named only when nothing else is due, since code, sign-in and errors come first), total and newest documents, failed deliveries |
| `accounts` | Read | All accounts with sign-in and last fetch, errors with the recipe's step; `heldInvoices` is the open [question after the first fetch](weitergabe.md#erster-abruf) with the number of held documents and the enabled destinations that get them |
| `invoices` | Read | Documents filtered by account, kind (`documentKind`), period and search text, sum in euros, link to the file; each result carries `documentKind` |
| `deliveries` | Read | Forwarding to the destinations, failed and waiting ones first |
| `fetch` | Fetch | Fetch all accounts or one account, in the background |
| `enter_code` | Fetch | Enter a code for a waiting fetch, only one you have just given |
| `resend` | Fetch | Resend a delivery right away |
| `recipe_guide` | Develop | Procedure, rules and contract (`contract.ts`) for a recipe, plus the existing recipes |
| `recipe_read` | Develop | Source and README of your own or a built-in recipe |
| `recipe_save` | Develop | Save your own recipe in the data folder and load it right away |
| `recipe_test` | Develop | Test run: list invoices, download up to two as samples, save nothing |
| `portal_open` | Develop | Open a portal in a visible window; you sign in yourself |
| `portal_page`, `portal_network`, `portal_response` | Develop | Read the page, requests and responses in the window |
| `portal_close` | Develop | Save the session, close the window |

Signing in to the portal, captchas and passkeys stay with you: for those, the assistant refers you to Abgeholt.

## REST with a token { #rest-mit-token }

The same tokens work for the [REST API](api.md), also from another computer if Abgeholt is reachable there
(`ABGEHOLT_HOST`): `Authorization: Bearer <Token>`. With **Read**, every `GET` request except the settings; with
**Fetch**, `POST /accounts/{id}/runs`, `POST /runs/all`, `POST /runs/{id}/answer` and
`POST /deliveries/{id}/retry`. In the API, the permissions are called `read`, `fetch` and `develop`. A token never changes accounts, destinations or the access itself; developing recipes is only available via MCP.

## Security { #sicherheit }

- **Off means off:** As long as access is switched off, no token works.
- **Only the fingerprint:** Abgeholt stores a token only as SHA-256, encrypted in the data folder.
- **Revoking** takes effect immediately.
- **Log:** The last 50 calls are listed under Settings, with token, tool or path, and result.
- **Limit:** at most 120 MCP messages per token per minute.
- **No browser access:** Requests to `/api/mcp` with an `Origin` header are rejected (403, protection against DNS rebinding).
- **Developing recipes means running code:** your own recipe runs with Abgeholt's permissions, there is no sandbox.
  That's why the permission is never preselected, and every own recipe is listed in the catalog under “Own” with
  source and delete. Deleting and submitting as a pull request only work in the interface, never with a token.
