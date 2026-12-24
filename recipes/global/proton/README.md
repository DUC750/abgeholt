# Proton

Paid invoices for your Proton subscription as PDF.

Fetches the invoices of a Proton account (Proton VPN, Mail, Pass, Drive) as PDF from **Account ›
Subscription › Invoices**. Only paid invoices; amounts in the invoice currency.

- **How:** the page loads the list from Proton's JSON API; the recipe reuses the headers of that
  request (session UID, app version) to page through the list and to download each PDF.
- **Sign-in:** in the login window (password, second factor). Proton has no automatic login here.
- **Not covered:** invoices of an organization (the “Organization” tab), credit notes and currency
  conversions.

Last checked: 2026-12-10
