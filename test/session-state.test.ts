/** Domain-Grenze von sessionForDomain mit gefälschtem Kontext: nur die Domain und ihre Subdomains. */
import type { BrowserContext } from "playwright";
import { expect, it, vi } from "vitest";
import { sessionForDomain } from "../scripts/session-state.ts";

const tab = (url: string, origin: string, entries: [string, string][]) => ({
  url: () => url,
  evaluate: async () => [origin, entries],
});

it("übernimmt nur die Domain und ihre Subdomains, bei Cookies und Origins", async () => {
  const hosts = ["portal.test", "konto.portal.test", "fremdesportal.test", ".fremdesportal.test"];
  const context = {
    cookies: async () => hosts.map((domain) => ({ name: "s", value: domain, domain })),
    pages: () => [
      ...hosts
        .filter((h) => !h.startsWith("."))
        .map((h) => tab(`https://${h}/`, `https://${h}`, [["token", h]])),
      // Adresse passt, aber der Tab ist inzwischen woanders: verworfen
      tab("https://portal.test/x", "https://fremdesportal.test", [["token", "fremd"]]),
      // localStorage nicht lesbar (z. B. Navigation während evaluate): Tab übersprungen, Rest kommt mit
      {
        url: () => "https://kaputt.portal.test/",
        evaluate: async () => {
          throw new Error("Execution context was destroyed\n  at geheim");
        },
      },
      // leerer localStorage: weggelassen
      tab("https://leer.portal.test/", "https://leer.portal.test", []),
    ],
  } as unknown as BrowserContext;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const session = await sessionForDomain(context, "portal.test");
  expect(warn.mock.calls).toEqual([
    [
      "localStorage von https://kaputt.portal.test nicht lesbar, übersprungen: Execution context was destroyed",
    ],
  ]);
  warn.mockRestore();
  expect(session.cookies.map((c) => c.domain)).toEqual(["portal.test", "konto.portal.test"]);
  expect(session.origins).toEqual([
    { origin: "https://portal.test", localStorage: [{ name: "token", value: "portal.test" }] },
    {
      origin: "https://konto.portal.test",
      localStorage: [{ name: "token", value: "konto.portal.test" }],
    },
  ]);
});

it("liest den localStorage von Tabs fremder Domains gar nicht erst", async () => {
  const foreign = vi.fn(async () => ["https://fremdesportal.test", [["token", "fremd"]]]);
  const context = {
    cookies: async () => [],
    pages: () => [{ url: () => "https://fremdesportal.test/", evaluate: foreign }],
  } as unknown as BrowserContext;
  const session = await sessionForDomain(context, "portal.test");
  expect(foreign).not.toHaveBeenCalled();
  expect(session.origins).toEqual([]);
});

it("nimmt die Domain ohne Rücksicht auf Groß-/Kleinschreibung (#131)", async () => {
  const context = {
    cookies: async () => [{ name: "s", value: "1", domain: ".example.com" }],
    pages: () => [tab("https://konto.example.com/", "https://konto.example.com", [["token", "x"]])],
  } as unknown as BrowserContext;
  const session = await sessionForDomain(context, "Example.COM");
  expect(session.cookies.map((c) => c.value)).toEqual(["1"]);
  expect(session.origins.map((o) => o.origin)).toEqual(["https://konto.example.com"]);
});
