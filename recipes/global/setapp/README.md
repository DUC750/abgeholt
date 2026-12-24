# Setapp

Receipts for your Setapp membership as PDF.

Fetches the receipts of the Setapp membership from **Purchases › Setapp membership › Receipts**. Setapp bills
through Paddle: every receipt is a Paddle invoice page, which the recipe prints as PDF. Amounts in the account
currency (often USD).

- **Sign-in:** in the login window, or automatically with the email address in **User name or e-mail**. Abgeholt
  only starts the automatic login when **Password** is filled too: enter any text there, the recipe does not use
  it ([#143](https://github.com/Speicherstadt/abgeholt/issues/143)). Setapp sends a one-time code from
  `support@service.setapp.com`; Abgeholt reads it from the mailbox under Settings, otherwise it asks for it. If
  Setapp shows a captcha, log in in the login window. Accounts that sign in with Google or Apple use the login
  window (not checked yet, [#144](https://github.com/Speicherstadt/abgeholt/issues/144)).

Last checked: 2026-12-09
