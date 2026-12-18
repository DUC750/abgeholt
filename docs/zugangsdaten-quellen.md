---
description: Zugangsdaten aus einer Quelle wie Bitwarden CLI oder Agent Access: Vorlage wählen, Verweis eintragen, Abgeholt holt Benutzername, Passwort und TOTP nur für die Anmeldung.
---

# Zugangsdaten aus einer Quelle

Statt Benutzername, Passwort und TOTP-Secret am Konto zu speichern, kann Abgeholt die Zugangsdaten bei jedem Abruf
aus einer Quelle holen. Die Quelle ist eine Vorlage im Repository unter `credential-sources/<name>/` mit
`source.json` und `README.md`. Abgeholt startet das dort beschriebene Programm mit fester Argumentliste, ohne Shell,
mit Zeitlimit und schmaler Umgebung und reicht die Felder nur an den automatischen Login weiter.

## Im Konto wählen

Unter **Konten › Bearbeiten** (oder beim Anlegen) bei einem Rezept mit automatischer Anmeldung:

1. **Zugangsdaten:** „Aus einer Quelle“.
2. **Vorlage:** etwa *Bitwarden CLI* oder *Agent Access*.
3. **Verweis:** Domain oder Eintrags-ID, aus der die Quelle den Eintrag holt. Ist am Rezept eine Domain hinterlegt,
   ist sie nur als Vorschlag eingetragen; gespeichert und verwendet wird der von dir bestätigte Verweis.

Abgeholt speichert nur Vorlage und Verweis, keine Zugangsdaten. Die Felder erscheinen weder in der Datenbank noch
im Protokoll noch in API-Antworten oder Fehlermeldungen. Beim Abruf erzeugt Abgeholt das Programm nur aus der Vorlage;
Oberfläche, REST-API und MCP können keinen Befehl eintragen oder ändern.

## Mitgelieferte Vorlagen

- **Bitwarden CLI (`bw`)**: `bw get item {{ref}}`; braucht `bw` im `PATH` und `BW_SESSION` in der Umgebung von
  Abgeholt (melde dich vorher mit `bw login` an und entsperre mit `bw unlock --raw`). Selbst gehostete Server:
  `bw config server https://bitwarden.example.com`.
- **Agent Access (`aac`)**: `aac connect --domain {{ref}} --output json`; braucht `aac` im `PATH`. `aac listen` ist
  eine TUI zur Freigabe je Anfrage; Auto-Approve gilt nur wenige Minuten. Standard-Proxy ist
  `wss://ap.lesspassword.dev`.

Die README der jeweiligen Vorlage beschreibt Einrichtung und Verweis. Weitere Vorlagen lassen sich als Ordner unter
`credential-sources/<name>/` ergänzen; erlaubt sind nur die Programme `aac`, `bw`, `op`, `keepassxc-cli` und
`kennwort`, der Verweis nur aus Buchstaben, Ziffern und `. _ : -` (nicht mit `-` beginnend, höchstens 200 Zeichen).
Eine Vorlage bekommt nur `PATH`, `HOME` und die in `source.json` genannten Umgebungsvariablen.
