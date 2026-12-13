---
name: browser-profile
description: "Entwickler-Browserprofil für Abgeholt anlegen und starten (Brave, Chrome, Chromium, Edge, Vivaldi; nativ, Flatpak oder macOS), mit Remote-Debugging auf 127.0.0.1, und den Playwright MCP daran anschließen. Zum Erkunden eines Portals für ein Rezept (Skill recipe-author); Nutzer von Abgeholt brauchen es nicht."
---

# Entwickler-Browserprofil

Nur zum Entwickeln von Rezepten. Abgeholt selbst startet für Abrufe einen eigenen Browser (headless,
Sitzung pro Konto) und braucht dieses Profil nicht.

Der Agent erkundet Portale in einem **eigenen** Profil, nie im Alltagsprofil des Nutzers. Der Nutzer
meldet sich dort selbst bei den Portalen an.

## Starten

```sh
scripts/browser-profile.sh detect                          # welche Browser gibt es?
scripts/browser-profile.sh start                           # erster gefundener: Brave, Chrome, Chromium, Edge, Vivaldi
scripts/browser-profile.sh start --browser chrome --port 9224 --name arbeit
scripts/browser-profile.sh status                          # antwortet der CDP-Port?
scripts/browser-profile.sh desktop --browser brave         # Starter im Anwendungsmenü (Linux)
```

Vorgaben: Name `abgeholt`, Port **9223** (9222 ist oft schon von anderen Agenten belegt). Profilordner:

| Installation | Ordner |
| --- | --- |
| nativ (Linux) | `~/.config/abgeholt/profiles/<browser>-<name>` |
| Flatpak | `~/.var/app/<App-ID>/config/<Herstellerordner>/Abgeholt-<name>` (die Sandbox schreibt nur dort) |
| macOS | `~/Library/Application Support/Abgeholt/profiles/<browser>-<name>` |

Der Debug-Port hört nur auf 127.0.0.1. Läuft dasselbe Profil schon ohne Port, öffnet der Browser ihn nicht:
Fenster des Profils schließen, neu starten.

## Anschließen

- **Playwright MCP** für den Agenten: `.mcp.json` im Repo (Server `abgeholt-browser`) zeigt auf Port 9223.
  Anderer Port: `--cdp-endpoint` dort anpassen oder lokal in `.mcp.json` überschreiben, nicht committen.
- **Ohne MCP:** `chromium.connectOverCDP("http://127.0.0.1:9223")` aus `playwright`; `browser.close()` trennt
  nur, der Browser läuft weiter.

- **Sitzung in ein Konto übernehmen**, um ein Rezept in der App zu testen, ohne sich dort neu
  anzumelden: `bun scripts/session-from-profile.ts <Konto-ID> <Domain>` (nur Cookies und localStorage
  dieser Domain; das Portal dafür im Browser geöffnet lassen).
- **Abgeholt ganz am Profil laufen lassen** (Fehlersuche): `ABGEHOLT_CDP=http://127.0.0.1:9223 bun run start`;
  jeder Abruf bekommt trotzdem einen eigenen, leeren Kontext mit der Sitzung des Kontos.

## Anmelden

Nach dem Start den Nutzer bitten, sich im Fenster „Abgeholt-Browser“ beim Portal anzumelden (2FA inklusive).
Prüfen, ob es geklappt hat, mit einem Blick per MCP auf die Rechnungsseite.

## Aufräumen

Nach dem Erkunden den Ordner `.playwright-mcp/` löschen: Dort legt der Playwright MCP Mitschnitte mit echten Daten
aus dem Portal ab.
