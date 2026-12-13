/**
 * Entwicklerwerkzeug session-from-profile: aus dem Browserprofil (hier ein eigenes Headless-Chromium über CDP)
 * kommen Cookies und localStorage der Domain, und eine neue Sitzung der App liest beides. Erfundene Seite,
 * keine echten Daten.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type BrowserContext, chromium } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sessionForDomain } from "../scripts/session-state.ts";
import { testDir } from "./helpers.ts";

const html = "<!doctype html><title>Erfundenes Portal</title><p>Portal</p>";
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(html);
});
let port = 0;

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());

it("übernimmt Cookies und localStorage der Domain, nichts von anderen", async () => {
  const cdpPort = 20000 + Math.floor(Math.random() * 20000);
  const profileDir = await testDir("session-from-profile");
  const profile = await chromium.launchPersistentContext(profileDir.dir, {
    args: [`--remote-debugging-port=${cdpPort}`],
  });
  const app = await chromium.launch();
  try {
    // „Profil“: Sitzung im Cookie und im localStorage, dazu eine fremde Domain (localhost)
    for (const host of ["127.0.0.1", "localhost"]) {
      const page = await profile.newPage();
      await page.goto(`http://${host}:${port}/`);
      await profile.addCookies([
        { name: "sitzung", value: `cookie-${host}`, url: `http://${host}:${port}/` },
      ]);
      await page.evaluate((h) => localStorage.setItem("token", `token-${h}`), host);
    }

    const connected = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const state = await sessionForDomain(connected.contexts()[0] as BrowserContext, "127.0.0.1");
    await connected.close();
    expect(state.cookies.map((c) => c.value)).toEqual(["cookie-127.0.0.1"]);
    expect(state.origins).toEqual([
      {
        origin: `http://127.0.0.1:${port}`,
        localStorage: [{ name: "token", value: "token-127.0.0.1" }],
      },
    ]);

    // „App“: neuer Kontext mit dieser Sitzung liest beides
    const context = await app.newContext({ storageState: state });
    const fresh = await context.newPage();
    await fresh.goto(`http://127.0.0.1:${port}/`);
    expect((await context.cookies()).map((c) => c.value)).toEqual(["cookie-127.0.0.1"]);
    expect(await fresh.evaluate(() => localStorage.getItem("token"))).toBe("token-127.0.0.1");
  } finally {
    await app.close();
    await profile.close();
    await profileDir.cleanup();
  }
});

it("ohne Cookies und localStorage der Domain: nichts gesendet, Ende mit Fehler (#131)", async () => {
  const cdpPort = 20000 + Math.floor(Math.random() * 20000);
  const profileDir = await testDir("session-from-profile-leer");
  const profile = await chromium.launchPersistentContext(profileDir.dir, {
    args: [`--remote-debugging-port=${cdpPort}`],
  });
  // „Abgeholt“: zählt, was ankommt; ein PUT mit leerer Sitzung würde die des Kontos leeren
  const requests: string[] = [];
  const abgeholt = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.writeHead(204);
    res.end();
  });
  await new Promise<void>((done) => abgeholt.listen(0, "127.0.0.1", done));
  try {
    const base = `http://127.0.0.1:${(abgeholt.address() as AddressInfo).port}`;
    const run = Bun.spawn(
      [
        "bun",
        "scripts/session-from-profile.ts",
        "konto-1",
        "leer.test",
        `http://127.0.0.1:${cdpPort}`,
        base,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [code, errors] = await Promise.all([run.exited, new Response(run.stderr).text()]);
    expect(requests).toEqual([]);
    expect(code).toBe(1);
    expect(errors).toContain("leer.test");
  } finally {
    abgeholt.close();
    await profile.close();
    await profileDir.cleanup();
  }
});
