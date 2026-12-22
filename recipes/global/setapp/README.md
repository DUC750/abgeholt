# Setapp

Fetches the receipts of the Setapp membership from **Purchases › Setapp Membership › Receipts**. Setapp bills
through Paddle: every receipt is a Paddle invoice page, which the recipe prints as PDF. Amounts in the account
currency (often USD).

- **Sign-in:** Setapp signs in through MacPaw ID (`id.macpaw.com`). Choose the method at the account:
  - **Password:** your e-mail address and MacPaw ID password.
  - **Code by e-mail:** only your e-mail address. MacPaw ID sends a one-time code from
    `support@macpaw.com`; Abgeholt reads it from the mailbox under Settings, otherwise it asks for it.
  - **Google, Apple, Passkey:** only in the sign-in window.

  The recipe skips the offer to add a passkey. It does not accept new MacPaw terms of use, nor does it solve a
  captcha: for both, sign in once in the sign-in window.

Last checked: 2026-12-21
