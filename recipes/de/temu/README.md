# Temu

Quittungen zu deinen bezahlten Bestellungen als PDF.

Holt aus **Deine Bestellungen** zu jeder bezahlten Bestellung die **Quittung** als PDF (hinter „Quittung ansehen“ an
der Bestellung): Artikel, Händler, Versand, Einfuhrabgaben und enthaltene Umsatzsteuer. Das Rezept druckt die Seite.

- **Anmelden:** im Login-Fenster. Ein automatischer Login ist nicht eingebaut: Temu fragt bei automatisierten
  Anmeldungen oft ein Captcha oder einen Code ab.
- **Keine Quittung:** für unbezahlte und stornierte Bestellungen; das Protokoll nennt ihre Anzahl.
- **Bestellungen unvollständig:** Meldet Temu ältere Bestellungen, die das Rezept nicht laden kann, endet der Abruf
  mit einem Fehler statt als erfolgreich. Bei „beim Nachladen kommen keine neuen“ oder „der Knopf „Mehr“ zum Nachladen
  fehlt oder lässt sich nicht klicken“ noch einmal abrufen; kommt der Fehler wieder, ein
  [Issue melden](https://github.com/Speicherstadt/abgeholt/issues/new?template=fehler.yml).
- **„Temu antwortet, aber das Rezept erkennt die Bestellliste nicht“:** Datum und Uhrzeit des Rechners prüfen und noch
  einmal abrufen; kommt die Meldung wieder, hat Temu seine Antwort geändert: ein
  [Issue melden](https://github.com/Speicherstadt/abgeholt/issues/new?template=fehler.yml).
- **Nach 60 Runden Nachladen:** Erneut abrufen hilft nicht, und das Startdatum eines Kontos lässt sich nicht ändern.
  Rufe einmal ab einem späteren Datum ab, über einen
  [KI-Assistenten](https://speicherstadt.org/abgeholt/ki-assistenten.html#einrichten) („Temu ab
  2026-06-01 abrufen“) oder die [REST-API](https://speicherstadt.org/abgeholt/api.html#startdatum) mit `since`; danach
  laufen die Abrufe normal.
  Oder lege in Abgeholt ein neues Konto für Temu mit späterem Startdatum an und melde dich dort an. Bekommt ein
  Weitergabe-Ziel nur einige Konten („Strich: nur einige Konten“), hake das neue unter **Konten** in der Spalte des
  Ziels an. Dann lösche das alte. Quittungen von vor diesem Datum holt Abgeholt dann nicht.
- **Rechnung des Händlers:** Die Artikel verkaufen Dritthändler; eine Rechnung des Händlers gibt es nur auf Anfrage.

Zuletzt geprüft: 2026-12-13
