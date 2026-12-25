---
title: Fetch invoices from online portals, self-hosted
description: >-
  Abgeholt fetches your invoices from online portals like Amazon, eBay, Google or Tesla and forwards them to the
  document archive Belegt, the bookkeeping app Haben or other apps. Open source, on your own computer, no subscription.
hide:
  - navigation
  - toc
---

<!-- The page to share: what Abgeholt can do, in pictures. Details are on the linked pages; the images are made
     with bun run screenshots (scripts/screenshots.ts), from made-up data. -->

<div class="showcase-hero" markdown>

<p class="showcase-kicker">Open source · on your computer · no subscription</p>

# Your invoices? <span class="showcase-akzent">Abgeholt.</span>

<p class="showcase-claim">No more portal marathon at the end of the month. Abgeholt (German for “picked up”) fetches your invoices from online portals,
from Amazon to your mobile provider, and passes them on, for example to the Belegt archive or the Haben bookkeeping. Your logins stay
with you.</p>

[Try the demo](https://speicherstadt.org/abgeholt/demo/){ .md-button .md-button--primary } [Install](schnellstart.md){ .md-button } [Tour](#rundgang){ .md-button }

<p class="showcase-hinweis">Abgeholt is in beta: check the first fetches of a new recipe by hand.</p>

</div>

<div class="showcase-shot showcase-shot--hero" markdown>
![Invoices in Abgeholt: Amazon, Cloudflare, GitHub, eBay and smartmobil by month, with date, amount and forwarding status](assets/screenshots/rechnungen-hell.png#only-light){ width="1280" height="800" }
![Invoices in Abgeholt: Amazon, Cloudflare, GitHub, eBay and smartmobil by month, with date, amount and forwarding status](assets/screenshots/rechnungen-dunkel.png#only-dark){ width="1280" height="800" }
</div>

<ul class="showcase-portale" aria-label="Portals with a recipe">
  <li>Airbnb</li><li>AliExpress</li><li>Amazon.de</li><li>Amazon Seller Central – Verkaufsgebühren</li><li>Backblaze</li><li>Bambu Lab</li><li>Bitwarden</li><li>Booking.com</li>
  <li>CHECK24</li><li>Claude</li><li>Cloudflare</li><li>ddownload</li><li>dm</li><li>eBay.de</li><li>freenet</li>
  <li>Globus</li><li>GitHub</li><li>Google</li><li>handyvertrag.de</li><li>o2</li><li>Proton</li><li>Setapp</li><li>sim.de</li><li>Skool</li>
  <li>smartmobil.de</li><li>Temu</li><li>Tesla</li><li>Xentra</li>
  <li class="showcase-portale--neu"><a href="rezepte-entwickeln.html#aus-der-app">+ your portal</a></li>
</ul>

<div class="showcase-feature" id="rundgang" markdown>
<div markdown>
<span class="showcase-kicker">Accounts</span>

## Sign in once, then it fetches on its own { #einmal-anmelden-dann-holt-es-allein }

You sign in in the portal's real window, with second factor, captcha or passkey. Abgeholt keeps the session, not
your password, and fetches every day at the time you set. It reads codes sent by e-mail from your mailbox; if an
account needs you, it notifies you on the desktop.

[Signing in](anmelden.md)
</div>
<div class="showcase-shot" markdown>
![Accounts in Abgeholt: Amazon, Cloudflare, GitHub, mobile contract and eBay with sign-in, destinations, last fetch and the next step](assets/screenshots/konten-hell.png#only-light){ width="1280" height="800" loading="lazy" }
![Accounts in Abgeholt: Amazon, Cloudflare, GitHub, mobile contract and eBay with sign-in, destinations, last fetch and the next step](assets/screenshots/konten-dunkel.png#only-dark){ width="1280" height="800" loading="lazy" }
</div>
</div>

<div class="showcase-feature showcase-feature--flip" markdown>
<div markdown>
<span class="showcase-kicker">Recipes</span>

## One recipe per portal { #fur-jedes-portal-ein-rezept }

A recipe knows the way to the invoices: through the portal's API or in the browser, step by step, with no AI at
runtime. Every invoice arrives exactly once, even on the hundredth fetch. Find your portal in the catalog and add
an account with one click.

[Recipes](rezepte.md)
</div>
<div class="showcase-shot" markdown>
![Recipes in Abgeholt as a catalog: search, filters and one card per portal](assets/screenshots/rezepte-hell.png#only-light){ width="1280" height="800" loading="lazy" }
![Recipes in Abgeholt as a catalog: search, filters and one card per portal](assets/screenshots/rezepte-dunkel.png#only-dark){ width="1280" height="800" loading="lazy" }
</div>
</div>

<div class="showcase-feature" markdown>
<div markdown>
<span class="showcase-kicker">Your portal is missing?</span>

## Your agent builds the recipe with you { #dein-agent-baut-das-rezept-mit-dir }

Right from the app, no development setup: your agent opens the portal in a window, you sign in, it finds the way to
the invoices, writes the recipe and tests it until the first PDF arrives. After that the recipe runs without the
agent, the same every month.

[Developing recipes](rezepte-entwickeln.md#aus-der-app)
</div>
<div class="showcase-shot" markdown>
![Dialog “Create a recipe with your agent”: connect the agent, enter the portal, copy the task, sign in yourself in the window](assets/screenshots/rezept-erstellen-hell.png#only-light){ width="1280" height="800" loading="lazy" }
![Dialog “Create a recipe with your agent”: connect the agent, enter the portal, copy the task, sign in yourself in the window](assets/screenshots/rezept-erstellen-dunkel.png#only-dark){ width="1280" height="800" loading="lazy" }
</div>
</div>

<div class="showcase-feature showcase-feature--flip" markdown>
<div markdown>
<span class="showcase-kicker">Forwarding</span>

## Straight to the archive and the books { #direkt-ins-archiv-und-in-die-buchhaltung }

Every new invoice goes as a file to the destinations you chose for its account: audit-proof into the document archive [Belegt](https://belegt.store/)
and as a receipt into the bookkeeping app [Haben](https://haben.app/) or Lexware Office, each with a ready-made
template, by e-mail, or to any other service that accepts files. A new account asks before the invoices of its first
fetch go to the destinations ([first fetch](weitergabe.md#erster-abruf)). If a delivery fails, Abgeholt tries again later, unless another attempt cannot help.

[Forwarding](weitergabe.md)
</div>
<div class="showcase-shot" markdown>
![Forwarding in Abgeholt: destinations Belegt and Haben with the accounts each one gets and the delivery that is still waiting](assets/screenshots/weitergabe-hell.png#only-light){ width="1280" height="800" loading="lazy" }
![Forwarding in Abgeholt: destinations Belegt and Haben with the accounts each one gets and the delivery that is still waiting](assets/screenshots/weitergabe-dunkel.png#only-dark){ width="1280" height="800" loading="lazy" }
</div>
</div>

<div class="showcase-feature" markdown>
<div markdown>
<span class="showcase-kicker">AI assistants</span>

## “Fetch all new invoices” { #hol-alle-neuen-rechnungen }

Claude Code, Claude Desktop and other assistants ask Abgeholt via MCP: what did Google charge this year, why did
the Amazon fetch fail? Every token has only the permissions you give it.

[AI assistants](ki-assistenten.md)
</div>
<div class="showcase-shot" markdown>
![Dialog “Create token” with the permissions Read, Fetch and Develop recipes](assets/screenshots/ki-hell.png#only-light){ width="1280" height="800" loading="lazy" }
![Dialog “Create token” with the permissions Read, Fetch and Develop recipes](assets/screenshots/ki-dunkel.png#only-dark){ width="1280" height="800" loading="lazy" }
</div>
</div>

<div class="showcase-center" markdown>

## So why Abgeholt? { #und-warum-abgeholt }

<p class="showcase-claim">Your invoices belong to you. So do your passwords.</p>

</div>

<div class="showcase-cards" markdown>
<div markdown>
**🏠 Your logins stay with you**

Sessions, tokens and, if you like, passwords are stored encrypted in your data folder. No outside service signs in
on your behalf.
</div>
<div markdown>
**💶 No subscription**

Open source under AGPL-3.0. Fetching services like GetMyInvoices cost money every month; Abgeholt is free and needs no account with us.
</div>
<div markdown>
**🎯 Every invoice exactly once**

It never downloads what it already fetched, not even on the hundredth fetch.
</div>
<div markdown>
**⚙️ No AI at runtime**

A recipe replays a fixed path. If it breaks, the fetch tells you in which step.
</div>
<div markdown>
**🪟 One file, its own window**

For Linux, Windows and macOS: install once, starts when you log in, opens like an app.
</div>
<div markdown>
**🧩 Open on all sides**

[REST API](api.md) with OpenAPI, [file webhooks](weitergabe.md) with templates for Belegt, Haben and Lexware Office, and [MCP](ki-assistenten.md) for assistants.
</div>
</div>

<div class="showcase-center" markdown>

## What you need { #was-du-brauchst }

</div>

<div class="showcase-cards" markdown>
<div markdown>
**💻 Your computer**

Linux, Windows or macOS. Download the file from the release and run `install` once.
[Quick start](schnellstart.md)
</div>
<div markdown>
**🌐 A Chromium browser**

Chrome, Edge, Brave or Chromium for the portals in the browser. API recipes need none.
</div>
<div markdown>
**🗄️ A destination, if you want one**

[Belegt](https://belegt.store/) as an archive, [Haben](https://haben.app/) for bookkeeping, or your own service.
Without a destination, the invoices stay in Abgeholt.
</div>
</div>

<div class="showcase-center" markdown>

[Try the demo](https://speicherstadt.org/abgeholt/demo/){ .md-button .md-button--primary } [On GitHub](https://github.com/Speicherstadt/abgeholt){ .md-button }

</div>
