# Skool

Invoices for your paid Skool communities as PDF.

Fetches the invoices for paid memberships in Skool communities from **Settings › Payment history**, from every
community you pay for. Skool shows an invoice only as a web page, without a PDF button; the recipe prints it as PDF
(community, date, amount, invoice number). Amounts in the invoice's currency, usually USD.

- **Sign-in:** in the login window. Automatic login is not built in. If signing in with Google is blocked there,
  sign in with email and password (set a password in Skool first if needed).
- **Read only:** the recipe clicks exactly one thing, the “Load more” button below the payment history. Skool shows
  20 invoices at first and loads older ones only through this button; it changes nothing in your account. The recipe
  clicks it only if it sits in the invoice list and carries exactly that label (in your account's language, from
  Skool's own translations); if that is unclear, it clicks nothing. After the first fetch the fetch period is short,
  so usually no click is needed.
- **Incomplete list:** if Skool reports older invoices within the fetch period that the recipe cannot load (no clear
  “Load more” button, nothing new comes, or 50 clicks reached, about 1,000 invoices), the fetch fails with a message
  instead of reporting success.
- **Dark theme:** if your Skool account uses the dark theme, the recipe still prints the invoice light; your
  setting stays as it is.
- **Not covered:** payouts you receive as a community owner (Settings › Payouts).

Last checked: 2026-12-05
