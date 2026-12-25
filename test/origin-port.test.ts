/** Die eigene Seite ist die mit demselben Port: Eine andere Anwendung auf localhost darf die API nicht aufrufen. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import viteConfig from "../vite.config.ts";
import { testDir } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  const t = await testDir("origin-port");
  cleanup = t.cleanup;
  app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

const status = async (host: string, origin: string) =>
  (await app.app.request("http://localhost/api/v1/accounts", { headers: { host, origin } })).status;

describe("Origin mit Port", () => {
  it.each([
    ["localhost:4317", "http://localhost:4317"],
    ["127.0.0.1:4317", "http://127.0.0.1:4317"],
    ["[::1]:4317", "http://[::1]:4317"],
    ["localhost:5173", "http://localhost:5173"],
    ["localhost", "http://localhost"],
    ["localhost:80", "http://localhost"],
  ])("Host %s erlaubt %s", async (host, origin) => {
    expect(await status(host, origin)).toBe(200);
  });

  it.each([
    ["localhost:4317", "http://localhost:3000"],
    ["localhost:4317", "http://localhost"],
    ["127.0.0.1:4317", "http://localhost:5173"],
    ["localhost", "http://localhost:8080"],
    ["localhost:4317", "kein origin"],
  ])("Host %s weist %s ab", async (host, origin) => {
    expect(await status(host, origin)).toBe(403);
  });

  it("der Entwicklungsproxy lässt den Host stehen, damit er zum Origin passt", () => {
    const proxy = viteConfig.server?.proxy?.["/api"];
    expect(proxy).toMatchObject({ changeOrigin: false });
  });
});
