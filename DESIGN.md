# Design

Wie Abgeholt aussieht und sich bedient, für Menschen und Agenten. Grundlage sind die Komponenten und Farben von
Soll (die von Kennwort stammen): ruhig, kompakt, Zinc-Grautöne, Geist. Abgeholt ist ein Arbeitswerkzeug
(Betriebsmodus **Operate**): Präzision, Überblick und Ruhe zählen mehr als Dekoration. Bei Widerspruch gilt diese
Datei. Eine neue Regel kommt im selben Pull Request hierher wie die Änderung, die sie braucht.

## Grundsätze

- **Stand auf einen Blick**: Je Konto steht in einer Zeile, ob es angemeldet ist, wann zuletzt abgerufen wurde und
  mit welchem Ergebnis. Was Handeln braucht („Anmeldung nötig“, „wartet auf dich“, gescheiterte Zustellung), fällt
  auf und steht zuerst; alles andere ist ruhig.
- **Fehler mit Ort**: Ein Fehler nennt den Schritt des Rezepts und die Meldung des Portals („Schritt ‚Bestellungen
  lesen‘: …“), nie nur „fehlgeschlagen“. Der nächste Schritt (Anmelden, Jetzt senden) steht daneben.
- **Vertrauen bei Zugängen**: Gespeicherte Geheimnisse erscheinen nie, nur „Gespeichert“; was Abgeholt mit
  Passwort, Postfach und Sitzung tut, steht in einem Satz am Feld.
- **Ruhig und dicht**: viel Information auf wenig Platz; keine Verläufe, keine Schatten außer bei schwebenden
  Elementen (Dialoge).
- **Eine Hauptaktion je Ansicht**, dunkel gefüllt (`primary`); alles andere umrandet (`outline`) oder schlicht
  (`ghost`). Aktionen in Tabellenzeilen sind nie `primary`.
- **Nichts springt**: Die Seite behält ihre Breite, wenn die Scrollleiste erscheint (`scrollbar-gutter: stable`);
  Laden ersetzt keinen Inhalt, der schon da ist, und Knöpfe ändern beim Klick nicht ihre Größe.

## Farben

Tailwind 4 mit Zinc als Grundpalette; alle Werte als CSS-Variablen in `src/ui/components/styles.css`, hell und
dunkel, dem System folgend.

| Token | Hell | Dunkel | Wofür |
| --- | --- | --- | --- |
| `--background` | `#ffffff` | `#09090b` | Fläche |
| `--muted` | `#fafafa` | `#18181b` | Seitenleiste, Protokoll, ruhige Flächen |
| `--accent` | `#f4f4f5` | `#27272a` | gewählte Zeile, Hover |
| `--border` | `#e4e4e7` | `#27272a` | Linien, Rahmen von Karten und Tabellen |
| `--control-border` | `#878790` | `#71717a` | Rahmen interaktiver Felder und Outline-Knöpfe (mindestens 3:1) |
| `--foreground` | `#09090b` | `#fafafa` | Text |
| `--muted-foreground` | `#6b6b74` | `#a1a1aa` | Nebentext (mindestens 4,5:1, auch auf `--muted`) |
| `--primary` | `#18181b` | `#fafafa` | Hauptknopf |
| `--primary-foreground` | `#fafafa` | `#18181b` | Text auf `--primary` |
| `--success` | `#15803d` | `#4ade80` | Abruf erfolgreich, zugestellt |
| `--warning` | `#b45309` | `#fbbf24` | läuft, wartet, Anmeldung nötig |
| `--warning-surface` | `#fef3c7` | `#422006` | Fläche hinter Warnungen |
| `--danger` | `#b91c1c` | `#f87171` | fehlgeschlagen, gescheitert, Löschen |

Kein Rot/Grün als einziges Merkmal: dazu immer Text. Text auf `--warning-surface` steht in `--foreground` oder
`--warning`, nie in `--muted-foreground` (keine 4,5:1).

## Schrift und Maße

- **Geist** für Text, **Geist Mono** für Kennungen, URLs und Protokolle; selbst ausgeliefert. Ziffern in Tabellen
  gleich breit (`tabular-nums`), Beträge rechtsbündig.
- Größen als Tokens in `styles.css`, keine freien Pixelwerte: `text-mini` 11 px (Leiste am Handy), `text-meta` 12 px
  (Nebentext), 13 px Text am Desktop und 15 px am Handy, `text-title` 15 px (Abschnitte, Dialoge), `text-brand` 18 px,
  `text-page` 22 px (Titel der Seite).
- Abstände im 4-px-Raster (Tailwind-Stufen), keine freien Pixelwerte; Radien 6 px Knöpfe, 8 px Felder, 12 px Karten
  und Dialoge.
- Datum, Uhrzeit und Beträge über `formatDate`, `formatDateTime` und `formatMoney` (`src/ui/api.ts`), im Format der Sprache.
- Icons aus `lucide` über eine eigene `Icon`-Komponente (`lucide-solid` kennt nur Solid 1), 16 px am Desktop,
  20 px am Handy; Icon-Knöpfe immer mit `aria-label`.

## Aufbau

- **Navigation wie in den anderen Speicherstadt-Apps**: ab `md` eine Seitenleiste (`--muted`) mit Marke, den Bereichen
  Konten, Rechnungen, Weitergabe, Rezepte und unten Einstellungen und Version (darunter ein Link, wenn eine neuere
  veröffentlicht ist); darunter eine Leiste am unteren Rand mit allen fünf Bereichen (Icon und Wort, mindestens 56 px
  hoch). Der gewählte Bereich steht im Anker der Adresse
  (`#invoices`), Zurück und Neuladen funktionieren. Ein Punkt (`--warning`) am Bereich zeigt, dass dort etwas auf
  dich wartet (Konto mit Fehler, Anmeldung oder Code oder mit der Frage nach dem ersten Abruf; gescheiterte
  Zustellung).
- **Kopf der Seite**: Titel (`text-page`), ein Satz zur Einordnung, rechts die Aktionen; höchstens eine `primary`.
- **Inhalt** höchstens 72 rem breit, mittig; Listen in einer umrandeten Fläche, Abschnitte mit Titel links und
  Aktion rechts. Ein Link „Zum Inhalt springen“ steht als erstes im Tab-Ablauf.
- **Leer**: gestrichelter Kasten mit einem Satz, was hier erscheint und wie es dahin kommt. Ohne Konto führt er auf
  der Seite Konten in drei nummerierten Schritten (Konto, Anmelden, Ziel), und „Alle abrufen“ fehlt.
- **Angebot**: Was Abgeholt von allein tun könnte, bietet es an, statt es einzuschalten: eine umrandete Fläche unter
  der Liste mit `outline` („Täglich um 07:00 abrufen“) und `ghost` („Nicht jetzt“). Den täglichen Abruf bietet es
  nach dem ersten erfolgreichen Abruf des ersten Kontos an.
- **Wenig Platz (Handy, Tablet)**: Auf Konten, Rechnungen, Weitergabe und Rezepte scrollt nichts seitlich; Listen stapeln
  ihre Zeilen, sobald die Liste selbst zu schmal ist (Container-Abfrage, nicht `md`: am Tablet nimmt die Seitenleiste Platz),
  und Rechnungen werden unter 1100 px zur Liste. Eine Tabelle, die
  trotzdem zu breit ist, scrollt in ihrem Rahmen, die Seite nie.
  Berührungsziele am Handy mindestens 44 px.

| Bereich | Inhalt |
| --- | --- |
| Konten | Liste: Name mit Rezept, Anmeldung, „Geht an“ (nur wenn es Ziele gibt), letzter Abruf mit Ergebnis; je Zeile der nächste Schritt als Knopf mit Wort (Abrufen; in Warnfarbe Erneut abrufen, Anmelden, Code eingeben), dahinter das Menü „Mehr“ mit Neu anmelden, Protokoll, Bearbeiten; „Alle abrufen“ und Hauptaktion „Konto anlegen“. Beim Öffnen stehen Konten mit Fehler, nötiger Anmeldung, Code oder offener Frage oben (dieselben wie beim Punkt in der Navigation); danach behält jede Zeile ihren Platz. „Geht an“ nennt die Ziele des Kontos (oder „kein Ziel“ in Warnfarbe), Klick öffnet einen Dialog mit einem Haken je Ziel, der sofort speichert. Nach dem ersten Abruf eines neuen Kontos unter seiner Zeile die Frage „N Dokumente von <Konto> abgeholt. An <Ziele> senden?“ als Fläche in `--warning-surface` über die volle Breite, mit „Senden“ und „Nicht senden, nur künftige“ (beide `outline`, keine Antwort ist voreingestellt); danach Fokus auf die Zeile und eine Rückmeldung in der Live-Region |
| Rechnungen | Suche, Filter nach Konto, Zeitraum (alle, Jahr, Monat oder Von und Bis) und Art, Anzahl und Summe je Währung über alle passenden, auch die nicht geladenen; daneben „Als ZIP exportieren“ (`outline`) für genau diese Auswahl; Tabelle neueste zuerst, je Monat eine Zwischenzeile mit Summe: Datum, Konto, Titel, Nummer, Betrag, Weitergabe, Herunterladen; Konto und Betrag sind betont, der Rest ist Nebentext, andere Arten tragen ein Badge mit ihrem Namen. Ohne Platz für die Tabelle je Rechnung Konto und Betrag, darunter Titel, Datum, Nummer und Weitergabe. Klick öffnet die Vorschau im breiten Dialog, bei CSV mit Hinweis statt Vorschau; 100 Zeilen, dann „weitere anzeigen“ |
| Weitergabe | Eine Hauptaktion „Ziel hinzufügen“: Dialog mit einer Liste aller Wege, je Symbol, Name und Satz, zuerst die Ziel-Vorlagen aus `targets/`, dann „Anderes Ziel (Webhook)“ und „E-Mail“; der Dialog einer Vorlage fragt deren Felder ab und zeigt vor dem Speichern die fertige Adresse; jeder Dialog zum Anlegen fragt die Konten (Haken „alle“, Vorgabe voll, ohne Haken kein Speichern) und die Arten (Haken, Vorgabe nur Rechnung). Ziele als Liste: Name, wenn es zutrifft mit Badge „E-Mail“ oder „aus“, und Stand der Zustellungen (nur was nicht null ist), „Konten: …“ (oder „Kein Konto ausgewählt“ in Warnfarbe) mit „ändern“, „Arten: …“ (oder „Keine Art ausgewählt“ in Warnfarbe), zuletzt URL oder Adresse; „ändern“ öffnet die Haken des Ziels (alle, je Konto), die sofort speichern. Darunter die Zustellungen: Gescheiterte und Wartende offen mit ganzer Meldung und „Jetzt senden“, Zugestellte eingeklappt als „Verlauf“; „Vorhandene senden“ an ein E-Mail-Ziel fragt vorher mit der Anzahl nach |
| Rezepte | Suche, Auswahl „Land“ (nur Länder mit Rezepten, „Global“ zuletzt) und Filter als Knopfleiste; Karten je Rezept mit Name, Art (API, Browser), Land (Name in der Sprache der Oberfläche), dem ersten Absatz der README (ein kurzer Satz, was man bekommt, in der Sprache des Rezepts) und „Zuletzt geprüft“, falls die README es nennt; Klick öffnet Kennung, Version und README als Text mit Listen und Links (eigene kleine Darstellung, kein HTML); Ladefehler oben |
| Einstellungen | Tabs Abrufen, Weitergabe, KI und API, Über, darunter in jedem Tab „Darstellung und Sprache“: Farben (System, Hell, Dunkel als drei Knöpfe wie in Soll, je Browser gemerkt) und Sprache; je Bereich Erklärung links, Formular rechts: Postfach für Einmalcodes mit Anbieter-Vorlagen und „Verbindung testen“, Versand per E-Mail (Zugang des Postfachs oder eigener, SMTP-Server aus der Vorlage, Standard-Absender, „Testmail senden“); unter „Über“ bei einer neueren Version der Link zum Release und der Schalter für diesen Hinweis |

## Komponenten

Eigene Komponenten in `src/ui/components/`, ohne Bibliothek, auf nativen Elementen (aus Soll):

| Komponente | Grundlage | Hinweise |
| --- | --- | --- |
| Button | `<button>` | Varianten `primary`, `outline`, `ghost`, `icon`, `danger` und `attention` (der Schritt, auf den eine Zeile wartet); Größen `sm`, `md`, `lg`; `locked` für Knöpfe in Listen und „Alle abrufen“, solange eine Aktion läuft: anders als bei `disabled` (Formulare, Rückfragen) bleibt der Tastaturfokus |
| Menü „Mehr“ | Popover-API (`components/menu.tsx`) | seltene Aktionen einer Zeile, je Icon und Wort; der wichtigste Schritt steht nie nur im Menü |
| Badge | `<span>` | Ton `neutral`, `success`, `warning`, `danger`, immer mit Wort; `success` ohne Fläche, mit Häkchen |
| Eingabe, Auswahl | `<input>`, `<select>` mit `<label>` | Hinweis und Fehler darunter, per `aria-describedby` verbunden |
| Suche mit Liste | `<input type="search">` über `<select size="6">` (`RecipePicker`) | für die Wahl des Portals: nichts vorausgewählt (außer aus dem Rezeptkatalog), was die Suche ausblendet, ist nicht mehr gewählt; das gewählte bleibt auch ohne Fokus hervorgehoben, am Handy 44 px je Portal |
| Wahl aus zweien (Radio) | `<input type="radio">` mit `<label>` in einem `radiogroup` (`ModeChoice` in `pages/CredentialFields.tsx`) | nebeneinander, bei wenig Platz untereinander, am Handy 44 px hoch; eine gesperrte Wahl bekommt darunter den leeren Zustand mit dem Grund |
| Dialog | `<dialog>` mit `showModal()` | Fokusfalle und Esc vom Browser; Hauptaktion rechts unten, Löschen links; `width="wide"` für Vorschau und Protokoll; `closeLabel` für die Vorschau: „Schließen“ oben mit dem ersten Fokus, weil Esc aus einem PDF den Dialog nicht erreicht; der Fokus geht danach dorthin zurück, wo der Dialog geöffnet wurde |
| Rückfrage | Dialog `ConfirmDialog` | vor Löschen und Entfernen (Knopf `danger`), vor dem Verwerfen offener Zustellungen beim Abwählen eines Kontos (Knopf `danger`, mit Anzahl) und vor vielen Mails auf einmal (`primary`), nie `confirm()` |
| Haken mit drei Zuständen | `<input type="checkbox">` mit `indeterminate` (`TriCheckbox` in `pages/TargetAccounts.tsx`) | voll = alle, Strich = einige, leer = keins |
| Arten-Häkchen | `<fieldset>` mit `<input type="checkbox">` (`DocumentKindsField`) | eine Zeile je Art, ohne Häkchen bekommt das Ziel keine Art |
| Mehrzeiliges Feld | `<textarea>` mit `<label>` | Mono, ohne Rechtschreibprüfung; für Header und Parameter |
| Tabelle | `<table>` mit `<caption>` (unsichtbar) | dicht, Zeilen mit Linie, waagerecht scrollbar |

Aktionen sperren sich, solange sie laufen (kein doppelter Klick), und melden Erfolg in einer bleibenden
Live-Region (`role="status"`), Fehler mit `role="alert"`; über einer Liste ist die Zeile für die
Erfolgsmeldung freigehalten (`reserve`), damit nichts springt; ein Fehler schiebt die Liste nach unten. In den Formularen der
Einstellungen (Postfach, Versand, Zeitplan) steht die Rückmeldung nach Speichern oder Testen bei den Knöpfen. Kann ein Bereich nicht
laden, weil Abgeholt nicht erreichbar ist, steht unter der Meldung „Erneut versuchen“ (`outline`), je Seite einmal.

Zustände eines Abrufs und einer Zustellung als Badge; eine Fläche haben nur Warnung und Fehler, damit sie auffallen: läuft (`warning`), wartet auf dich (`warning`), erfolgreich
(`success`), Anmeldung nötig (`warning`), fehlgeschlagen (`danger`); wartet, zugestellt, gescheitert.

## Texte

- Du-Form, kurz, ohne Fachwörter: „Abrufen“, „Anmelden“, „Jetzt senden“; Fachbegriffe wie IMAP oder TOTP nur, wo
  sie die Person zum Einrichten braucht, mit einem Satz Erklärung.
- Jeder Text in `messages/de.json` und `messages/en.json`; Produktnamen (Abgeholt, Haben, Portale) bleiben.

## Testdaten

Screenshots nur mit ausgedachten Daten aus `scripts/screenshots.ts` (`bun run screenshots`): Konten „Amazon
privat“, „Cloudflare“, „GitHub“, „Handyvertrag“, „eBay“ mit Nummern wie `302-0000000-0000001` und `IN-10000001`.
Nie echte Rechnungen, Namen oder Kundennummern.
