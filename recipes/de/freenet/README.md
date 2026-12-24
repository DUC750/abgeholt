# freenet

Monatsrechnungen und Gutschriften von freenet Mobilfunk als PDF.

Holt aus dem **Online-Service** von freenet Mobilfunk (www.freenet.de › Mein Konto › Meine Rechnungen) die
Monatsrechnungen als PDF, von allen Kundenkonten, die zur Anmeldung gehören. Gutschriften kommen mit negativem Betrag.
Den Einzelverbindungsnachweis und die CSV-Dateien lässt es weg.

- **Anmelden:** im Login-Fenster mit E-Mail-Adresse und Passwort des Online-Service (id.freenet.de), oder
  automatisch mit den am Konto hinterlegten Zugangsdaten. Fragt freenet nach einem zweiten Faktor, nimmt das Rezept
  den Code aus der Authenticator-App (TOTP-Geheimnis am Konto; ohne bricht die Anmeldung ab), liest den Code aus der
  E-Mail von freenet aus dem Postfach für Einmalcodes (Einstellungen; ohne Postfach fragt es) oder fragt nach dem
  Code aus SMS oder Anruf. Ein Captcha löst es nicht: dann im Login-Fenster anmelden.
- **Zeitraum:** Laut freenet stehen im Online-Service die Rechnungen der letzten 36 Monate.
- Es ändert nichts am Vertrag.

Zuletzt geprüft: 2026-12-10
