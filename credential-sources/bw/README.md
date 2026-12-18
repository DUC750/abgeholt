# Bitwarden CLI

Holt die Zugangsdaten eines Eintrags mit der Bitwarden-CLI (`bw get item {{ref}}`). Die CLI liefert JSON mit
`login.username`, `login.password` und `login.totp`.

- **Voraussetzung:** `bw` ist installiert und im `PATH` der Umgebung, in der Abgeholt läuft.
- **Anmelden/Entsperren:** Abgeholt selbst kennt dein Bitwarden-Passwort nicht. Melde dich vorher mit der CLI an
  (`bw login`) und entsperre den Tresor (`bw unlock`). Die Sitzung (`BW_SESSION`) setzt du als Umgebungsvariable für
  Abgeholt; die Vorlage reicht nur `BW_SESSION` an `bw` weiter, nicht die übrige Umgebung.
- **Verweis:** Eintrags-ID aus Bitwarden (oder ein Name ohne Leerzeichen). Die Domain aus dem Rezept ist nur ein
  Vorschlag beim Einrichten; gespeichert wird der von dir bestätigte Verweis.
- **Selbst gehosteter Server:** Einmal `bw config server https://bitwarden.example.com` (eigene Adresse einsetzen)
  ausführen, damit die CLI den richtigen Server nutzt.
- **TOTP:** Fehlt am Eintrag ein TOTP-Secret, bleibt `login.totp` leer; Abgeholt nutzt dann nur Benutzername und
  Passwort.

Zuletzt geprüft: 2026-12-18
