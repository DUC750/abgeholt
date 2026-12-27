# Hinweise für Coding-Agenten

<!-- Vorlage aus https://github.com/Speicherstadt/werkbank (vorlagen/AGENTS.md). Gilt für jeden Agenten
     (Claude, Codex, Gemini und andere); CLAUDE.md verweist nur hierher. Höchstens 10.000 Zeichen. -->

Abgeholt holt Rechnungen aus Online-Portalen (Rezepte unter `recipes/`, per API oder headless im Browser) und gibt
sie per Datei-Webhook weiter, etwa an Haben. Bun, Hono, SQLite mit Drizzle, Playwright, Oberfläche in Solid 2.

Die Regeln stehen einmal, in [`docs/mitwirken.md`](docs/mitwirken.md) (Beitragen, englisch) und in dieser Datei (Bauen,
unten), für Menschen und Agenten. Der Plan steht in [`docs/plan.md`](docs/plan.md). Vor dem Start die
Abschnitte lesen, die die Änderung berühren.

| Bereich | Wo |
| --- | --- |
| Rezept-Vertrag | `src/recipe/contract.ts`, Ausführung `execute.ts`, Laden `loader.ts` |
| Browser, Login | `src/recipe/browser.ts` (headless, Kontext je Konto), `login-window.ts`, `totp.ts`, `mail-code.ts` |
| Server | Hono + `@hono/zod-openapi` (`src/server/api.ts`, Routen je Bereich in `api/`), Abläufe `service.ts` mit den Bereichen in `service/` (gemeinsamer Zustand `service/context.ts`), SQLite/Drizzle `src/server/db/`, Postfach `mail.ts` |
| Datei-Webhook | `src/server/webhook/` (Platzhalter, Zustellversuch), Wiederholung in `service/webhooks.ts` |
| Ziel-Vorlagen | `targets/<name>/` (`target.json`, `README.md`), Prüfung `src/server/targets.ts`, Ausfüllen `src/ui/target-template.ts` |
| Oberfläche | Solid 2 in `src/ui/`, Komponenten in `src/ui/components/` (aus Soll), Texte in `messages/` |
| Doku | `docs/` (Zensical, https://speicherstadt.org/abgeholt/) |
| Aussehen | [`DESIGN.md`](DESIGN.md): Grundsätze, Farben, Maße, Aufbau, Komponenten |

## Skills

Die Schritte für wiederkehrende Aufgaben stehen in [`.agents/skills`](.agents/skills); jeder Agent folgt denselben
Dateien. Aus der Werkbank (gleich in allen Projekten, Änderungen dort): `beitrag` (Branch, Commits, Pull Request
als Entwurf, dann Selbstprüfung und Review), `beitrag-pruefen` (gewollt, Quellen, einfachste Lösung, Regeln),
`tdd-review` (unabhängiges Review, ein Befund braucht einen fehlschlagenden Test), `doku-pruefen` (Review des
Markdowns), `design-pruefen` (Oberfläche gegen `DESIGN.md`, Screenshots und Barrierefreiheit prüfen), `fork-pushen`
(Push auf den Fork einer anderen Person), `prs-abarbeiten` (alle offenen Pull Requests, vom einfachsten Merge an),
`issue-schreiben`, `board-pflegen` (das Board auf GitHub), `release`, `fehler-eingrenzen` (Ursache eines Fehlers über
eine rote Prüfung finden) und `vorhaben-klaeren` (einen Plan vor dem Bauen mit der Person durchfragen),
`sicherheit-pruefen` (Lücken mit Angriffstest belegen, parallel zu `tdd-review` oder als Audit),
`funde-sichten` (ob aus einem Nebenfund ein Issue wird),
`sicherheitsmeldungen` (private Meldungen über GitHub finden und beheben).
Aus diesem Projekt: `checks` (alle Prüfungen), `recipe-author` (Rezept schreiben oder reparieren) und
`browser-profile` (Entwickler-Browserprofil für den Agenten).

## Nie

- Auf `main` pushen (Ausnahme: Reparatur eines roten `main` durch oder auf Anweisung des Maintainers), Commits von
  Beitragenden umschreiben, mergen (nur Maintainer oder Collaborator mit dessen Zustimmung), eigenen Code reviewen.
- Einen Test überspringen, abschwächen oder löschen, um grün zu werden; einen übersprungenen Test als bestanden melden.
- Issues und Pull Requests ohne Auftrag anlegen oder kommentieren.
- Eine Abhängigkeit hinzufügen, ohne zuerst eigenen Code zu versuchen und den Grund je Paket unter
  „## Neue Abhängigkeiten“ im Pull Request zu nennen.
- Prozesse der Nutzerin oder des Nutzers stoppen; `sudo` umgehen.
- Projekt: persönliche Daten aus echten Portalen ins Repo (Rechnungsnummern, Namen, Mitschnitte, Screenshots);
  Screenshots nur mit Beispieldaten (`bun run screenshots`).
- Projekt: Zugangsdaten sehen, erfragen oder irgendwo hinschreiben (der Nutzer hinterlegt sie am Konto, die App
  setzt sie ein); Captchas lösen; ein LLM zur Laufzeit eines Rezepts.
- Projekt: Geheimnisse (Tokens, Zugangsdaten, Sitzungen, Webhook-Header) im Klartext speichern oder über die API
  ausgeben; eine bestehende Migration ändern oder `drizzle/meta/` von Hand schreiben (`bun run db:generate`).

## Bei jeder Änderung

- Jede berührte Datei sauberer hinterlassen, ohne das Verhalten zu ändern, und unter „Aufgeräumt“ nennen.
- Tests für das, was sich ändert; ein Bugfix beginnt mit einem fehlschlagenden Test.
- Doku in `docs/` im selben Pull Request, kurz und für Menschen.
- Issues mit `Umgesetzt #…` oder `Refs #…`, nie `Closes`/`Fixes`.
- Prüfungen grün vor jedem Push (Skill `checks`), übersprungene Tests nennen; danach die CI prüfen.
- Die Beschreibung des Pull Requests wird die Squash-Nachricht: bei jedem Push nachziehen, der etwas daran ändert.
- Vor dem Merge ein unabhängiges Review durch einen eigenen Agenten: `tdd-review` für Code, `doku-pruefen` für Markdown.

## Arbeitsweise

- Sprache: nach dem Punkt „Language“ in [`docs/mitwirken.md`](docs/mitwirken.md) (Doku und README englisch, deutsche Rezepte unter
  `recipes/de/` mit Kennung auf `-de` und deutscher README, Zusammenarbeit deutsch).
- Bezeichner englisch, Kommentare deutsch; was dazugehört und wann umbenannt wird, steht unter „Language“ in
  docs/mitwirken.md.
- Funktional, keine Klassen; eine Datei über ~400 Zeilen und eine Funktion über ~80 werden geteilt. Ein Rezept bleibt
  eine Datei und darf bis 800 Zeilen haben (`scripts/recipe-size.ts`).
- Kein `let` im Produktionscode (Tests ausgenommen): zuerst eine Funktion extrahieren, die den Wert zurückgibt,
  sonst `const` mit Ausdrücken, map/filter/reduce oder Array.from. Mutation über Umwege, etwa ein leeres `{} as …`,
  das später `Object.assign` oder Zuweisungen füllen, ersetzt `const` nicht.
- Fremde, nicht committete Änderungen gehören jemand anderem (oft einem anderen Agenten): beim eigenen Umfang bleiben.
- Quellen nennen, wo sie ein Detail entscheiden; GitHub-Quellen flach in ein temporäres Verzeichnis klonen.
- Projekt: **Solid 2.0.** Seine API unterscheidet sich stark von 1.x, und das meiste im Gedächtnis ist 1.x. Jede
  Änderung an Solid-Code stützt sich auf `docs/solid-2.0/` (vor allem `CHEATSHEET.md` und `MIGRATION.md`). Keine
  Komponentenbibliothek: eigene Komponenten auf nativen Elementen (`<dialog>`, Popover-API), `cn()` und
  `variants()`, Icons aus `lucide` über `Icon`.
- Projekt: **Texte** auf Deutsch (Grundsprache) und Englisch mit Paraglide JS: in `messages/de.json` und
  `messages/en.json`, im Code `m.key()` aus `src/ui/paraglide/messages.js` (erzeugt, nicht einchecken).
  Keine festen Texte in Komponenten; Produktnamen mit `i18n-ignore`. Datum und Beträge über
  `formatDate`, `formatDateTime`, `formatMoney` in `src/ui/api.ts`.
- Projekt: **Rezepte** deterministisch, Selektoren über Rolle und Text, benannte Schritte (Skill `recipe-author`).
