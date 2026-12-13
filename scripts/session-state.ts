import type { BrowserContext } from "playwright";

const inDomain = (host: string, domain: string) => {
  const bare = host.replace(/^\./, "");
  return bare === domain || bare.endsWith(`.${domain}`);
};

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

/**
 * Sitzung einer Domain (und ihrer Subdomains) aus einem Browserkontext im Format von Playwrights storageState:
 * Cookies und localStorage. Über CDP kennt Playwright die Ursprünge schon offener Tabs nicht (storageState liefert
 * dann keine origins), deshalb wird der localStorage je offenem Tab der Domain selbst gelesen; das Portal muss im
 * Profil also geöffnet sein. Der Ursprung kommt aus dem Tab selbst (location.origin), denn die Adresse kann sich
 * zwischen url() und evaluate() ändern; passt er nicht zur Domain, wird der Tab verworfen. Lässt sich der
 * localStorage eines Tabs nicht lesen (Sandbox, Navigation mitten im Lesen), wird nur dieser Tab übersprungen. Leerer localStorage
 * bleibt weg (wie bei Playwright).
 */
export async function sessionForDomain(context: BrowserContext, requested: string) {
  // Cookie-Domains und Hosts aus Adressen sind klein geschrieben (RFC 4343: Namen ohne Unterschied)
  const domain = requested.toLowerCase();
  const cookies = (await context.cookies()).filter((c) => inDomain(c.domain, domain));
  const origins = new Map<string, { name: string; value: string }[]>();
  for (const page of context.pages()) {
    const host = hostOf(page.url());
    if (!host || !inDomain(host, domain)) continue;
    let result: readonly [string, [string, string][]];
    try {
      result = await page.evaluate(
        () => [location.origin, Object.entries(window.localStorage)] as const,
      );
    } catch (error) {
      // z. B. SecurityError (CSP sandbox) oder Navigation während evaluate: Tab auslassen, Cookies bleiben
      const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0];
      console.warn(
        `localStorage von ${new URL(page.url()).origin} nicht lesbar, übersprungen: ${reason}`,
      );
      continue;
    }
    const [origin, localStorage] = result;
    const originHost = hostOf(origin);
    if (!/^https?:/.test(origin) || !originHost || !inDomain(originHost, domain)) continue;
    if (origins.has(origin) || localStorage.length === 0) continue;
    origins.set(
      origin,
      localStorage.map(([name, value]) => ({ name, value })),
    );
  }
  return {
    cookies,
    origins: [...origins].map(([origin, localStorage]) => ({ origin, localStorage })),
  };
}
