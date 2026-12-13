---
name: checks
description: "Prüfungen von Abgeholt ausführen (Typen, Biome, Vitest mit Chromium, Build, gemeinsame Checks, Doku). Vor jedem Push, im Review und wenn Bun, Chromium oder ein Werkzeug für die Tests fehlt."
---

# Prüfungen

Vor jedem Push grün, danach die CI prüfen. Voraussetzung: Bun 1.4 und der Chromium von Playwright.

```sh
bun install --frozen-lockfile
bunx playwright install chromium   # einmal; für test/browser.test.ts
bun run typecheck        # Paraglide erzeugen, dann tsc
bun run lint             # Biome (Warnungen sind Fehler), Modulgrenzen, Rezeptgröße, keine Solid-1.x-Formen
bun run knip             # unbenutzte Dateien, Exporte und Pakete
bun run test             # Paraglide erzeugen, dann Vitest auf Bun, auch mit echtem Chromium (ohne Portal)
bun run build
```

`bun run check` fasst Typen, Lint, Tests und Build zusammen; knip läuft getrennt (lädt beim ersten Mal). Der Build
schreibt die Paraglide-Ausgabe um; `bun run test` erzeugt sie vorher neu, ein `generate` zwischen Build und Test ist
nicht nötig. Test- und Hook-Zeit setzt `vitest.config.ts` (doppelt `UI_WAIT_MS` aus `test/ui-wait.ts`); in
Oberflächen-Tests warten `uiPoll` und `uiContext` aus `test/helpers.ts` mit `UI_WAIT_MS`.

Modulgrenzen (`scripts/modulgrenzen.ts`): Rezepte importieren nur `src/recipe/contract.ts` und Typen aus
`playwright`; `scripts/recipe-size.ts` lässt Rezepte bis 800 Zeilen zu (die gemeinsamen Checks prüfen sie darum
nicht auf 400); `src/recipe` kennt weder Server noch Oberfläche; die Oberfläche holt vom Server nur Typen.
`scripts/solid2.ts` (aus Soll) meldet Formen aus Solid 1.x mit dem Ersatz aus `docs/solid-2.0/MIGRATION.md`.

Die gemeinsamen Checks aus `firsttris/workflows` (`checks.json`: Dateien über 400 Zeilen, Importringe, jeder Text
übersetzt und benutzt, kein neues `let`) installiert die CI ohne Speichern:

```sh
bun add --dev --no-save "github:firsttris/workflows#v1" && bunx checks
```

Wird das abgelehnt, `firsttris/workflows` flach ins Scratchpad klonen und `bun <klon>/checks/cli.ts` aus der Wurzel
des Repositorys starten. Alte große Dateien stehen in `.checks/large-files.txt`; sie werden in einem eigenen Pull
Request geteilt. Alte `let` stehen in `.checks/let.txt`; `bunx checks let --clean` streicht die behobenen. Ein
Produktname im Code bekommt `i18n-ignore` auf seiner Zeile oder der davor.

Wenn sich `docs/` oder `mkdocs.yml` geändert haben (`pip install -r requirements-docs.txt`):

```sh
zensical build --strict
test -z "$(grep -L '^description:' docs/*.md)"   # jede Seite hat eine description
```

Ein Rezept wird nicht in der CI geprüft, sondern am echten Portal (Skill `recipe-author`, Schritt „Testen in der
App“). Ändert sich das Aussehen: `bun run screenshots` (Beispieldaten) und die Bilder vorher und nachher in den
Pull Request.

Die Regeln am Pull Request selbst (Titel, `Umgesetzt`/`Refs`, neue Abhängigkeiten, lange Funktionen) prüft vor dem
Push die Werkbank, siehe Skill `beitrag`. Was übersprungen wurde, gehört mit Grund in die Beschreibung des Pull
Requests, nie als bestanden.
