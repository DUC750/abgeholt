---
description: How Abgeholt signs in to portals – login window, stored session per account, automatic login with stored credentials or a credential source and TOTP, codes by SMS or e-mail.
---

# Signing in

API recipes only need a token. With browser recipes, Abgeholt signs in to the portal the way you do – and then
keeps the **session**, not your password.

## In this order { #in-dieser-reihenfolge }

1. **Session valid?** Before every fetch, the recipe checks whether the stored session is still signed in. It
   usually lasts for weeks.
2. **Sign in automatically**, if credentials are stored on the account or come from a credential source
   ([credential sources](zugangsdaten-quellen.md)) and the recipe supports login. Abgeholt generates the TOTP code
   itself from the secret.
3. **Otherwise “sign-in required”.** A click on **Sign in** opens a window with the portal's real login page. You
   sign in – with 2FA, captcha, passkey, whatever the portal wants. Abgeholt notices when it has worked, stores the
   session and closes the window. “Sign-in required” can also come in the middle of a fetch, when the recipe notices
   that the session has expired ([rule for recipes](rezepte-entwickeln.md#von-hand)).

Each account has its own session, encrypted in the data folder. That way two accounts at the same portal work too,
say a private and a business one.

## Storing credentials (optional) { #zugangsdaten-hinterlegen-optional }

Under **Accounts › Edit › Sign in automatically**, for recipes that support it, choose:

- **Enter here:** **User name or e-mail** and **Password**, and the **TOTP secret** from setting up the
  authenticator app, that is the text behind the QR code (Base32) or the `otpauth://` link. Everything is stored
  encrypted; the API only returns *that* something is stored. Leaving a field empty keeps the stored value, `-`
  deletes it.
- **From a source:** choose a **Template** and enter a **Reference**. When it has to sign in, Abgeholt fetches user
  name, password and TOTP from that source, for example the Bitwarden CLI, and stores only template and reference. See
  [Credentials from a source](zugangsdaten-quellen.md).

## Codes during a fetch { #codes-wahrend-eines-abrufs }

**By e-mail, automatically:** Under **Settings › Mailbox for one-time codes** you add a mailbox via IMAP
(templates for Gmail, GMX, web.de, Posteo, mailbox.org and Microsoft; Gmail, GMX and web.de need an app password). If a
portal sends a code by e-mail when signing in, Abgeholt waits up to two minutes for the sender's new mail and reads
the code from it. It opens the folder read-only, reads only the newest mails and changes nothing. The password is
stored encrypted like the other logins. If you change the server, enter it again. Ideally, use a mailbox or a folder that only receives such mails.

**By SMS, or without a mailbox:** The fetch shows **“waiting for you”** and the app opens a dialog. It waits up
to 10 minutes, then the fetch ends with “input needed”.

### Microsoft mailboxes { #microsoft }

Microsoft (Outlook.com, Hotmail, Microsoft 365) rejects signing in with a password, so there is no password field
for it. Abgeholt does not yet ship its own app at Microsoft, so for now you register one yourself first.

**Step 0, once: register your own app** in the [Microsoft Entra admin center](https://entra.microsoft.com)
([Microsoft's guide to registering an app](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)).
You need an Azure account with an active subscription (it can be created for free) and a directory (tenant). Members
of a tenant may register apps by default; if your company has turned off app registration for users, ask your IT
([default user permissions](https://learn.microsoft.com/en-us/entra/fundamentals/users-default-permissions)).

- Under **Entra ID › App registrations**, choose **New registration**.
- Name: for example **Abgeholt**. Microsoft shows this name when you approve the access later.
- Supported account types: **Any Entra ID Tenant + Personal Microsoft accounts**. With “Single tenant only”,
  Microsoft rejects personal accounts such as Outlook.com.
- Under **Authentication**, turn on **Allow public client flows**.
- Under **API permissions › Microsoft Graph › Delegated permissions**, add `IMAP.AccessAsUser.All`, `SMTP.Send` and
  `offline_access`. No client secret. If you only [send by e-mail](#microsoft-send), `SMTP.Send` and `offline_access`
  are enough.
- Note the **Application (client) ID**.

Then choose **Microsoft** as provider in Abgeholt, enter your address and, under **Your own app at Microsoft**, the
client ID. Leave the tenant empty (`common`, personal and company accounts) or enter your company's tenant ID or
domain. Click **Connect with Microsoft**:

1. Abgeholt shows a code and the address of the Microsoft page (`microsoft.com/devicelogin`).
2. Open the page, enter the code and sign in with your Microsoft account. Microsoft asks whether Abgeholt may read
   your mail (IMAP) and send mail (SMTP); confirm.
3. Back in Abgeholt the mailbox shows **Connected**. **Test connection** checks it.

The connection also works for [sending by e-mail](weitergabe.md#per-e-mail), you connect only once. To send with a
different Microsoft account, or without a mailbox, see [sending only](#microsoft-send). Abgeholt never sees
your password; it keeps only the tokens from Microsoft, encrypted like the other logins, and never shows them in the
interface, the API, the MCP server or a log.

- **Outlook.com:** turn on IMAP first: on outlook.com under **Settings › Mail › Forwarding and IMAP**, switch on
  “Let devices and apps use IMAP” ([Microsoft's guide to IMAP for Outlook.com](https://support.microsoft.com/en-us/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040)).
- **Company accounts (Microsoft 365):** if your company does not let users approve apps themselves, Microsoft says
  that an administrator has to approve Abgeholt. Ask your IT; afterwards connect again. Your company can also block
  IMAP or SMTP for your mailbox; then sign-in fails even with approval. You cannot turn them on yourself: an
  administrator turns on IMAP and **Authenticated SMTP** per mailbox (Microsoft 365 admin center › **Users › Active
  users** › the user › **Mail › Manage email apps**); it can take a while to apply
  ([Microsoft's guide to Authenticated SMTP](https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission)).
- **Address:** it must be exactly the account you sign in with at Microsoft. Otherwise Microsoft rejects the mailbox,
  even though **Connected** is shown.
- **No longer valid:** if the connection expires or you remove Abgeholt's access in your Microsoft account, the test
  and the fetch say so, and the mailbox offers **Reconnect**, with a note next to its buttons.

#### Sending only, without a mailbox { #microsoft-send }

If Abgeholt should only send, for example to an accounting app, you need no mailbox for one-time codes. Register the
app as in step 0, then under **Settings › Forwarding › Sending by e-mail** choose **Own account** and **Connect with
Microsoft**, enter your address and, under **Your own app at Microsoft**, the client ID. Click **Connect with
Microsoft** and confirm the code at Microsoft as above.

Abgeholt asks only for `SMTP.Send` and `offline_access`, the rights to send and to stay connected, not to read your
mailbox. The connection
is separate from the mailbox, so both can be different Microsoft accounts, and removing one keeps the other. Server
and port follow the address. A [default sender](weitergabe.md#per-e-mail) goes along when you connect; change it
afterwards and click **Save**, without connecting again. For company accounts, an administrator may have to turn on
**Authenticated SMTP** for your mailbox (see above). If the connection is no longer valid, the settings offer **Reconnect**, and deliveries
show the same message.

## On a server { #auf-einem-server }

Fetches run headless and don't need a screen. For the login window, you sign in on your own computer and transfer
the session with `PUT /api/v1/accounts/{id}/session` (Playwright `storageState`), or store credentials or use a
[credential source](zugangsdaten-quellen.md) for automatic login.
