---
description: Install and start Abgeholt, add the first account and fetch invoices. With all settings.
---

# Quick start

## As an app { #als-app }

Under [Releases](https://github.com/Speicherstadt/abgeholt/releases/latest), download the file for your system
(`abgeholt-linux-x64`, `abgeholt-windows-x64.exe`, `abgeholt-darwin-arm64` …) and install it once:

```sh
chmod +x abgeholt-linux-x64          # on Linux and macOS
./abgeholt-linux-x64 install         # Windows: abgeholt-windows-x64.exe install
```

This copies Abgeholt to a fixed location (`~/.local/bin/abgeholt`, on Windows
`%LOCALAPPDATA%\Programs\Abgeholt\abgeholt.exe`), starts it from now on when you log in, adds an entry to the start
menu on Linux and Windows, and opens the interface in its own window, without an address bar and with its own icon
in the taskbar. All it takes is Chrome, Edge, Brave or Chromium (on Windows Chrome, Edge or Brave), otherwise the
Chromium that Abgeholt brings along for the portals, and on Linux, as a last resort, a browser as a Flatpak (the
taskbar under Wayland then shows that browser's icon); without one of them, a browser tab opens. You can change
this under **Settings › About › Open as**. The interface is always at <http://localhost:4317>;
`abgeholt open` opens it and starts Abgeholt if it isn't running. `abgeholt uninstall` undoes all this; your
data stays.

**AppImage (Linux):** `abgeholt-x86_64.AppImage` (or `abgeholt-aarch64.AppImage`) runs without installing:
`chmod +x` and start it, it opens the interface right away; started again, it opens the window of the running
Abgeholt. AppImageLauncher or Gear Lever add it to the start menu and update it from the releases. Abgeholt then
runs while you use it, not from login. For that, run `./abgeholt-x86_64.AppImage install` instead: it sets
Abgeholt up like the plain file above, you no longer need the AppImage, and updates work as described below.

**Update:** when a newer release is out, Abgeholt shows “New version” with a link to it in the sidebar and under
**Settings › About**; it never installs anything itself. Download the new file and run `install` again. It replaces the running version and restarts it;
accounts, invoices and settings stay.

For that hint, the app asks GitHub for the latest release at most once a day, starting right after its first start:
one anonymous `GET https://api.github.com/repos/Speicherstadt/abgeholt/releases/latest`, without account, identifier
or your version number (GitHub sees your IP address, as with any request). Switch it off under **Settings › About ›
Tell me about new versions**. Run from source, Abgeholt doesn't ask.

For the portals, Abgeholt needs an installed **Google Chrome, Microsoft Edge, Brave or Chromium** (not as a Flatpak
or Snap). The file isn't signed yet for Windows and macOS: the system warns you on the first start.

## From source { #aus-dem-quellcode }

Requirements: [Bun](https://bun.sh/) 1.4 and Git.

```sh
git clone https://github.com/Speicherstadt/abgeholt && cd abgeholt
bun install
bunx playwright install chromium   # browser for browser recipes, if no Chrome is installed
bun run build
bun run start                      # http://localhost:4317
```

`bun run app` builds the app as a single file into `out/`.

## The first account { #das-erste-konto }

The empty **Accounts** page shows the way in three steps: account, sign in, destination.

1. **Accounts › Add account**, search for your portal, choose its [recipe](rezepte.md) and give the account a name.
   If your portal is missing, your agent builds the recipe with you: **Recipes › Create recipe** ([Developing recipes](rezepte-entwickeln.md#aus-der-app)).
2. For an **API recipe**, enter the token; how to create it is described in the recipe under “Requirements”.
   For a **browser recipe**, save and then click **Sign in**: the portal's login page opens
   ([Signing in](anmelden.md)).
3. Below the credentials, **Fetch invoices** sets how far back Abgeholt goes: **Only new from today**, **1 year**
   (the default) or **From date**. The choice is stored with the account as its start date and can't be changed
   later; older invoices can still be fetched through the [API](api.md#startdatum).
4. **Fetch.** The first fetch starts at the start date, even if it runs later or a first attempt failed. Every later
   one starts from the last successful fetch (with 31 days of overlap, for late invoices), but never before the
   start date. Under **Log** in the menu **⋯** of the account you see every step. A fetch is aborted after two hours
   and when you quit Abgeholt; what it has downloaded by then is kept.

   Two things to know about the start date: it is compared with the date the recipe reports for an invoice, not
   with when it was fetched; Amazon reports the order date, so the invoice for an older order doesn't come along.
   And an invoice that appears late with a date before the start date is never fetched.
5. Under **Invoices** you can then view and download them; under **Forwarding** you send them
   [to Haben or another app](weitergabe.md). A new account goes to every destination with all accounts; which
   accounts a destination gets, you choose at the account under **Goes to** or at the destination ([Forwarding](weitergabe.md#konten-je-ziel)). The
   first fetch of a new account sends nothing yet: the account asks whether to send the documents fetched to its
   destinations, with **Send** and **Don't send, only future ones** ([first fetch](weitergabe.md#erster-abruf)).
   For your tax advisor, choose a **Period** there (a year, a month or your own dates) and click **Export as ZIP**:
   the ZIP holds every document matching the filters, also those not in the list yet, and a list as CSV (date,
   account, portal, kind, number, title, amount, currency, file). In the German interface the CSV uses semicolons,
   decimal commas and German dates, as German spreadsheet programs expect. A file missing from the data folder is
   marked in the list.
6. Under **Settings › Fetching › Fetch automatically**, Abgeholt fetches all accounts daily at the time you choose,
   as long as it is running, and catches up on a missed fetch at the next start. After the first successful fetch of
   your first account, the Accounts page offers to turn this on; nothing is on until you do, and turning it on
   fetches once right away. If an account needs you
   (sign-in, code, error, the question after the first fetch), it notifies you on the desktop.

![Accounts in Abgeholt: Amazon, Cloudflare, GitHub, mobile contract and eBay with sign-in, destinations, last fetch and the next step](assets/screenshots/konten-hell.png#only-light)
![Accounts in Abgeholt, dark theme](assets/screenshots/konten-dunkel.png#only-dark)

## Data and security { #daten-und-sicherheit }

Abgeholt only listens on 127.0.0.1 and has no login of its own; it rejects requests from other websites (different
host or origin).

If you set `ABGEHOLT_HOST`, other computers only get in with an [API token](ki-assistenten.md#rest-mit-token); without
one, Abgeholt answers connections from the same computer only. To use the interface from another computer, forward the
port, for example `ssh -L 4317:localhost:4317 you@server`, and open <http://localhost:4317>. The same applies in a
container with a published port: its requests don't come from the container's loopback, so the interface only works
with the host network (`--network host`). Don't put a proxy on the same computer in front of the interface: everyone
who reaches the proxy would count as local.

All data is in the data folder: from source `data/`, as an app
`~/.local/share/abgeholt` (Linux), `%LOCALAPPDATA%\Abgeholt` (Windows) or
`~/Library/Application Support/Abgeholt` (macOS). The table lists the paths inside it:

| File | Contents |
|---|---|
| `abgeholt.db` | SQLite: accounts, fetches, invoices, webhook destinations, deliveries, settings |
| `invoices/<recipe>/` | The documents: invoices as PDF or XML, other kinds as PDF or CSV |
| `secret.key` | Key that encrypts sessions, tokens, credentials and webhook headers (AES-256-GCM) in the database |
| `recipes/<id>/` | Your own recipes, by you or your agent ([Developing recipes](rezepte-entwickeln.md#aus-der-app)); next to them `src/recipe/contract.ts`, the contract they import |
| `window/` | Browser profile of the app window (size, position) |

Back up the data folder as a whole; without `secret.key` the stored logins are lost, the invoices are not. If the
key is missing or does not match, Abgeholt still starts and marks what it cannot read: enter credentials, tokens and
settings again and sign in to the portals again. The unreadable data stays in the database until you replace it, so
restoring the matching `secret.key` brings it back. How to back up, restore and move it: [Backup and moving](sicherung.md).

On Linux and macOS, Abgeholt creates the data folder with `700`, so only your account can read it, and at start
tightens its own folder if it is more open. A folder you set with `ABGEHOLT_DATA`, or one reached through a link at the
usual place, may be shared, so Abgeholt leaves an existing one as it is; if other accounts have access, it prints the
`chmod 700` command instead.

## Settings { #einstellungen }

| Environment variable | Default | Purpose |
|---|---|---|
| `ABGEHOLT_DATA` | `./data`, as an app the system's folder | Data folder |
| `ABGEHOLT_RECIPES` | `./recipes` | From source only: folder with the built-in recipes (your own are in the data folder) |
| `ABGEHOLT_TARGETS` | `./targets` | From source only: folder with the [destination templates](weitergabe.md#vorlagen) |
| `ABGEHOLT_PORT` | `4317` | Port |
| `ABGEHOLT_HOST` | `127.0.0.1` | Address; from outside only with an [API token](ki-assistenten.md#rest-mit-token), without a token only from localhost |
| `ABGEHOLT_BROWSER` | – | Path to Chrome or Brave instead of Playwright's Chromium |
| `ABGEHOLT_HEADFUL` | – | `1`: run fetches visibly, for debugging |
| `ABGEHOLT_CDP` | – | For development only: use a running browser with remote debugging |
| `ABGEHOLT_RECIPES_REPO` | `Speicherstadt/abgeholt` | For development only: repository (`owner/name`) that submitted recipes go to |
