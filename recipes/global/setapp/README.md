# Setapp

Fetches the receipts of the Setapp membership from **Purchases › Setapp Membership › Receipts**. Setapp bills
through Paddle: every receipt is a Paddle invoice page, which the recipe prints as PDF. Amounts in the account
currency (often USD).

- **Sign-in:** Setapp signs in through MacPaw ID (`id.macpaw.com`), either in the login window or
  automatically with the email address in **User name or e-mail** and one of two ways in **Password**:
  - your MacPaw ID password, or
  - the word `code`: MacPaw ID then sends a one-time code from `support@macpaw.com`. Abgeholt reads it from the
    mailbox under Settings, otherwise it asks for it.

  If MacPaw ID rejects the password, the recipe falls back to a code. Accounts set up before MacPaw ID with any
  text as password should change it to `code` or the real password: each rejected password counts at MacPaw ID. It skips the offer to add a passkey. It does
  not accept new MacPaw terms of use, nor does it solve a captcha: for both, log in once in the login window.
  Accounts that sign in with Google, Apple or a passkey use the login window
  ([#144](https://github.com/Speicherstadt/abgeholt/issues/144)).

Last checked: 2026-12-21
