# handyvertrag.de – Rezept für Abgeholt

Rechnungen deines Vertrags bei handyvertrag.de als PDF.

Lädt Rechnungs-PDFs aus dem Kundenkonto von handyvertrag.de herunter.

## Voraussetzungen

Du musst dich einmalig im Anmeldefenster bei [https://service.handyvertrag.de](https://service.handyvertrag.de) anmelden.
Das Rezept speichert keine Zugangsdaten.

## Was das Rezept tut

1. Öffnet die Rechnungsübersicht unter `https://service.handyvertrag.de/mytariff/invoice/showAll`
2. Findet alle monatlichen Rechnungen (Gruppen „Rechnung vom DD.MM.YYYY“)
3. Prüft jeden Link: nur echte PDFs werden übernommen
4. Lädt jedes Rechnungs-PDF herunter (Dateiname: `handyvertrag-YYYY-MM-DD.pdf`)

## Was das Rezept nicht tut

- Keine Einzelverbindungsnachweise (EVN) herunterladen
- Keine persönlichen Daten (Kundennummer, Rechnungsnummern, Beträge) speichern
- Keine automatische Anmeldung – du musst dich selbst anmelden

## Hinweise

- Manche alte oder ungültige `showPDF`-Links leiten auf HTML-Seiten um statt ein PDF auszuliefern. Diese Rechnungen werden übersprungen, das Protokoll nennt ihre Anzahl. Der Abruf scheitert dagegen bei einem Fehler des Portals (etwa HTTP 500) und wenn keine Rechnung im Zeitraum ein PDF liefert.
- Persönliche Daten gehören nicht ins Rezept und werden nicht übermittelt.

Zuletzt geprüft: 2026-12-05