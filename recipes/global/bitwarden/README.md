# Bitwarden

Your Bitwarden subscription invoices as PDF.

API recipe: fetches the subscription invoices from the **Billing history** (Settings › Subscription) as PDF, via
the Bitwarden API with your **personal API key**.

**API key:** in the web vault under **Settings › Security › Keys › View API key**
(master password to confirm). Enter `client_id` (starts with `user.`) and `client_secret` on the account in
Abgeholt. The key only signs in to the API: **Abgeholt does not need the master password**, and the vault
stays encrypted; invoices are not.

- **Why not via the browser:** the web vault only keeps the sign-in in the open tab; every fetch would need the
  master password.
- **Only bitwarden.com** (US server); it is not set up for bitwarden.eu and self-hosted servers.
- **Unverified:** list and PDF links have been checked on a real account in the browser. Whether the API hands
  out the billing history with the API key will only show with the first fetch using a real key.

Last checked: 2026-12-01
