# Booking.com

Booking.com commission invoices for your property as PDF.

Fetches the commission invoices Booking.com issues to your property, as PDF from the extranet (**Finance ›
Invoices**, tab **Payments to Booking.com**); not yet the payout statements and payouts.

- **Sign-in:** in the login window, including the second factor. Automatic login is not built in. Booking.com asks
  for confirmation again from time to time. If it happens in the middle of a fetch, the fetch ends with “sign-in
  required”: sign in again; the next fetch picks up what is missing. Known limit: if Booking.com asks for the
  confirmation only for Finance, the login window cannot show it. Then every fetch ends with “sign-in required”
  again, and signing in again does not help; please
  [report it as an issue](https://github.com/Speicherstadt/abgeholt/issues).
- **Permission:** the login needs access to **Finance** for the property. Without it the fetch fails with a message
  instead of reporting “no invoices”.
- **Several properties:** the recipe fetches the invoices of every property linked on the group homepage. If the
  Finance permission is missing for any of them, the fetch fails, says for how many, and downloads nothing. Compare
  the number of properties in the log on your first fetch: this has only been checked with a single property.
- **Years and language:** all years the invoice page holds are covered; invoices from before 2024 have not been
  checked on a real account (Booking.com treats “2018 and earlier” separately). The language of the PDF does not
  follow the extranet language (checked with a property in Germany: German).
- **Credit notes and other kinds:** only the kind seen on a real account (the monthly commission invoice) is
  supported. Credit notes and any other kind have not been seen; if one is dated within the fetched period, the
  fetch fails and names the kind.
- **Read only:** the recipe opens pages and downloads PDFs; it clicks nothing and changes nothing.

Last checked: 2026-12-09
