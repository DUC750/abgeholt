# Claude

Your Claude subscription invoices (Pro, Max) as PDF.

Fetches the subscription invoices (Pro, Max) as PDF from **claude.ai › Settings › Billing**, from all
organizations of the account whose billing you may see. The PDFs come from Stripe, Anthropic's payment
provider.

- **Sign-in:** in the login window, via email link or with Google. Automatic login is not built in.
- **Not covered:** invoices for the Claude API (Console), which run through a separate account.

Checked: list and PDFs on a real account. A fetch in the app with a session from the login window is still pending;
claude.ai (Cloudflare) rejects a session taken over from another browser.

Last checked: 2026-12-01
