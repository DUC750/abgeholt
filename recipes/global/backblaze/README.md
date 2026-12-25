# Backblaze

Invoices for Backblaze Computer Backup and B2 Cloud Storage as PDF.

Fetches every paid invoice from **My Settings › Billing** (tabs **Online Backup** and **B2 Cloud Storage**), year by
year. Backblaze only offers a print page ("View and Print"), which the recipe prints as PDF with the title "Invoice".
Amounts in USD. The estimate for the running B2 month is skipped until it is billed.

- **Name and address:** Backblaze leaves them blank on the print page and does not store them. Enter them in the
  account in Abgeholt; the recipe fills them into the fields **Company** and **Other** of every invoice. A comma in
  the address starts a new line. Without them the download stops with an error.
- **Sign-in:** in the login window, with the second factor if it is on. There is no automatic login.
- **Not checked:** refunds, and invoices of Business Groups, because the test account has none.

Last checked: 2026-12-25
