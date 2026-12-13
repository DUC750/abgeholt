/**
 * Login-Fenster bei langsamer Login-Seite (#133, aus der Prüfung): Kehrt die Prüfung nach „Abbrechen“ oder nach Ablauf
 * der Frist mit false zurück, darf das Fenster nicht erst die Login-Seite neu laden. Ein lokaler Server liefert die Login-Seite
 * beim zweiten Mal erst nach 8 Sekunden; headless Chromium über CDP, ohne Portal.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { defineBrowserRecipe } from "../src/recipe/contract.ts";
import { interactiveLogin } from "../src/recipe/login-window.ts";

const SLOW_MS = 8000;
let browser: Browser;
let cdpEndpoint: string;
let server: Server;
let base: string;
let startRequests = 0;
let checking: (() => void) | null = null;

beforeAll(async () => {
  const cdpPort = 20000 + Math.floor(Math.random() * 20000);
  browser = await chromium.launch({ args: [`--remote-debugging-port=${cdpPort}`] });
  cdpEndpoint = `http://127.0.0.1:${cdpPort}`;
  server = createServer((req, res) => {
    const send = () => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><body>ok</body></html>");
    };
    // Login-Seite (ohne Login-Wort im Pfad): beim ersten Mal schnell, danach langsam
    if (req.url === "/start") {
      startRequests += 1;
      if (startRequests === 1) send();
      else setTimeout(send, SLOW_MS);
      return;
    }
    send();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
// Jeder Test öffnet die Login-Seite zuerst schnell
beforeEach(() => {
  startRequests = 0;
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await browser.close();
});

const makeRecipe = () =>
  defineBrowserRecipe({
    id: "langsam-de",
    name: "Langsam",
    version: "1.0.0",
    loginUrl: `${base}/start`,
    async isLoggedIn({ page, signal }) {
      // Die Prüfung führt auf eine Seite außerhalb des Logins und wartet dann auf den Abbruch
      await page.goto(`${base}/konto`);
      checking?.();
      return new Promise<boolean>((resolve) => {
        const fallback = setTimeout(() => resolve(false), 10_000);
        signal.addEventListener("abort", () => {
          clearTimeout(fallback);
          resolve(false);
        });
      });
    },
    async listInvoices() {
      return [];
    },
    async download() {
      throw new Error("nicht gebraucht");
    },
  });

it("„Abbrechen“ während der Prüfung endet sofort, sonst lädt das Fenster erst die langsame Login-Seite neu", async () => {
  const cancel = new AbortController();
  const started = new Promise<void>((resolve) => {
    checking = () => {
      checking = null;
      resolve();
    };
  });
  const result = interactiveLogin({
    recipe: makeRecipe(),
    session: null,
    browser: { cdpEndpoint },
    signal: cancel.signal,
  });
  await started;
  const cancelledAt = Date.now();
  cancel.abort();
  expect(await result).toMatchObject({ status: "cancelled", messageCode: "login_cancelled" });
  expect(Date.now() - cancelledAt).toBeLessThan(3000);
});

it("Frist läuft während der Prüfung ab: „Zeit abgelaufen“ zur Frist, sonst lädt das Fenster erst die langsame Login-Seite neu", async () => {
  const begin = Date.now();
  const result = await interactiveLogin({
    recipe: makeRecipe(),
    session: null,
    browser: { cdpEndpoint },
    timeoutMs: 3000,
  });
  expect(result).toMatchObject({ status: "timeout", messageCode: "login_timeout" });
  // 3 s Frist und der Start des Fensters; mit Neuladen wären es mindestens 11 s
  expect(Date.now() - begin).toBeLessThan(7000);
  expect(startRequests).toBe(1);
});
