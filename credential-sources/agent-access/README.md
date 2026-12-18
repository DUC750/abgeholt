# Agent Access

Holt die Zugangsdaten einer Domain über die Agent-Access-CLI (`aac connect --domain {{ref}} --output json`). Die
Ausgabe enthält `credential.username`, `credential.password` und `credential.totp` sowie das Erfolgsfeld `success`.

- **Voraussetzung:** `aac` ist installiert und im `PATH` der Umgebung, in der Abgeholt läuft.
- **Genehmigung:** `aac listen` ist eine TUI für die Freigabe. Jede Anfrage muss genehmigt werden; Auto-Approve gilt
  nur für wenige Minuten. Läuft keine Freigabe, scheitert der Abruf nach dem Zeitlimit.
- **Standard-Proxy:** `wss://ap.lesspassword.dev` (sofern nicht anders konfiguriert).
- **Verweis:** Domain, für die Agent Access die Zugangsdaten liefert, etwa `example.com`. Die Domain aus dem Rezept
  ist nur ein Vorschlag beim Einrichten; gespeichert und zur Laufzeit verwendet wird der von dir bestätigte Verweis.
- **Erfolgsfeld:** Nur bei `success: true` übernimmt Abgeholt die Felder.

Zuletzt geprüft: 2026-12-18
