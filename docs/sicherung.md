---
description: Back up Abgeholt and move it to another computer – the data folder, why secret.key matters, stopping the service first, sessions and file permissions.
---

# Backup and moving

A backup is a copy of the whole data folder, taken while Abgeholt is stopped. To restore it, stop Abgeholt, move the
present data folder away and put the copy in its place; don't copy into it.

## The data folder { #datenordner }

| How you run Abgeholt | Data folder |
|---|---|
| App, Linux | `~/.local/share/abgeholt` (or `$XDG_DATA_HOME/abgeholt`) |
| App, Windows | `%LOCALAPPDATA%\Abgeholt` |
| App, macOS | `~/Library/Application Support/Abgeholt` |
| From source | `data/` in the repository |

If you set `ABGEHOLT_DATA`, that folder is the data folder instead. What is in it:
[Data and security](schnellstart.md#daten-und-sicherheit). You can leave out `.runtime/` and `.migrations/`; the app
unpacks them again at the start.

## `secret.key` { #secret-key }

Sessions, tokens, stored credentials, webhook headers and several settings are encrypted in `abgeholt.db` with the
key in `secret.key`. Database and key only work together.

If the key is missing, Abgeholt creates a new one at the start. It can't decrypt what is already in the database.
Restore `secret.key` from your backup; then everything is readable again. Without it, Abgeholt marks what it cannot
read, and you enter credentials, tokens and settings again and sign in to the portals. The documents in `invoices/` are
not encrypted.

The backup holds the key next to the data it protects. Whoever has the copy can read your logins, so store it as
carefully as a password list.

## Stop Abgeholt first { #beenden }

The service keeps running when you close its window. Stop it before you copy or replace the data folder:

| How it runs | Stop | Start again |
|---|---|---|
| Installed, Linux with systemd | `systemctl --user stop abgeholt` | `systemctl --user start abgeholt` |
| Installed, macOS | `launchctl unload ~/Library/LaunchAgents/org.speicherstadt.abgeholt.plist` | `launchctl load -w` with the same file |
| Installed, Windows | `taskkill /im abgeholt.exe /f` | Start menu › **Abgeholt** |
| From source | Ctrl+C | `bun run start` |

Started another way (AppImage, Linux without systemd, `abgeholt open`), end the `abgeholt` process; started from the
AppImage, it is listed as `AppRun`. Before you copy,
check that <http://localhost:4317> no longer answers.

## Move to another computer { #umziehen }

1. Stop Abgeholt on the old computer and copy the data folder.
2. On the new computer, put the copy in place **before** you start Abgeholt there. If it already ran there, stop it
   and move its data folder away; don't mix the two.
3. As an app, run [`install`](schnellstart.md#als-app) there; autostart and start menu entry are not part of the data
   folder. From source, run `bun run start`.
4. On the old computer, run `abgeholt uninstall` if it is installed there, otherwise don't start it there again. Two
   copies would fetch on the same schedule and send to your destinations.

### Sessions and logins { #sitzungen }

Stored sessions, credentials, the mailbox and Microsoft connections move with the data folder. A portal may not
accept a session from another computer; the account then asks you to [sign in](anmelden.md) again. Not part of the
data folder, so set them up on the new computer:

- a [browser](schnellstart.md#als-app) for the portals,
- the programs of your [credential sources](zugangsdaten-quellen.md), signed in,
- your `ABGEHOLT_…` [environment variables](schnellstart.md#einstellungen).

### File permissions { #berechtigungen }

On Linux and macOS, the copy must belong to the user who runs Abgeholt. Abgeholt limits `secret.key` to that user
(`600`) at every start, and its own data folder to `700`. A folder you set with `ABGEHOLT_DATA` or reach through a
link stays as it is; set its mode yourself, so that other users of the computer can't read your invoices:

```sh
chmod 700 ~/.local/share/abgeholt    # your data folder
```
