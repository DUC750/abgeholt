# Xentra

Subscription and insurance invoices from Xentra, with credit notes, as PDF.

Fetches the invoices Xentra issues to your account, from **Abrechnung › Rechnungen** (billing, invoices tab,
`app.myxentra.com/billing`): subscription and insurance invoices and credit notes, each as the PDF from Chargebee.
Credit notes have a negative amount.

- **Sign-in:** in the login window, with email and password. Automatic login is not built in (the login page checks
  for bots with Cloudflare). Signing in by email link doesn't work here, because the link opens in your normal browser.
- **Account:** the main account. A sub-account sees no billing in Xentra.
- **Read only:** apart from the invoices tab, the recipe clicks nothing. It changes nothing about your subscription,
  payment method or settings.
- **Long lists:** Xentra returns the list in one piece, without paging. Whether all of a long list arrives has not
  been checked (only a few invoices so far, all there): on the first fetch, compare the number with Xentra.
- **Guest names:** invoice items can name guests. The recipe doesn't put them into titles or the log; the PDF has them
  as Xentra issues it.
- **Voided and pending invoices** are not fetched.
- **Not covered:** older invoice archives, if your account has any, and the invoices you issue to your guests.

Last checked: 2026-12-08
