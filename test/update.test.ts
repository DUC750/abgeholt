/**
 * #204 Punkt 1: Hinweis auf eine neue Version. Höchstens eine anonyme Anfrage am Tag an die GitHub-Releases,
 * abschaltbar; ohne Versionsnummer (aus dem Repo) keine. GitHub ist hier nachgestellt.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir, until } from "./helpers.ts";

const RELEASE_URL = "https://github.com/Speicherstadt/abgeholt/releases/tag/";

describe("Hinweis auf eine neue Version", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let apps: Awaited<ReturnType<typeof createApp>>[] = [];
  let requests: Request[];
  let signals: unknown[];
  let answer: () => Response;
  let now: Date;

  beforeEach(async () => {
    ({ dir, cleanup } = await testDir("update"));
    requests = [];
    signals = [];
    // html_url ist fremd und darf nicht als Link übernommen werden
    answer = () => Response.json({ tag_name: "v0.4.0", html_url: "https://boese.example/" });
    now = new Date("2026-12-24T08:00:00Z");
  });

  afterEach(async () => {
    for (const a of apps) await a.close();
    apps = [];
    await cleanup();
  });

  async function start(version: string | null = "0.3.5", deliveryIntervalMs = 0) {
    const app = await createApp({
      dataDir: dir,
      recipesDir: "recipes",
      version: version ?? undefined,
      now: () => now,
      deliveryIntervalMs,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push(new Request(input, init));
        signals.push(init?.signal);
        return answer();
      }) as typeof fetch,
    });
    apps.push(app);
    return app;
  }

  const status = async (app: Awaited<ReturnType<typeof createApp>>) =>
    (await app.app.request("/api/v1/settings/update", { headers: { Host: "localhost" } })).json();

  const enable = (app: Awaited<ReturnType<typeof createApp>>, enabled: boolean) =>
    app.app.request("/api/v1/settings/update", {
      method: "PUT",
      headers: { Host: "localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });

  it("meldet die neue Version mit selbst gebautem Link, nach einer anonymen GET-Anfrage", async () => {
    const app = await start();
    await app.service.checkForUpdateIfDue();

    expect(await status(app)).toEqual({
      supported: true,
      enabled: true,
      newer: { version: "0.4.0", url: `${RELEASE_URL}v0.4.0` },
    });
    expect(requests).toHaveLength(1);
    const request = requests[0]!;
    expect(request.method).toBe("GET");
    expect(request.url).toBe("https://api.github.com/repos/Speicherstadt/abgeholt/releases/latest");
    expect([...request.headers.keys()].sort()).toEqual(["accept", "user-agent"]);
    // Auch die eigene Version geht nicht mit
    expect(request.headers.get("user-agent")).toBe("Abgeholt");
    // Keiner Umleitung folgen und nicht ewig warten
    expect(request.redirect).toBe("error");
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });

  it("fragt höchstens einmal am Tag, auch nach einem Neustart", async () => {
    const first = await start();
    await first.service.checkForUpdateIfDue();
    now = new Date("2026-12-25T07:59:00Z");
    await first.service.checkForUpdateIfDue();
    const second = await start();
    await second.service.checkForUpdateIfDue();
    expect(requests).toHaveLength(1);
    expect((await status(second)).newer.version).toBe("0.4.0");

    now = new Date("2026-12-25T08:00:00Z");
    await second.service.checkForUpdateIfDue();
    expect(requests).toHaveLength(2);
  });

  it("fragt abgeschaltet nicht und zeigt nichts an", async () => {
    const app = await start();
    await app.service.checkForUpdateIfDue();
    expect((await enable(app, false)).status).toBe(200);
    expect(await status(app)).toEqual({ supported: true, enabled: false, newer: null });

    now = new Date("2026-12-30T08:00:00Z");
    await app.service.checkForUpdateIfDue();
    expect(requests).toHaveLength(1);
  });

  // Wie nach dem Zurückspielen einer Sicherung ohne secret.key (#204): Ein neuer Schlüssel entsteht
  async function restartWithoutKey() {
    for (const a of apps.splice(0)) await a.close();
    await rm(join(dir, "secret.key"));
    return start();
  }

  it("meldet nach verlorenem Schlüssel wieder neue Versionen", async () => {
    const first = await start();
    await first.service.checkForUpdateIfDue();
    const app = await restartWithoutKey();

    expect((await status(app)).supported).toBe(true);
    await app.service.checkForUpdateIfDue();
    expect((await status(app)).newer.version).toBe("0.4.0");
  });

  it("fragt nach verlorenem Schlüssel nicht, solange ein Abschalten nicht lesbar ist", async () => {
    const first = await start();
    await enable(first, false);
    const app = await restartWithoutKey();

    await app.service.checkForUpdateIfDue();
    expect(requests).toHaveLength(0);
    expect(await status(app)).toEqual({ supported: true, enabled: false, newer: null });
    expect((await enable(app, true)).status).toBe(200);
    await app.service.checkForUpdateIfDue();
    expect((await status(app)).newer.version).toBe("0.4.0");
  });

  it("fragt ohne eigene Versionsnummer nie (aus dem Repo)", async () => {
    const app = await start(null, 60_000);
    await app.service.checkForUpdateIfDue();
    expect(await status(app)).toEqual({ supported: false, enabled: true, newer: null });
    expect(requests).toHaveLength(0);
  });

  it("fragt in der App von selbst gleich nach dem Start", async () => {
    await start("0.3.5", 60_000);
    await until(
      () => requests.length,
      (n) => n === 1,
    );
  });

  it.each([
    ["0.4.0", "v0.4.0", null],
    ["0.10.0", "v0.9.9", null],
    ["0.9.9", "v0.10.0", "0.10.0"],
    ["1.0.0", "v0.9.0", null],
    ["0.4.0-rc.1", "v0.4.0", "0.4.0"],
  ])("Version %s, veröffentlicht %s: Hinweis %s", async (own, tag, expected) => {
    answer = () => Response.json({ tag_name: tag });
    const app = await start(own);
    await app.service.checkForUpdateIfDue();
    expect((await status(app)).newer?.version ?? null).toBe(expected);
  });

  it.each([
    ["Netzfehler", () => Response.error()],
    ["Rate-Limit", () => Response.json({ tag_name: "v9.0.0" }, { status: 403 })],
    ["kein JSON", () => new Response("<html>")],
    ["null", () => Response.json(null)],
    ["kein Text", () => Response.json({ tag_name: 9 })],
    ["fremdes Format", () => Response.json({ tag_name: "v9.0.0/../../evil" })],
    ["Zusatz", () => Response.json({ tag_name: "v9.0.0-rc.1" })],
    [
      "Ausnahme",
      () => {
        throw new Error("offline");
      },
    ],
  ])("bleibt still bei: %s", async (_, response) => {
    answer = response;
    const app = await start();
    await app.service.checkForUpdateIfDue();
    await app.service.checkForUpdateIfDue();
    expect((await status(app)).newer).toBeNull();
    // Auch ein Fehlschlag zählt als die Anfrage des Tages
    expect(requests).toHaveLength(1);
  });
});
