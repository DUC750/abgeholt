---
description: Frequently asked questions about Abgeholt – cost, passwords, redesigned portals, running on a server, terms of use, security, AI in development and whether you need Haben.
---

# FAQ

## What does Abgeholt cost? { #was-kostet-abgeholt }

Nothing (AGPL-3.0). It runs on your computer or server; AI costs only arise when writing recipes, not when
fetching.

## Do I have to give Abgeholt my password? { #muss-ich-abgeholt-mein-passwort-geben }

No. The default is the [login window](anmelden.md): you sign in on the portal's real page, and Abgeholt only
stores the session. Only if you want it to sign in again by itself after the session expires do you store
credentials and the TOTP secret – encrypted, and the API never hands them out again – or fetch them from a
[credential source](zugangsdaten-quellen.md) such as the Bitwarden CLI, so Abgeholt stores only the template and the
reference.

## What happens when a portal redesigns its page? { #was-passiert-wenn-ein-portal-seine-seite-umbaut }

Then the fetch breaks in a named step, for example “amazon-de 1.0.0, Schritt ‚Bestellungen lesen‘”. With this
error report, an agent repairs the recipe ([Developing recipes](rezepte-entwickeln.md)). API recipes break much
less often; that's why they are the first choice.

## Does it also run on a server without a screen? { #lauft-das-auch-auf-einem-server-ohne-bildschirm }

The fetches do, they run headless. Only the login window needs a screen: sign in on your own computer and transfer
the session (`PUT /api/v1/accounts/{id}/session`), or store credentials or use a
[credential source](zugangsdaten-quellen.md) for automatic login.

## Is this allowed? { #ist-das-erlaubt }

You fetch your own invoices from your own accounts, just as you would by hand. The portals' terms of use still
apply; some exclude automated access. Read them for the portals you use.

## Is it secure? { #ist-das-sicher }

The code is open; there has been no independent audit so far.

- **Protected:** sessions, tokens, credentials and webhook headers are stored only encrypted (AES-256-GCM) in your
  data folder, and the API never hands them out. Abgeholt only listens on 127.0.0.1 and rejects requests from other
  websites (different host or origin).
- **Your own recipes are code:** they run without a sandbox with Abgeholt's permissions. That's why the “Develop
  recipes” permission is never preselected for tokens, and deleting only works in the interface
  ([AI assistants](ki-assistenten.md#sicherheit)).
- **Vulnerabilities:** please report them confidentially, as described in
  [SECURITY.md](https://github.com/Speicherstadt/abgeholt/blob/main/SECURITY.md).

## Is Abgeholt developed with AI? { #wird-abgeholt-mit-ki-entwickelt }

Yes, with coding agents, but not unchecked: every change comes with tests, the
[Werkbank](https://github.com/Speicherstadt/werkbank) checks the rules on the pull request, and a human merges.
Every recipe is tested on the real portal. There is no AI at runtime.

## Do I need Haben? { #brauche-ich-haben }

No. The invoices are in your data folder and in the app, and the [file webhook](weitergabe.md) delivers to any
destination with an upload interface. With [Haben](https://haben.app/) it's just especially easy.

## And GetMyInvoices? { #und-getmyinvoices }

GetMyInvoices is a cloud service with a subscription that also fetches on your computer with a desktop app – portals
often block fetching from a data center –; the invoices then end up in its cloud. Abgeholt fetches on your
computer as well, but it is open source and free, needs no account with us, keeps the invoices in your data folder and hands
them on via file webhook to where you want them. The recipes are open – you see exactly what one does – and a missing
portal is built by your own AI agent.
