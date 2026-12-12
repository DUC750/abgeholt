/**
 * Der Browser für Browser-Rezepte. Abgeholt startet ihn selbst (headless für Abrufe, mit Fenster
 * zum Anmelden) und beendet ihn danach. Jedes Konto bekommt einen eigenen Kontext mit seiner
 * gespeicherten Sitzung (storageState) und meldet sich in Sprache und Zeitzone des Landes, für das
 * das Rezept ist (`browserRegion` in recipe-path.ts).
 *
 * Zum Entwickeln kann statt dessen ein laufender Browser per CDP dienen (ABGEHOLT_CDP, Skill
 * browser-profile); dann trennt `close` nur die Verbindung.
 */
import type { Browser, BrowserContext } from "playwright";
import { chromium } from "./playwright.ts";
import { type BrowserRegion, browserRegion } from "./recipe-path.ts";

/** Cookies und Local Storage eines Kontexts, wie Playwright sie speichert. */
export type Session = Awaited<ReturnType<BrowserContext["storageState"]>>;

export interface BrowserSettings {
  /** Pfad zu einem installierten Chrome/Brave/Chromium; leer: Chromium von Playwright. */
  executablePath?: string;
  /** Laufender Browser mit Remote-Debugging, nur zum Entwickeln. */
  cdpEndpoint?: string;
  /** Abrufe mit sichtbarem Fenster, zur Fehlersuche. */
  headful?: boolean;
}

export interface OpenBrowser {
  browser: Browser;
  newContext(session: Session | null): Promise<BrowserContext>;
  close(): Promise<void>;
}

/**
 * Kein Browser zu finden (Issue #131). Die Anmeldung macht daraus den Code `login_browser_missing`, der Abruf zeigt
 * den Text in der Sprache des Rezepts (run-texts.ts).
 */
export class BrowserMissingError extends Error {}

export async function openBrowser(
  settings: BrowserSettings,
  options: {
    headless: boolean;
    /** Kennung des Rezepts; ihr Land bestimmt Sprache und Zeitzone */
    recipeId: string;
  },
): Promise<OpenBrowser> {
  const region = browserRegion(options.recipeId);
  if (settings.cdpEndpoint) {
    const browser = await chromium().connectOverCDP(settings.cdpEndpoint, { timeout: 10_000 });
    return {
      browser,
      newContext: (session) => contextFor(browser, session, region, undefined),
      // Trennt nur die Verbindung; der Browser läuft weiter
      close: () => browser.close().catch(() => {}),
    };
  }
  const headless = options.headless && !settings.headful;
  const browser = await chromium()
    .launch({
      headless,
      executablePath: settings.executablePath || undefined,
      args: ["--disable-blink-features=AutomationControlled"],
    })
    .catch((error: unknown) => {
      // Ohne installierten Browser und ohne Chromium von Playwright: sagen, was zu tun ist
      if (/executable doesn't exist|ENOENT/i.test(String(error))) {
        throw new BrowserMissingError(
          "Kein Browser gefunden: Google Chrome, Microsoft Edge, Brave oder Chromium installieren (nicht als Flatpak oder Snap), oder den Pfad in ABGEHOLT_BROWSER angeben bzw. prüfen",
        );
      }
      throw error;
    });
  // Headless meldet sich als „HeadlessChrome“; manche Portale lehnen das ab
  const userAgent = headless ? await plainUserAgent(browser) : undefined;
  return {
    browser,
    newContext: (session) => contextFor(browser, session, region, userAgent),
    close: () => browser.close().catch(() => {}),
  };
}

function contextFor(
  browser: Browser,
  session: Session | null,
  region: BrowserRegion,
  userAgent: string | undefined,
) {
  return browser.newContext({
    storageState: session ?? undefined,
    acceptDownloads: true,
    locale: region.locale,
    timezoneId: region.timezoneId,
    viewport: { width: 1280, height: 900 },
    userAgent,
  });
}

async function plainUserAgent(browser: Browser): Promise<string> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const ua = await page.evaluate(() => navigator.userAgent);
  await context.close();
  return ua.replace("HeadlessChrome", "Chrome");
}
