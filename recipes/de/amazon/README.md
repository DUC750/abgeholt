# Amazon.de

Rechnungen und Gutschriften zu deinen Bestellungen als PDF.

Holt aus **Meine Bestellungen** zu jeder Bestellung die Rechnungen und Gutschriften als PDF (Link
„Rechnung“ an der Bestellung).

- **Anmelden:** im Login-Fenster (mit 2FA). Ein automatischer Login ist nicht eingebaut: Amazon fragt
  bei automatisierten Anmeldungen oft ein Captcha oder eine Bestätigung ab.
- **Ohne Rechnung:** Bestellungen bei Marktplatz-Händlern, die noch keine Rechnung hochgeladen haben,
  überspringt das Rezept; ein späterer Abruf holt sie nach (er schaut 31 Tage zurück).
- **Kontosprache:** Deutsch oder Englisch; das Rezept liest Datum, Summe und Rechnungs-Links in beiden
  Sprachen. Nach einem Wechsel der Sprache lädt der nächste Abruf die Rechnungen einmal neu.
- **Doppelt nach einer neuen Rechnung:** Amazon nummeriert mehrere Rechnungen einer Bestellung durch. Kommt später eine
  dazu, lädt der nächste Abruf die schon geholten Rechnungen dieser Bestellung einmal neu.
- **Abos:** Karten „ABONNEMENT ABGERECHNET AM“ (Nummer D01-…) zählen mit ihrem Abrechnungsdatum.
- **Nicht abgedeckt:** digitale Bestellungen (Kindle, Prime Video, Apps), Amazon Business (dafür gäbe es
  eine API).

Zuletzt geprüft: 2026-12-25
