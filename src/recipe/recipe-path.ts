/**
 * Kennung und Ordner eines Rezepts im Repo, in beide Richtungen eindeutig: `recipes/<land>/<name>` hat die Kennung
 * `<name>-<land>` (`de/amazon` → `amazon-de`), `recipes/global/<name>` die Kennung `<name>` (`global/github` →
 * `github`). Ein Land ist ein Kürzel aus zwei Kleinbuchstaben; ein neues Land braucht nur einen neuen Ordner.
 * Darum darf ein globales Rezept nicht auf `-` und zwei Buchstaben enden, sonst wäre es von einem Länderrezept nicht
 * zu unterscheiden. Ohne Imports, damit auch die Oberfläche es nutzen kann (scripts/modulgrenzen.ts).
 */

/** Ordner für Rezepte, die kein bestimmtes Land brauchen */
const GLOBAL_FOLDER = "global";

const NAME = /^[a-z0-9][a-z0-9-]*$/;
const COUNTRY = /^[a-z]{2}$/;
const COUNTRY_SUFFIX = /^(.+)-([a-z]{2})$/;

/** Kennung zum Ordner unter recipes/, etwa `de/amazon` oder `recipes/global/github`; wirft bei einem ungültigen */
export function recipeIdFromPath(path: string): string {
  const parts = path
    .replace(/^recipes\//, "")
    .replace(/\/+$/, "")
    .split("/");
  const [folder, name] = parts;
  if (parts.length !== 2 || !folder || !name || !NAME.test(name))
    throw new Error(
      `„${path}“ ist kein Rezeptordner: erwartet recipes/<land>/<name> oder recipes/global/<name>`,
    );
  if (folder === GLOBAL_FOLDER) {
    if (COUNTRY_SUFFIX.test(name))
      throw new Error(
        `„${path}“: Ein globales Rezept endet nicht auf ein Länderkürzel; ein Rezept für ein Land gehört nach recipes/<land>/`,
      );
    return name;
  }
  if (!COUNTRY.test(folder))
    throw new Error(
      `„${path}“: Der Ordner „${folder}“ ist weder global noch ein Länderkürzel aus zwei Buchstaben`,
    );
  return `${name}-${folder}`;
}

/** Ordner unter recipes/ zur Kennung, etwa `amazon-de` → `de/amazon`, `github` → `global/github` */
export function recipePathFromId(id: string): string {
  if (!NAME.test(id)) throw new Error(`„${id}“ ist keine Kennung: Kleinbuchstaben, Ziffern und -`);
  const country = COUNTRY_SUFFIX.exec(id);
  return country ? `${country[2]}/${country[1]}` : `${GLOBAL_FOLDER}/${id}`;
}

/** Land eines Rezepts aus seiner Kennung, etwa `amazon-de` → `de`; ein globales wie `github` hat keins (`null`) */
export function countryOfRecipe(id: string): string | null {
  return COUNTRY_SUFFIX.exec(id)?.[2] ?? null;
}

/** Sprache und Zeitzone, mit denen sich der Browser eines Rezepts meldet */
export interface BrowserRegion {
  locale?: string;
  /** Ohne Angabe die Zeitzone des Rechners */
  timezoneId?: string;
}

/** Sprache und Zeitzone je Land (Ordner unter recipes/); `uk` ist das Vereinigte Königreich (ISO: GB) */
const REGIONS: Record<string, Required<BrowserRegion>> = {
  at: { locale: "de-AT", timezoneId: "Europe/Vienna" },
  au: { locale: "en-AU", timezoneId: "Australia/Sydney" },
  ca: { locale: "en-CA", timezoneId: "America/Toronto" },
  ch: { locale: "de-CH", timezoneId: "Europe/Zurich" },
  cz: { locale: "cs-CZ", timezoneId: "Europe/Prague" },
  de: { locale: "de-DE", timezoneId: "Europe/Berlin" },
  dk: { locale: "da-DK", timezoneId: "Europe/Copenhagen" },
  es: { locale: "es-ES", timezoneId: "Europe/Madrid" },
  fi: { locale: "fi-FI", timezoneId: "Europe/Helsinki" },
  fr: { locale: "fr-FR", timezoneId: "Europe/Paris" },
  ie: { locale: "en-IE", timezoneId: "Europe/Dublin" },
  it: { locale: "it-IT", timezoneId: "Europe/Rome" },
  nl: { locale: "nl-NL", timezoneId: "Europe/Amsterdam" },
  no: { locale: "nb-NO", timezoneId: "Europe/Oslo" },
  pl: { locale: "pl-PL", timezoneId: "Europe/Warsaw" },
  pt: { locale: "pt-PT", timezoneId: "Europe/Lisbon" },
  se: { locale: "sv-SE", timezoneId: "Europe/Stockholm" },
  uk: { locale: "en-GB", timezoneId: "Europe/London" },
  us: { locale: "en-US", timezoneId: "America/New_York" },
};

/** Länder, für die {@link browserRegion} Sprache und Zeitzone kennt */
export const REGION_COUNTRIES = Object.keys(REGIONS);

/**
 * Sprache und Zeitzone für den Browser eines Rezepts, aus dem Land seiner Kennung: `-de` meldet sich deutsch mit
 * Berliner Zeit, ein globales Rezept englisch (`en-US`) mit der Zeitzone des Rechners, weil es für jedes Land
 * gilt. Ein Land, das die Tabelle nicht kennt (etwa ein eigenes Rezept für ein neues Land), bekommt nichts Festes,
 * also die Vorgabe von Playwright (Sprache und Zeitzone des Rechners): Geraten wäre schlechter, denn viele Länder
 * haben mehrere Sprachen oder Zeitzonen; das Land kommt dann in die Tabelle.
 */
export function browserRegion(id: string): BrowserRegion {
  const country = countryOfRecipe(id);
  if (country === null) return { locale: "en-US" };
  return REGIONS[country] ?? {};
}

/** Wie ein Rezept im Repo den Vertrag importiert (recipes/<land>/<name>/recipe.ts) */
export const REPO_CONTRACT = "../../../src/recipe/contract.ts";
/** Wie ein eigenes Rezept im Datenordner ihn importiert (recipes/<kennung>/recipe.ts, eine Ebene weniger) */
export const OWN_CONTRACT = "../../src/recipe/contract.ts";

const replaceImport = (source: string, from: string, to: string) =>
  source.replace(
    new RegExp(`(["'])${from.replace(/[./]/g, "\\$&")}\\1`, "g"),
    (_m, quote: string) => `${quote}${to}${quote}`,
  );

/** Quelltext eines Rezepts aus dem Repo so, wie er als eigenes Rezept im Datenordner lädt */
export const toOwnRecipeSource = (source: string) =>
  replaceImport(source, REPO_CONTRACT, OWN_CONTRACT);

/** Quelltext eines eigenen Rezepts so, wie er im Repo unter recipes/<land>/<name>/ liegt */
export const toRepoRecipeSource = (source: string) =>
  replaceImport(source, OWN_CONTRACT, REPO_CONTRACT);
