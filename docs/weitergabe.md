---
description: Forward invoices via file webhook or e-mail – from templates for Belegt, Haben and Lexware Office, to sevDesk by e-mail, to any app with an upload or any e-mail address, with placeholders and retries.
---

# Forwarding

For every new document, Abgeholt sends the file to every enabled destination that gets the document's
[account](#konten-je-ziel) and [kind](#arten-je-ziel) (the first fetch of a new account [asks first](#erster-abruf)):
a `multipart/form-data` POST, or an [e-mail](#per-e-mail) with the file attached. **Forwarding › Add destination**
lists every way to add one:

- the [templates](#vorlagen): [Belegt](#an-belegt), [Haben](#an-haben) and [Lexware Office](#an-lexware-office);
- **Other destination (webhook)** for any app with an upload interface, such as Paperless-ngx, with all
  [fields](#ein-ziel-anlegen);
- **E-mail**, one e-mail per document to an address, for example the sevDesk [Autobox](#an-sevdesk).

![Forwarding in Abgeholt: destinations with the accounts each one gets and the delivery that is still waiting](assets/screenshots/weitergabe-hell.png#only-light)
![Forwarding in Abgeholt, dark theme](assets/screenshots/weitergabe-dunkel.png#only-dark)

**Send existing** sends all documents fetched so far that match the destination's accounts and kinds to it. For an
e-mail destination it first asks with the number of e-mails.

## The first fetch of a new account { #erster-abruf }

The first fetch of a new account often brings a whole year of documents. So that they don't all go out unasked, a new
account holds its documents back up to and including its first successful fetch, also those from fetches before it
that failed. Abgeholt stores them, but sends them to no destination, e-mail or webhook, until you answer. Under
**Accounts**, the account then shows:

> Fetched 3 documents from Telekom. Send them to “Bookkeeping” and “Tax advisor”?

- The question names exactly the enabled destinations that get the account and at least one kind of the held
  documents right now, sorted by name. Without one it doesn't show; the documents wait, and the question appears as
  soon as such a destination is added, enabled, ticked for the account or given the kind.
- **Send** sends every held document once to each of these destinations that gets its kind, as they are at the moment
  of the click. A document that already has a delivery there (for example through **Send existing**) isn't sent
  again. If no enabled destination gets the account and the kind of any held document any more at that moment (for
  example, it was switched off in another tab or its kind was unticked), **Send** sends nothing, says so and doesn't
  count as an answer.
- **Don't send, only future ones** sends nothing. The documents stay in Abgeholt, and **Send existing** on a
  destination still sends them.
- The first answer, whichever it is (apart from a **Send** without destination), releases the account for good:
  everything after it goes out as usual, and there is no second question. This also holds for an answer while a fetch of the account is still running.
- After the first successful fetch, new documents go out as usual even while the question is still open; only the
  held ones wait for the answer.
- **Send existing** while the question is open sends everything to that destination, as always; the question stays.
- While the question shows, the dot next to **Accounts** in the navigation is on. A desktop notification appears
  once per account, at the end of the first fetch (also a scheduled one) after which the question shows. If it
  only shows because a destination was added, enabled or ticked for the account later, the notification comes at the
  end of the next fetch.
- You can also answer through the [API](api.md#erster-abruf); AI assistants see the question with the number in the
  account list but can't answer it.
- Accounts from before this question are released and send as before, also those without a successful fetch.

## Which accounts a destination gets { #konten-je-ziel }

Each destination gets either **all accounts**, including accounts you add later, or only the accounts ticked for it.
Adding a destination asks for the accounts, with **All accounts, including future ones** ticked; without a tick it
can't be saved. Afterwards you change the choice from either side; every click saves right away:

- **Under Forwarding**, each destination shows its accounts: “all accounts”, their names or “No account selected”.
  **change** next to them opens the ticks of the destination.
- **Under Accounts**, each account shows under **Goes to** the destinations that get it, or “no destination”. A click
  on them opens a tick per destination.

The tick **All accounts, including future ones** of a destination has three states:

| Tick | Meaning | A click |
|---|---|---|
| ticked | all accounts, including future ones | unticks all accounts |
| dash | some accounts; new accounts aren't added | ticks all accounts |
| empty | no account: the destination gets nothing | ticks all accounts |

Unticking one account from “all” gives the dash: the other accounts stay ticked, future ones no longer come along
(with only one account, it gives an empty tick).
Ticking every account one by one gives the full tick again.

- **Unticking an account**, one by one or with the tick at the top, discards the deliveries of its documents to this
  destination that are still waiting or failed. If there are any, Abgeholt first asks with their number; cancelling
  changes nothing. Delivered ones stay under **History**. Ticking an account never asks.
- **Leaving “all accounts”** also discards the waiting and failed deliveries of documents without an account (their
  account was deleted); they count in the number, and the question says how many of them have no account.
- **A deleted account** drops out of every choice, and its waiting and failed deliveries to destinations without all
  accounts are discarded. If it was the only one, the destination shows “No account selected” and gets nothing. Its
  documents stay in Abgeholt without an account and go only to destinations with all accounts.
- Destinations from before this choice get all accounts and behave as before.

## Kinds per destination { #arten-je-ziel }

A recipe can fetch documents other than invoices, such as payout statements. Each destination chooses which kinds it
gets: under **Forwarding**, the form for a webhook, e-mail or template destination shows **Kinds** with checkboxes.
The default, also for destinations from before this choice, is only **Invoice**. Further kinds such as **Payout**
appear once a recipe declares them; no tick means the destination gets nothing of that kind. The destination card
lists the chosen kinds.

- The choice of accounts and the choice of kinds both apply: a document goes only to an enabled destination that gets
  its account and its kind.
- **Send existing** also respects the kinds: for a destination that gets only invoices it sends no other documents,
  and the count before it says how many it would send.
- Unticking a kind discards the waiting and failed deliveries of documents of that kind to this destination, after
  asking for confirmation with their number (as when unticking an account). Delivered documents stay under **History**.
  Ticking a kind never asks and never sends old documents by itself.
- The [question after the first fetch](#erster-abruf) counts only held documents that would go to an enabled
  destination, and **Send** hands each held document only to destinations that get its kind.
- CSV documents are downloaded as CSV and shown without a preview; invoices remain PDF or XML.

## From a template { #vorlagen }

A template asks only for its own fields, usually the address and a token. **Before saving, the dialog shows the
finished address** that documents and token go to. The result is an ordinary destination you can change freely
afterwards; it only remembers which template it came from (`template` in the [API](api.md)), and a later change to the
template leaves it as it is.

Each template is a folder `targets/<name>/` in the repository with `target.json` (plain JSON, no code) and a
`README.md` (where to get the token, “Last checked”). Abgeholt reads the folder at start, checks every file and skips a
broken template with a message in the log. `GET /api/v1/target-templates` lists them, for the interface and for AI
assistants.

```json
{
  "name": "Haben",
  "kind": "webhook",
  "description": { "de": "Buchhaltung: legt die Rechnungen der ausgewählten Konten als Belege an. …", "en": "Bookkeeping: files the invoices of the selected accounts as receipts. …" },
  "fields": [
    { "name": "address", "type": "url", "label": { "de": "Adresse von Haben", "en": "Address of Haben" },
      "hint": { "de": "So, wie du Haben im Browser öffnest.", "en": "As you open Haben in the browser." },
      "example": "https://haben.example.de" },
    { "name": "token", "type": "secret", "label": { "de": "API-Token", "en": "API token" } }
  ],
  "webhook": {
    "url": "{{address}}/api/v1/belege",
    "headers": { "Authorization": "Bearer {{token}}" },
    "fileField": "datei",
    "params": { "externalSource": "abgeholt", "externalId": "{{recipe}}:{{invoice_id}}" }
  }
}
```

| Key | Meaning |
|---|---|
| `kind` | `webhook`; e-mail templates are planned |
| `description`, `label`, `hint` | Texts in German and English, shown in the list and the dialog |
| `fields` | What the dialog asks for; `type` is `url`, `secret` (entered hidden, stored encrypted) or `text` |
| `webhook` | URL, headers, file field and parameters as for [another destination](#ein-ziel-anlegen) |

Abgeholt fills in the fields (`{{address}}`, `{{token}}`) once when the destination is added; the
[placeholders](#platzhalter) of the invoice stay and are replaced per invoice. When loading, it rejects a template if:

- a field is named like a placeholder of the invoice, or a placeholder is neither a field nor a placeholder of the
  invoice;
- a field does not appear in the webhook, or a `secret` field appears anywhere but in a header;
- the URL (with `url` fields filled in) breaks the [rules for the URL](#ein-ziel-anlegen) of another destination, a
  text is missing a language, or there is an unknown key.

A template describes exactly one upload per invoice, without scripts, follow-up requests or reading the response, and
never contains credentials. In the review of a new template, its URL must follow from the fields or be the documented
endpoint of the provider, and any token belongs in a field of type `secret` (which may only appear in a header).

## Other destination (webhook) { #ein-ziel-anlegen }

Under **Add destination › Other destination (webhook)**:

| Field | Meaning |
|---|---|
| URL | Where the POST goes; placeholders allowed (they are URL-encoded) |
| Headers | One header per line, `Name: value`, for example the token. Stored encrypted |
| File field | Name of the form field with the file, for example `datei` or `file` |
| Parameters | More form fields, one field per line, `name=value` |

The URL starts with `http://` or `https://` and contains no credentials (`user@` before the host); a token belongs in a
header. Header values apply to the server they were entered for: if you change the URL to another scheme, host or
port, enter them again. An empty value doesn't keep the stored one, and a change through the API that leaves out the
headers drops them. Placeholders go in the path or query, not in the host: their values come from the portals and must
not decide where the invoice and the token are sent. A destination saved before this check keeps working; it applies once the URL
changes.

## By e-mail { #per-e-mail }

Under **Add destination › E-mail** Abgeholt sends every document of the selected accounts and kinds as its own e-mail
to one address, the file attached:

| Field | Meaning |
|---|---|
| Recipient | One e-mail address |
| Subject, Text | With [placeholders](#platzhalter) |
| Different sender | Optional; empty means the default sender of the account for sending, without one its address |

The account for sending is set once under **Settings › Forwarding › Sending by e-mail** and applies to all e-mail
destinations: either the same account as the [mailbox for one-time codes](anmelden.md#codes-wahrend-eines-abrufs) (user and password are read
from there, so a new password is entered only once; the SMTP server follows the provider template of the mailbox,
and only a mailbox without a template needs its own server for sending: for a new server, enter the mailbox password
once more, since it is sent there) or an own
account: user name and password for any SMTP server, or [**Connect with Microsoft**](anmelden.md#microsoft-send) for
Outlook.com and Microsoft 365, which needs no mailbox. **Default sender** (optional) applies to every e-mail destination
without its own sender. While no account for sending is set up, the destination dialog links to these settings in a new
tab, so your entries stay. The server entered for a mailbox without a template applies only while the mailbox stays on the same
IMAP server: if the mailbox moves to another server, Abgeholt sends nothing until you enter the server for sending
again; a new user or password on the same IMAP server changes nothing. A mailbox [connected with
Microsoft](anmelden.md#microsoft) sends with the same connection: personal addresses
(Outlook.com, Hotmail, Live, MSN) through `smtp-mail.outlook.com`, Microsoft 365 through `smtp.office365.com`, both on
port 587 (the same applies to an own account connected with Microsoft). Port 465 uses TLS from the start, every other
port requires STARTTLS. **Send test e-mail** sends a message from the default sender to the account's own address. User,
password and the tokens from Microsoft are stored encrypted like the mailbox. A stored password applies to its
server: if you change the server of your own account, enter the password again; passwords and tokens never come back
through the interface or the API.

Many providers reject a sender other than the account's address or rewrite it (Gmail, for example). Enter a
different sender only if your provider allows it for your account.

Some accounting apps take receipts by e-mail at a personal address and only accept messages from a sender you
registered there, like the [sevDesk Autobox](#an-sevdesk).

## Invoices that arrive by e-mail { #rechnungen-per-mail }

Many portals send the invoice as an attachment, some only after you switch that on in the billing settings. For these
you need no recipe and no Abgeholt: a rule in your mailbox sends the e-mail straight to the upload address of your
bookkeeping or receipt app. Abgeholt itself [doesn't import e-mail](plan.md#bewusst-nicht-in-abgeholt), so these
invoices don't show up in the app or under **Deliveries**. An e-mail that only links to the portal doesn't count; there
you need a [recipe](rezepte.md).

1. In the portal, switch on invoices by e-mail and check that the next one really has the file attached.
2. Look up the upload address of your app and which senders it accepts.
3. In your mailbox, create a rule for the portal's sender address that sends these e-mails to the upload address.
4. Check with the next invoice that it arrived in your app.

Which sender arrives depends on the mail program and the kind of rule, and upload addresses often accept only known
senders. In Outlook, a **forwarded** message appears to come from you, a **redirected** one from the original sender
([Microsoft](https://support.microsoft.com/en-us/outlook/mail/use-rules-to-automatically-forward-messages)). A rule
called “forward” in another program may keep the portal as sender, so check which address your app receives.

| App | Upload by e-mail |
| --- | --- |
| sevDesk | `autobox@sevdesk.email`; the sender must be the address you are registered with ([sevDesk help](https://hilfe.sevdesk.de/de/articles/9453113-belege-erfassen)) |
| Lexware Office | your own address under **Belegempfang** (version XL), with up to 20 approved senders; the invoice must be attached as a file ([Lexware help](https://help.lexware.de/de-form/articles/617012-automatischen-belegempfang-per-e-mail-einrichten)) |
| DATEV Unternehmen online | **DATEV Upload Mail** ([DATEV help](https://apps.datev.de/knowledge/redirects/v1/hilfe/1007550)) |

Gmail forwards to an address only after it is confirmed with the message Google sends *to that address*
([Gmail help](https://support.google.com/mail/answer/10957)). If you can't get that message out of your app, Gmail
won't forward there; forward those invoices by hand.

## Placeholders { #platzhalter }

| Placeholder | Value |
|---|---|
| `{{recipe}}` | Recipe ID, e.g. `amazon-de` |
| `{{recipe_name}}` | Name of the recipe, e.g. `Amazon.de` |
| `{{account}}` | Name of the account |
| `{{invoice_id}}` | ID of the invoice at the portal |
| `{{date}}` | Invoice date, `YYYY-MM-DD` |
| `{{title}}` | Title of the invoice (empty if the portal gives none) |
| `{{filename}}` | File name with extension |

Abgeholt rejects unknown placeholders when saving, including misspelled ones such as `{{Recipe}}` or
`{{invoice-id}}`: anything made of ASCII letters, digits, `_` and `-` in double braces counts as a placeholder. Spaces
around the name are allowed: `{{ recipe }}` is replaced, `{{ Recipe }}` is rejected. Other content in braces, such as
`{{Empfänger}}` or `{{$json.id}}`, is not a placeholder and stays as it is. A destination saved earlier with a
misspelled placeholder keeps sending it literally until you change that value.

In a header, line breaks and other control characters except tabs become a space once the placeholders are filled in,
because a header must not carry them (RFC 9110, section 5.5); spaces and tabs at the start and end of the value are
dropped. A header value with characters beyond Latin-1, such as `€` or an emoji, is sent entirely as UTF-8, so a
destination that reads UTF-8 sees the original text; a destination that reads headers as Latin-1 sees `März 10 €` as
`MÃ¤rz 10 â¬` and has to decode it as UTF-8 itself. Any other value is sent as Latin-1.

## Retries { #wiederholung }

| Response of the destination | Result |
|---|---|
| 2xx | delivered |
| 409 | delivered: the destination already has the file (this is how Belegt and Haben report the same file) |
| 5xx, 408, 425, 429, no connection | new attempt after 1 min, 5 min, 30 min, 2 h, 6 h, 24 h; then failed |
| other 4xx (for example 401: token expired) | failed, with no further attempt |

For e-mail destinations the SMTP response decides (RFC 5321): `250` is delivered, a temporary error (`4xx`, no
connection, no account for sending yet) is retried on the same schedule, a permanent one (`5xx`, for example `550`
unknown recipient or `535` wrong password) fails right away. The response shows only the code and the server's text.

If a delivery cannot be prepared, for either kind of destination, it fails right away with no further attempt and the
other deliveries go on: for example when the invoice file is missing, the headers cannot be decrypted or the URL or
request cannot be built.

Under **Deliveries**, failed and waiting deliveries are listed with the last response, if there is one, and the time of
the next attempt; **Send now** sends one right away and says whether it arrived. Delivered ones are folded up below
under **History**. Each of the three states shows its newest 200.

## To Belegt { #an-belegt }

**Add destination › Belegt** fills everything in; you only enter the address and token. [Belegt](https://belegt.store/)
is the Speicherstadt document archive: audit-proof with retention periods under GoBD (German bookkeeping rules), text
recognition, search and auditor access. In Belegt, create an API token with the “schreiben” (write) permission under
**Quellen › Schnittstelle** for this.

| Setting | Value |
| --- | --- |
| URL | `https://<belegt>/api/dokumente` |
| Header | `Authorization: Bearer <Token>` |
| File field | `datei` |

The invoices arrive in Belegt's inbox, as originals and unchangeable; workflows sort them by tags, document type and
correspondent. Belegt stores the same file only once and responds with `409`, which counts as delivered here;
sending again is safe (see [Belegt's REST API](https://belegt.store/api.html)).

## To Haben { #an-haben }

**Add destination › Haben** fills everything in; you only enter the address and token. In Haben, create a token
under **Einstellungen › KI-Assistenten und API** with only the permission “Belege lesen und hochladen”
(`belege:anlegen`) for this.

| Setting | Value |
| --- | --- |
| URL | `https://<haben>/api/v1/belege` |
| Header | `Authorization: Bearer <Token>` |
| File field | `datei` |
| `externalSource` | `abgeholt` |
| `externalId` | `{{recipe}}:{{invoice_id}}` |
| `dateiname` | `{{recipe}} {{date}} {{invoice_id}}` |

The invoices land in Haben under **Belege** as “Zu prüfen” (to review); Haben reads e-invoices directly, PDFs with
AI if you want. Haben creates every file and every reference only once – sending again is safe. Haben only accepts
these fields; an extra parameter leads to `400` (see [Haben's REST API](https://haben.app/api.html#belege)).

## To Lexware Office { #an-lexware-office }

**Add destination › Lexware Office** asks only for the API key; the address is fixed, the documented
[files endpoint](https://developers.lexware.io/docs/#files-endpoint) of Lexware Office. Create the key at
[app.lexware.de/addons/public-api](https://app.lexware.de/addons/public-api): choose a key with individual permissions
(“Schlüssel mit individuellen Berechtigungen”) and tick only “Belegbilder hochladen” (upload voucher images); that is
all the template needs. Revoke the key there when you no longer need it.

| Setting | Value |
| --- | --- |
| URL | `https://api.lexware.io/v1/files` |
| Headers | `Authorization: Bearer <API key>`, `Accept: application/json` |
| File field | `file` |
| `type` | `voucher` |

The invoices appear in Lexware Office under **Belege** as “Zu prüfen” (to review). Limits of the endpoint:

- at most 5 MB per file, only pdf, jpg, png and xml;
- at most 2 requests per second; a `429` is retried later like every [temporary error](#wiederholung);
- **duplicates by checksum:** Abgeholt sends every invoice to a destination once; **Send existing** skips invoices
  that already have a delivery there, and an invoice that has arrived can't be sent again. If the same file still
  reaches Lexware Office a second time, for example from a second installation, Lexware Office recognizes it by its
  checksum, returns the existing file and voucher and discards the upload
  ([upload a file](https://developers.lexware.io/docs/#files-endpoint-upload-a-file)). Only a file with different
  content becomes a new voucher.

## To sevDesk { #an-sevdesk }

sevDesk has no endpoint that takes a file and creates the voucher in one request (it takes two:
`Voucher/Factory/uploadTempFile`, then `Voucher/Factory/saveVoucher`), so there is no template for it.

**Recommended: by e-mail to the Autobox.** Add an [e-mail destination](#per-e-mail) with your Autobox address
from sevDesk as the recipient. sevDesk only accepts e-mails from a sender registered there: if the address of your
account for sending is not registered, enter the registered one as the different sender, if your provider allows it.
No intermediate step, no code.

**Only if e-mail does not work: an intermediate step** outside Abgeholt that makes the two requests, for example
[n8n](https://n8n.io/) (any tool with a webhook will do). The workflow below takes the invoice from Abgeholt, uploads
the file and creates a draft voucher (status `50`) that you complete in sevDesk; nothing is read from the invoice.

1. In n8n, import the workflow (**Import from File** or paste) and create two **Header Auth** credentials: one for
   the webhook (name `Authorization`, a long random value), one with your sevDesk API token (name `Authorization`,
   value the token without `Bearer`). Select them in the three nodes.
2. Activate the workflow and copy the production URL of the node **Invoice from Abgeholt**.
3. In Abgeholt, add an **Other destination (webhook)** with that URL, the header `Authorization: <value from step 1>`,
   file field `file` and the parameter `date={{date}}`.

The tax rule `9` in **Create draft voucher** stands for deductible expenses; change it if your vouchers need
another. If sevDesk rejects the voucher, n8n answers with an error and Abgeholt tries again, so the file can be
uploaded a second time. This example has not been tested against a real sevDesk account.

```json
{
  "name": "Abgeholt to sevDesk",
  "nodes": [
    {
      "name": "Invoice from Abgeholt",
      "type": "n8n-nodes-base.webhook",
      "typeVersion": 2,
      "position": [0, 0],
      "parameters": {
        "httpMethod": "POST",
        "path": "abgeholt-sevdesk",
        "authentication": "headerAuth",
        "responseMode": "lastNode",
        "options": {}
      }
    },
    {
      "name": "Upload file",
      "type": "n8n-nodes-base.httpRequest",
      "typeVersion": 4.2,
      "position": [220, 0],
      "parameters": {
        "method": "POST",
        "url": "https://my.sevdesk.de/api/v1/Voucher/Factory/uploadTempFile",
        "authentication": "genericCredentialType",
        "genericAuthType": "httpHeaderAuth",
        "sendBody": true,
        "contentType": "multipart-form-data",
        "bodyParameters": {
          "parameters": [{ "parameterType": "formBinaryData", "name": "file", "inputDataFieldName": "file" }]
        },
        "options": {}
      }
    },
    {
      "name": "Create draft voucher",
      "type": "n8n-nodes-base.httpRequest",
      "typeVersion": 4.2,
      "position": [440, 0],
      "parameters": {
        "method": "POST",
        "url": "https://my.sevdesk.de/api/v1/Voucher/Factory/saveVoucher",
        "authentication": "genericCredentialType",
        "genericAuthType": "httpHeaderAuth",
        "sendBody": true,
        "specifyBody": "json",
        "jsonBody": "={{ JSON.stringify({ voucher: { objectName: 'Voucher', mapAll: true, voucherDate: $('Invoice from Abgeholt').item.json.body.date, status: 50, creditDebit: 'C', voucherType: 'VOU', taxRule: { id: 9, objectName: 'TaxRule' } }, filename: $json.objects.filename }) }}",
        "options": {}
      }
    }
  ],
  "connections": {
    "Invoice from Abgeholt": { "main": [[{ "node": "Upload file", "type": "main", "index": 0 }]] },
    "Upload file": { "main": [[{ "node": "Create draft voucher", "type": "main", "index": 0 }]] }
  }
}
```

Sources: [sevDesk API](https://api.sevdesk.de/#tag/Voucher/operation/voucherFactorySaveVoucher) (`saveVoucher`,
`uploadTempFile`, status `50` for a draft).
