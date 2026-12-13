import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, BrowserContextOptions, Page, Request } from "playwright";
import { expect } from "vitest";
import type { Service } from "../src/server/service.ts";
import { UI_WAIT_MS } from "./ui-wait.ts";

/** Arbeitsordner unter .test-data/ (nicht /tmp: dort ist auf manchen Rechnern RAM). */
export async function testDir(name: string) {
  const dir = join(
    import.meta.dirname,
    "..",
    ".test-data",
    `${name}-${crypto.randomUUID().slice(0, 8)}`,
  );
  await mkdir(dir, { recursive: true });
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export async function until<T>(
  fn: () => T | Promise<T>,
  ok: (v: T) => boolean,
  timeoutMs = 20_000,
) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() > end) throw new Error(`Zeitüberschreitung, zuletzt: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Ein Konto, das wie vor #84 jede neue Rechnung sofort an die Ziele gibt: angelegt und gleich freigegeben („Nicht
 * senden“ ohne zurückgehaltene Rechnungen). Für Tests der Zustellung, nicht des ersten Abrufs.
 */
export async function releasedAccount(
  service: Pick<Service, "createAccount" | "releaseAccount">,
  input: Parameters<Service["createAccount"]>[0],
) {
  const account = await service.createAccount(input);
  service.releaseAccount(account.id, { send: false });
  return account;
}

/** `expect.poll` mit der Wartezeit der Oberflächen-Tests (`UI_WAIT_MS`, ui-wait.ts) statt der Standardzeit von 1 s */
export function uiPoll<T>(fn: () => T | Promise<T>) {
  return expect.poll(fn, { timeout: UI_WAIT_MS });
}

/** Kontext für Oberflächen-Tests: Warten und Seitenwechsel von Playwright dauern `UI_WAIT_MS` statt 30 s */
export async function uiContext(browser: Browser, options?: BrowserContextOptions) {
  const context = await browser.newContext(options);
  context.setDefaultTimeout(UI_WAIT_MS);
  context.setDefaultNavigationTimeout(UI_WAIT_MS);
  return context;
}

/**
 * Zählt die Anfragen einer Seite an eine Adresse: begonnen, fertig und abgebrochen. So prüfen Tests Aussagen wie
 * „spätestens nach der nächsten Abfrage“ als Reihenfolge von Ereignissen, nicht als Zeitraum (#132).
 */
export function trackRequests(page: Page, urlEnd: string, method = "GET") {
  const started: Request[] = [];
  const finished = new Set<Request>();
  const failed = new Set<Request>();
  const mine = (r: Request) => r.method() === method && r.url().endsWith(urlEnd);
  page.on("request", (r) => mine(r) && started.push(r));
  page.on("requestfinished", (r) => mine(r) && finished.add(r));
  page.on("requestfailed", (r) => mine(r) && failed.add(r));
  return {
    /** Keine Anfrage ist mehr unterwegs (jede ist fertig oder abgebrochen) */
    idle: () => started.every((r) => finished.has(r) || failed.has(r)),
    /** Anzahl der abgebrochenen Anfragen (etwa durch das Zeitlimit der App) */
    failed: () => failed.size,
  };
}

/**
 * Lässt die Seite 50 Nachrichten-Aufgaben (MessageChannel) abarbeiten. Danach sind Promise-Ketten durch, die schon
 * bereit waren, etwa die Verarbeitung einer Antwort, die die Seite bereits erhalten hat. Es wartet nicht auf Antworten,
 * die noch unterwegs sind: Dafür vorher auf deren Ereignis warten (`trackRequests`). Ohne Timer, weil eine angehaltene
 * Seitenuhr (`page.clock.pauseAt`) gefälschte Timer nicht mehr feuern lässt.
 */
export async function settle(page: Page) {
  await page.evaluate(async () => {
    const channel = new MessageChannel();
    for (let i = 0; i < 50; i += 1) {
      await new Promise<void>((resolve) => {
        channel.port1.onmessage = () => resolve();
        channel.port2.postMessage(0);
      });
    }
  });
}

/**
 * Hält die Seitenuhr an (`page.clock.pauseAt`) auf der Zeit, die die Seite beim Lesen hatte, ohne sie vorzustellen.
 * Die Uhr läuft bis dahin weiter; ist sie bei `pauseAt` schon darüber hinaus, wirft Playwright „Cannot fast-forward to
 * the past“, und der Versuch wird mit der neuen Zeit wiederholt. Gelingt der erste Versuch, steht die Uhr um die
 * Zeit dazwischen hinter der Echtzeit; das ist unkritisch, weil Tests nur vorstellen, was sie wollen.
 */
export async function pauseClock(page: Page) {
  for (;;) {
    const now = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(now);
      return;
    } catch (error) {
      if (!String(error).includes("fast-forward to the past")) throw error;
    }
  }
}
