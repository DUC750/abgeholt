---
name: recipe-author
description: "Rezept für ein Portal schreiben oder reparieren: recipes/<land>/<name>/recipe.ts (API- oder Browser-Rezept) nach dem Vertrag in src/recipe/contract.ts, in der App testen, Pull Request. Wenn ein neues Portal dazukommen soll oder ein Abruf mit Fehlerbericht (Rezept, Version, Schritt) gescheitert ist."
---

# Rezept schreiben oder reparieren

Ein Rezept holt die Rechnungen eines Portals, **deterministisch und ohne LLM zur Laufzeit**. Der Agent erforscht
den Weg einmal, das Rezept spielt ihn danach immer gleich ab. Vertrag: `src/recipe/contract.ts`.

## Regeln

- **Mail vor API vor Browser.** Kommt die Rechnung als Anhang per Mail, braucht es kein Rezept (Schritt 1). Sonst:
  Hat das Portal eine API mit Rechnungen, wird es ein API-Rezept (`defineApiRecipe`, Token in `secrets`), sonst ein
  Browser-Rezept (`defineBrowserRecipe`).
- **Keine persönlichen Daten im Repo:** keine Kundennummern, Namen, Adressen, Rechnungsnummern, Screenshots
  oder HTML-Mitschnitte des echten Kontos – auch nicht in Kommentaren, Tests oder der README.
- **Der Agent sieht keine Zugangsdaten.** Zum Erkunden meldet sich der Nutzer im Entwickler-Profil selbst
  an (Skill `browser-profile`). Den automatischen Login (`login`) testet die App mit den Zugangsdaten,
  die der Nutzer am Konto hinterlegt hat; nie Passwörter in den Chat, ins Repo oder ins Protokoll.
- **Anmelden in drei Stufen** (App, nicht Rezept): Sitzung gültig → abrufen; sonst `login` mit
  hinterlegten Zugangsdaten; sonst „Anmeldung nötig“ und der Nutzer meldet sich im Login-Fenster an
  (`loginUrl`). Captchas löst das Rezept nie: dann einen Fehler werfen. Will das Portal mitten im Abruf eine
  neue Anmeldung (Umleitung auf den Login in `listInvoices` oder `download`), `throw new LoginRequiredError("…")`
  aus dem Vertrag; was dann geschieht: `docs/rezepte-entwickeln.md`, „By hand“.
- **Zweiter Faktor:** TOTP mit `ctx.hasTotp` / `ctx.totp()`; einen Code per E-Mail liest
  `ctx.mail.code({ from: "absender.example", label: "…" })` aus dem Postfach des Nutzers (sonst fragt es
  im Dialog) – erst aufrufen, wenn das Portal die Mail ausgelöst hat; einen Code per SMS fragt
  `ctx.ask.code("…")` in der UI ab. Passkey oder Push-App: wenn das Portal eine Alternative anbietet
  (meist die Authenticator-App), dorthin wechseln, sonst Fehler.
- **Selektoren über Rolle und Text** (`getByRole`, `getByLabel`, `getByText`) oder **interne JSON-Endpunkte**
  des Portals (im Netzwerk-Tab sichtbar, mit der Sitzung über `ctx.context.request` abrufbar). Keine
  generierten Klassen oder tiefen CSS-Pfade.
- **Möglichst ohne Sprache:** Rollen ohne Namen, Links und ihr `href`, `data-`-Attribute, die JSON-Aufrufe hinter
  der Seite. Text in Selektoren nur in der Sprache des Landesordners (Ausnahme sowie Sprache und Zeitzone des Browsers je Land:
  `docs/rezepte-entwickeln.md`, „Rules“).
- **Jeder Schritt hat einen Namen:** `await ctx.step("Open invoice list", () => …)`, in einem Rezept unter
  `recipes/<land>/` in der Sprache des Landes (unter `de/`: `"Rechnungsliste öffnen"`). Bricht er, steht der Name im
  Fehlerbericht. Kleine Schritte, sprechende Namen, ebenso Fehlermeldungen in der Sprache des Rezepts
  (docs/mitwirken.md, „Language“); Bezeichner im Code englisch.
- **Stabile IDs:** `id` ist die Rechnungsnummer oder eine andere Kennung, die sich nie ändert; Abgeholt lädt
  jede ID je Rezept nur einmal und gibt sie als `externalId` `<rezept>:<id>` an Haben (höchstens 100 Zeichen).
- **Datum** als `JJJJ-MM-TT`, **Betrag** in ganzen Cent (`total`), Währung nur, wenn nicht EUR.
- **Nach dem Erkunden den Ordner `.playwright-mcp/` löschen**, beim Neubau wie beim Reparieren: Der Playwright MCP
  legt dort Mitschnitte mit echten Daten aus dem Portal ab.
- **Fehlende Pflichtfelder und Gutschriften:** die Regeln stehen in `docs/rezepte-entwickeln.md`, „Rules“; vor dem
  Schreiben lesen.
- `download` liefert PDF oder E-Rechnungs-XML; bietet das Portal XRechnung/ZUGFeRD an, die nehmen.
- Nur lesen: nichts bestellen, kündigen, bestätigen oder Einstellungen ändern.

## Neues Rezept

1. **Portal prüfen, zuerst den Mailweg:** In der Hilfe und den Rechnungseinstellungen des Portals suchen, ob die
   Rechnung als Anhang per Mail kommt, ggf. erst nach einer Einstellung. Dann den Nutzer auf `docs/weitergabe.md`,
   „Invoices that arrive by e-mail“, hinweisen und ein Rezept nur bauen, wenn trotzdem eines gewünscht ist. Eine Mail
   nur mit Link zum Portal zählt nicht.
   Sonst: Gibt es eine API für Rechnungen (Doku, Entwickler-Einstellungen, Token)? → API-Rezept.
   Liefert sie die Rechnung als PDF, nicht nur Buchungsdaten? Die OpenAPI-Beschreibung kann irren: einen
   Endpunkt erst mit einem echten Abruf glauben; antwortet er nicht, im Dashboard mitschneiden, welchen
   Aufruf das Portal selbst zum Herunterladen nutzt (Cloudflare: `/billing/receipts/…/pdf` statt
   `/receipts/…/pdf`). Im README des Rezepts steht, wie man das Token mit den kleinsten Rechten anlegt.
2. **Browser vorbereiten** (nur Browser-Rezept): Skill `browser-profile`, Nutzer meldet sich an.
3. **Weg erforschen** mit dem Playwright MCP (`abgeholt-browser`, `.mcp.json`): Startseite → Rechnungsliste →
   eine Rechnung herunterladen. Auf Rollen und Texte achten, im Netzwerk nach JSON-Endpunkten schauen
   (`browser_network_requests`); ein JSON-Endpunkt ist stabiler als HTML.
   Woran erkennt man „angemeldet“? Das wird `isLoggedIn` (navigiert zur Rechnungsseite und prüft, ob
   das Portal auf den Login umleitet). Die Login-Seite ohne Sitzung in einem eigenen Headless-Chromium
   ansehen (`chromium.launch()`), nicht im Profil des Nutzers abmelden.
4. **Rezept schreiben:** `recipes/de/<name>/recipe.ts` für ein deutsches Rezept (Schritt 5), sonst
   `recipes/global/<name>/recipe.ts`; `<name>` ist der Name des Portals (Kleinbuchstaben, Ziffern, `-`). Die `id`
   kommt aus dem Ordner (`src/recipe/recipe-path.ts`, siehe `recipes/README.md`): `recipes/de/beispiel/` →
   `beispiel-de`, `recipes/global/beispiel/` → `beispiel`; ein globaler Name endet nicht auf `-` und zwei
   Buchstaben. `version: "1.0.0"`. Gerüst für `recipes/de/beispiel/recipe.ts`:

   ```ts
   import { defineBrowserRecipe } from "../../../src/recipe/contract.ts";

   export default defineBrowserRecipe({
     id: "beispiel-de",
     name: "Beispiel.de",
     version: "1.0.0",
     loginUrl: "https://www.beispiel.de/login",
     async isLoggedIn({ page }) {
       await page.goto("https://www.beispiel.de/konto/rechnungen");
       return !page.url().includes("/login");
     },
     async listInvoices({ page, step }, { since }) {
       await step("Rechnungsliste öffnen", () => page.goto("https://www.beispiel.de/konto/rechnungen"));
       return step("Rechnungen lesen", async () => { /* → [{ id, date, total, title, data }] */ return []; });
     },
     // optional, für den automatischen Login
     async login({ page, step, hasTotp, totp, ask }, { username, password }) {
       await step("Zugangsdaten eingeben", async () => { /* … */ });
       const code = hasTotp ? totp() : await ask.code("2FA-Code für Beispiel.de");
       await step("2FA-Code eingeben", async () => { /* … */ });
     },
     async download(ctx, invoice) {
       return ctx.step("PDF herunterladen", () =>
         ctx.download(() => ctx.page.getByRole("link", { name: `Rechnung ${invoice.id}` }).click()),
       );
     },
   });
   ```

   PDF hinter einer URL ohne Download-Dialog: `ctx.fetchFile(url)` lädt sie mit der Sitzung des Kontos
   (`{ status, contentType, bytes }`). Vorbilder: `recipes/global/github/` (Browser), `recipes/global/cloudflare/` (API).
5. **README.md** daneben: Als erster Absatz ein kurzer Satz, was man bekommt (steht auf der Rezeptkarte; höchstens 80
   Zeichen, ohne Menüpfad, `test/recipe-readmes.test.ts`). Dann Voraussetzungen (Konto-Art, 2FA, wo die Rechnungen im Portal liegen), was das Rezept
   liest, ob die Rechnung auch per Mail mit Anhang kommt und wo man das einschaltet, am Ende „Last checked: YYYY-MM-DD“ (deutsch „Zuletzt geprüft: JJJJ-MM-TT“). Ein deutsches Rezept nach
   docs/mitwirken.md („Language“) liegt unter `recipes/de/` (Kennung auf `-de`), heißt wie das Portal ohne Land
   (das zeigt der Katalog als Abzeichen) und bekommt eine deutsche README; unter `recipes/global/` ist sie englisch.
   Beschriftungen des Portals so, wie sie dort stehen. Keine persönlichen Daten.
6. **Testen in der App:** `bun run build && bun run start`, unter <http://localhost:4317> ein Konto mit dem
   Rezept anlegen. Browser-Rezept: Sitzung aus dem Entwickler-Profil übernehmen
   (`bun scripts/session-from-profile.ts <Konto-ID> <Domain>`) oder den Nutzer „Anmelden“ klicken lassen.
   „Abrufen“ (headless). Erwartet: Status „erfolgreich“, die Rechnungen erscheinen unter „Rechnungen“ und
   lassen sich anzeigen; ein zweiter Abruf lädt nichts neu („übersprungen“). Ohne UI:
   `curl -X POST localhost:4317/api/v1/accounts/<id>/runs -H 'content-type: application/json' -d '{"since":"2020-01-01"}'`.
   Hat das Rezept `login`: den Nutzer Zugangsdaten am Konto hinterlegen lassen, „Sitzung vergessen“
   (`DELETE /api/v1/accounts/<id>/session`), erneut abrufen; der Login muss unsichtbar klappen. Das
   Login-Fenster („Anmelden“) einmal mit dem Nutzer durchspielen. Blockt das Portal headless:
   `headless: false` im Rezept.
7. **Prüfen:** `bun run typecheck && bun run lint && bun run test`.
8. **Pull Request** „Rezept: <Name>“ mit dem, was getestet wurde (Anzahl Rechnungen, Zeitraum, ohne Nummern).

## Reparieren

Eingang ist der Fehlerbericht eines Abrufs (UI „Protokoll“ oder `GET /api/v1/runs/<id>`): Rezept, Version,
Schritt, Meldung.

1. Version im Bericht mit dem Rezept vergleichen (Kennung `amazon-de` → `recipes/de/amazon/recipe.ts`,
   `github` → `recipes/global/github/recipe.ts`); ist das Rezept schon neuer, erst damit
   abrufen.
2. Den Weg bis zum gescheiterten Schritt per MCP nachspielen und sehen, was sich geändert hat (Beschriftung,
   Ablauf, Endpunkt). `login_required` ist kein Rezeptfehler: Nutzer bitten, sich anzumelden – außer
   `isLoggedIn` erkennt eine Anmeldung nicht mehr, oder das Rezept wirft `LoginRequiredError` mitten im Abruf,
   obwohl die Sitzung gilt (Schritt und Meldung im Fehlerbericht).
3. Rezept korrigieren, **Version erhöhen** (Patch bei angepasstem Selektor, Minor bei neuem Weg), README
   „Last checked“ bzw. „Zuletzt geprüft“ aktualisieren.
4. Testen wie oben (Schritt 6 und 7), Pull Request „Rezept <Name>: <was sich geändert hat>“ mit dem
   Fehlerbericht (ohne persönliche Daten).
