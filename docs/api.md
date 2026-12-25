---
description: The REST API of Abgeholt under /api/v1 – recipes (including your own), accounts, sign-in, fetches, invoices, webhooks, deliveries, settings and API tokens, with an OpenAPI description.
---

# REST API

Everything the interface can do works through the REST API under `http://localhost:4317/api/v1`. Abgeholt provides
the complete description as OpenAPI 3.1 under `/api/v1/openapi.json`.

- **Local without sign-in:** Abgeholt listens on 127.0.0.1 and rejects requests with a foreign `Host` or `Origin`,
  so that no website in the browser can call the API.
- **With an API token:** programs and AI assistants sign in with `Authorization: Bearer <Token>`, also from
  another computer; what a token may do is described under [AI assistants and API tokens](ki-assistenten.md).
- **The API never hands out secrets:** tokens, credentials and webhook headers only as names
  (`secretNames`, `headerNames`), passwords of mailbox and SMTP account only as `hasPassword`; the tokens of a
  mailbox or sending account connected with Microsoft never.
- **With a token**, only the token's permissions apply ([REST with a token](ki-assistenten.md#rest-mit-token));
  `/settings/*` and everything that changes accounts, destinations or recipes only without a token from the interface.
- **Errors** always have the form `{ "error": { "code": "…", "message": "…" } }`, with a German message. An error from
  a step of Abgeholt (such as a missing account or a refused mailbox sign-in) also carries `messageCode`, a stable
  English code for the message (such as `webhook_url_protocol` or `mailbox_auth_refused`), `params` with the values
  inserted into the message, and, where another system answered (such as the mail server in the mailbox test), its raw
  answer as `detail`. The interface translates `messageCode` and shows `detail` unchanged after it; without a code it
  shows `message`. Other errors have no `messageCode`: the input check (`validation_failed` from the schema), unknown
  paths (`not_found`), `invalid_json` (`400`: broken JSON, or an empty body sent as JSON), `unsupported_media_type`
  (`415`: on an endpoint that takes a body, a `Content-Type` other than JSON, or none while a body is sent),
  `internal_error`, `unauthorized` and `forbidden`.
  The `messageCode` values are listed in `src/server/service/error-codes.ts`.
- **Stored errors** carry the same parts. A delivery has its German `lastError` and next to it `lastErrorCode`,
  `lastErrorParams` (such as the HTTP `status`) and `lastErrorDetail`, which can hold details of the error such as the
  raw answer of the destination, otherwise `null`; deliveries that failed before these fields existed have `null`
  there. The state of the login window at an account (`login`) has `message`, `messageCode`, `params` and `detail`,
  the raw message of an unexpected error.

| Endpoint | |
|---|---|
| `GET /recipes` | List recipes (with load errors), with `origin` `builtin` or `own` |
| `GET /recipes/{id}/source` | Source (`recipe.ts`) and README of a recipe |
| `DELETE /recipes/{id}` | Delete your own recipe; an overridden built-in one then applies again |
| `POST /recipes/{id}/test` | Test run: list and download up to two as samples, save nothing; for API recipes with `accountId`. Answers with `outcome` (`passed`, `login_required`, `no_invoice`, `failed`) and `errors` as `{ step, message }` |
| `GET /recipes/{id}/submission` | Submitting as a pull request: README, test run, personal data findings, state |
| `POST /recipes/{id}/submission` | Start submitting (`findingsReviewed`); responds with the code for github.com/login/device |
| `GET /accounts` | List accounts |
| `POST /accounts` | Add an account, optionally with `startDate` ([start date](#startdatum)) |
| `GET /accounts/{id}` | Read an account, with `startDate` and the state of the login window (`login`) |
| `PATCH /accounts/{id}` | Change an account (empty secrets stay unchanged; not the start date) |
| `DELETE /accounts/{id}` | Delete an account (fetched invoices stay; its waiting and failed deliveries to destinations without `"all"` are [discarded](#konten-je-ziel)) |
| `POST /accounts/{id}/release` | Answer the [question after the first fetch](#erster-abruf): `{ "send": true }` or `false` |
| `POST /accounts/{id}/login` | Open the login window; the user signs in there themselves |
| `PUT /accounts/{id}/session` | Take over a session (Playwright `storageState`: `cookies`, `origins`) |
| `DELETE /accounts/{id}/session` | Forget the stored session |
| `GET /credential-sources` | [Credential sources](zugangsdaten-quellen.md) templates (from `credential-sources/<id>/`): name, description and README; never the command or credentials |
| `POST /accounts/{id}/runs` | Start a fetch, optionally `{ "since": "YYYY-MM-DD" }`; runs in the background |
| `POST /runs/all` | Fetch all accounts one after another |
| `GET /overview` | What needs action: accounts needing sign-in, a code, an [answer](#erster-abruf) or with errors, failed deliveries |
| `GET /runs` | List fetches, newest first |
| `GET /runs/{id}` | Read a fetch, with error report (recipe, version, step) |
| `POST /runs/{id}/answer` | Answer an open question of a fetch (code by SMS or e-mail) |
| `GET /invoices` | List documents, newest first; optionally filtered by `documentKind` |
| `GET /invoices/{id}` | Read a document, with its `documentKind`, file `kind` (`pdf`, `xml` or `csv`) and the state of its deliveries |
| `GET /invoices/{id}/file` | The document's file (PDF, XML or CSV); `?download=1` as an attachment |
| `GET /webhooks` | List destinations (`kind`: `webhook` or `email`, `documentKinds`: [which kinds](#arten-je-ziel), `template`: the template it came from, `accounts`: [which accounts](#konten-je-ziel)), with placeholders |
| `POST /webhooks` | Add a destination: a webhook, or with `kind: "email"` one e-mail per document (`to`, `subject`, `text`, `from`); optionally `template` with the ID of the [template](weitergabe.md#vorlagen) it was filled from, `accounts` (default `"all"`) and `documentKinds` (default `["invoice"]`) |
| `PATCH /webhooks/{id}` | Change a destination (empty header values stay unchanged; the kind stays), also `accounts` and `documentKinds` with `discardOpen` |
| `PUT /webhooks/{id}/accounts/{accountId}` | Tick or untick one account for a destination (`selected`, `discardOpen`) |
| `DELETE /webhooks/{id}` | Delete a destination |
| `GET /webhooks/{id}/send-existing` | How many documents of its accounts and kinds fetched so far `send-existing` would send (`count`) |
| `POST /webhooks/{id}/send-existing` | Send all documents of its accounts and kinds fetched so far to this destination |
| `GET /target-templates` | [Destination templates](weitergabe.md#vorlagen): fields to enter and the webhook with `{{field}}`, never credentials |
| `GET /deliveries` | List deliveries, with the last error (`lastError`, `lastErrorCode`, `lastErrorParams`, `lastErrorDetail`) |
| `POST /deliveries/{id}/retry` | Retry a delivery right away |
| `GET /settings/access` | Access for MCP and REST: switch, tokens (without plain text), recent calls |
| `PUT /settings/access` | Switch access on or off |
| `POST /settings/access/tokens` | Create a token with permissions (`read`, `fetch`, `develop`); the plain text is only in this response |
| `DELETE /settings/access/tokens/{id}` | Revoke a token |
| `GET /settings/mail` | Mailbox for one-time codes (without password) and templates for known providers; for a mailbox connected with Microsoft also `data.microsoft` (`clientId`, `tenant`, `needsReconnect`), and `microsoft.builtInClientId` (whether Abgeholt ships its own client ID) |
| `PUT /settings/mail` | Save the mailbox (an empty password keeps the stored one); for Microsoft (`outlook.office365.com`) no password, and only after connecting, then only address and folder change |
| `DELETE /settings/mail` | Remove the mailbox |
| `POST /settings/mail/test` | Sign in to the mailbox and open the folder |
| `POST /settings/mail/microsoft` | Connect with Microsoft (device code): `user`, optionally `folder`, `clientId`, `tenant`; returns `userCode`, `verificationUri` and `expiresIn` (seconds) |
| `GET /settings/mail/microsoft` | State of connecting: `idle`, `pending`, `connected`, `declined`, `expired` or `failed` (with `reason` `consent`, `client` or `null`, and like an error `messageCode` and `detail`) |
| `DELETE /settings/mail/microsoft` | Cancel connecting |
| `GET /settings/smtp` | Account for sending e-mail destinations (without password); for an own account connected with Microsoft also `data.microsoft` (`clientId`, `tenant`, `needsReconnect`) |
| `PUT /settings/smtp` | Save it: `source` `mailbox` (user and password of the mailbox; `host` and `port` only if the mailbox uses no provider template, and for a new such server also `password` of the mailbox) or `own` (an empty password keeps the stored one); optional `from`: default sender for e-mail destinations without their own (omitted or empty removes it) |
| `PATCH /settings/smtp` | Change only the default sender (`from`, empty removes it); the account stays, also one connected with Microsoft |
| `DELETE /settings/smtp` | Remove the account for sending |
| `POST /settings/smtp/microsoft` | Connect an own account for sending with Microsoft (device code, only `SMTP.Send`): `user`, optionally `clientId`, `tenant` and `from` (without it the stored default sender stays, empty removes it); answers like the mailbox |
| `GET /settings/smtp/microsoft` | State of connecting, like `GET /settings/mail/microsoft` |
| `DELETE /settings/smtp/microsoft` | Cancel connecting |
| `POST /settings/smtp/test` | Send a test e-mail to the account's own address |
| `GET /settings/schedule` | Fetch automatically: on or off (`enabled`), `time`, last run (`lastRun`) |
| `PUT /settings/schedule` | Set up automatic fetching |
| `GET /settings/update` | Newer version, if released (`newer`), and whether Abgeholt asks for it (`enabled`) |
| `PUT /settings/update` | Switch the hint about new versions on or off |
| `GET /settings/window` | Open as window or tab (`open`), browser found, whether Abgeholt runs as an app (`local`) |
| `PUT /settings/window` | Set open as window (`app`) or tab (`browser`) |

Example: fetch all invoices of an account since the start of 2024 and query the state.

```sh
curl -s -X POST localhost:4317/api/v1/accounts/<id>/runs \
  -H 'Content-Type: application/json' -d '{"since":"2024-01-01"}'
curl -s localhost:4317/api/v1/runs/<run-id>
```

## Invoices { #rechnungen }

`GET /invoices` lists the documents, newest first, `limit` (at most 500) and `offset` for paging. Filters, all
optional and combined: `accountId`, `recipeId`, `documentKind`, `from` and `to` (invoice date as `YYYY-MM-DD`, both
included) and `q` (part of the number, title or account name). `total` and `sums` (cents per currency) count every
match, not only the page returned; `months` and `kinds` are those of all invoices, for building a filter.

```sh
curl -s 'localhost:4317/api/v1/invoices?from=2025-01-01&to=2025-12-31'
```

`GET /invoices/export` takes the same filters and returns every match as a ZIP with the files and a CSV list;
`language=en` writes the CSV with English headings, commas and ISO dates instead of the German format. A token needs
the right **Read**, as for the list.
A browser is refused if another website starts the request, so that a link there cannot start a download.

```sh
curl -sOJ 'localhost:4317/api/v1/invoices/export?from=2025-01-01&to=2025-12-31'
```

## Start date { #startdatum }

`startDate` (`YYYY-MM-DD`) is the first day from which an account fetches invoices. The interface sets it with
**Fetch invoices** when adding an account (“Only new from today” is today, “1 year” is 365 days ago); through the API
you pass it with `POST /accounts` and read it on the account. It can't be changed afterwards: `PATCH` rejects it.

- A fetch without `since` (button, “Fetch all”, schedule, MCP) starts at the start date the first time, also after a
  failed first attempt; later ones go back 31 days before the last successful fetch, but never before the start date.
- An explicit `since` applies as given, even before the start date: that's how you fetch older invoices. A later
  one that leaves a gap after the last successful fetch doesn't move that window: the next fetch still covers it.
  Fetches from before this rule count as they did then, so updating doesn't go back for older invoices.
- Accounts without a start date (`null`, all from before this field) fetch as before: one year back the first time.
- The start date is compared with the date the recipe reports for an invoice, not with when it was fetched; Amazon
  reports the order date, so the invoice for an older order doesn't come along. An invoice that appears late with a
  date before the start date is never fetched without an explicit `since`.

```sh
curl -s -X POST localhost:4317/api/v1/accounts -H 'Content-Type: application/json' \
  -d '{"recipeId":"cloudflare","name":"Cloudflare","secrets":{"token":"…"},"startDate":"2026-12-01"}'
```

## First fetch of a new account { #erster-abruf }

A new account holds its documents back up to and including its first successful fetch and asks before they go to the
destinations; the rules are under [Forwarding](weitergabe.md#erster-abruf). The account shows the open question as
`heldInvoices`:

```json
"heldInvoices": { "count": 3, "targets": [{ "id": "…", "name": "Tax advisor" }] }
```

`count` is the number of held documents that would go to at least one enabled destination, by account and kind;
`targets` are those enabled destinations. Without such a held document, without such a destination, or once
answered, `heldInvoices` is `null`. Such an account counts in `accountsNeedingAttention` of `GET /overview`.

- `POST /accounts/{id}/release` answers it: `{ "send": true }` is **Send**, `{ "send": false }` is **Don't send,
  only future ones**. The response is `{ "queued": n, "targets": [{ "id": "…", "name": "…" }] }`: the number of new
  deliveries and the enabled destinations of the account at the moment of the request that get at least one held
  document, with ID and name only; for `false`, `0` and an empty list. Each held document is handed only to
  destinations that get its kind. When the account is released and what happens after that is described under
  [Forwarding](weitergabe.md#erster-abruf).
- An unknown account gives `404` (`not_found`, `messageCode` `account_not_found`), an account already released
  `409` (`conflict`, `messageCode` `account_already_released`); neither sends anything.
- `{ "send": true }` when no enabled destination gets the account and the kind of any held document gives `409`
  (`conflict`, `messageCode` `release_no_target`): nothing is sent and the account is not released, so the question
  appears again once such a destination gets it. `{ "send": false }` releases the account even then.
- With a token the answer is `403`, as for everything that changes accounts (see above).

```sh
curl -s -X POST localhost:4317/api/v1/accounts/<id>/release \
  -H 'Content-Type: application/json' -d '{"send":false}'
```

## Accounts per destination { #konten-je-ziel }

`accounts` on a destination is `"all"` (all accounts, including future ones and invoices whose account was deleted)
or a list of account IDs; an empty list means the destination gets nothing ([Forwarding](weitergabe.md#konten-je-ziel)).
A list stays a list even if it names every account.

- `POST /webhooks` and `PATCH /webhooks/{id}` take `accounts`; without it, `POST` means `"all"` and `PATCH` keeps the
  choice. An unknown or duplicate ID, or a value of another type, is rejected with `400` and `code`
  `validation_failed` (for an unknown or duplicate ID, `messageCode` is `target_account_unknown` or
  `target_account_duplicate`, the ID in `params.id`), and nothing is saved, not even the other fields of the same
  request. An account deleted at the same moment counts as unknown.
- `PUT /webhooks/{id}/accounts/{accountId}` with `{ "selected": true }` or `false` changes one account, as a click on
  its tick does: unticking one from `"all"` keeps all other accounts, and ticking the last missing one turns
  the list into `"all"`. An unknown account gives `400` as above, an unknown destination `404` (`not_found`).
- If a new choice drops deliveries that are waiting or failed, the answer is `409` with `code` `conflict`,
  `messageCode` `target_discards_open_deliveries`, their number in `params.count` and, of these, the number of
  invoices without an account in `params.withoutAccount`; nothing changes. Repeat the request with
  `"discardOpen": true` to discard them; delivered ones stay. Which deliveries drop, also when an account is deleted,
  is described under [Forwarding](weitergabe.md#konten-je-ziel). Between the `409` and the repeat a fetch may add
  deliveries, which are then discarded too.

```sh
curl -s -X PUT localhost:4317/api/v1/webhooks/<id>/accounts/<account-id> \
  -H 'Content-Type: application/json' -d '{"selected":false,"discardOpen":true}'
curl -s -X PATCH localhost:4317/api/v1/webhooks/<id> \
  -H 'Content-Type: application/json' -d '{"accounts":"all"}'
```

## Kinds per destination { #arten-je-ziel }

`documentKinds` on a destination is a list of kind IDs: `invoice` and the kinds recipes declare; an empty list means
the destination gets nothing of any kind ([Forwarding](weitergabe.md#arten-je-ziel)). Existing destinations and new
ones without `documentKinds` get only `["invoice"]`.

- `POST /webhooks` and `PATCH /webhooks/{id}` take `documentKinds`; without it, `PATCH` keeps the choice. A kind ID
  begins with a lowercase letter, continues with lowercase letters, digits and `-`, and has at most 32 characters.
  An invalid ID gives `400` with `code` `validation_failed` and `messageCode` `target_kind_invalid`, a duplicate
  `400` with `target_kind_duplicate`; a wrong type or more than 100 entries fails the schema check without a
  `messageCode`.
- Removing a kind works like unticking an account: if waiting or failed deliveries of that kind would be discarded,
  the answer is `409` `target_discards_open_deliveries` with `params.count` and `params.withoutAccount`; repeat with
  `"discardOpen": true` to discard them. Delivered ones stay. `accounts` and `documentKinds` in one request are
  checked together.
- `GET /invoices?documentKind=payout` filters the document list; `GET /recipes` lists each recipe's declared
  `documentKinds` with German and English labels. Documents always carry `documentKind`; their `kind` remains the file
  format (`pdf`, `xml`, `csv`). A CSV file is served as `text/csv; charset=utf-8`.
- `send-existing` and its count only include documents of the destination's accounts and kinds; the
  [first-fetch question](#erster-abruf) likewise counts only held documents that would go to an enabled destination.

```sh
curl -s -X PATCH localhost:4317/api/v1/webhooks/<id> \
  -H 'Content-Type: application/json' \
  -d '{"documentKinds":["invoice","payout"],"discardOpen":true}'
curl -s localhost:4317/api/v1/invoices?documentKind=payout
```
