# Cloudflare

Receipts for your Cloudflare payments as PDF.

API recipe: fetches the receipts (PDF) from the billing history of all accounts the token has access to.

**Create a token:** <https://dash.cloudflare.com/profile/api-tokens> › *Create Token* › template
**“Read billing info”** (German “Rechnungsstellungsinformationen lesen”, permission *Account › Billing ›
Read*), accounts of your choice, TTL “no expiration”. The token can only read billing data.

Last checked: 2026-12-01
