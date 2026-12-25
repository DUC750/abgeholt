/**
 * Ohne Token nur von diesem Rechner: Der Host-Header ist frei wählbar, deshalb zählt bei ABGEHOLT_HOST ≠ 127.0.0.1
 * auch die Gegenstelle der Verbindung.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  const t = await testDir("access-peer");
  cleanup = t.cleanup;
  app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

/** Wie Bun.serve: Der Server kommt als zweites Argument und nennt die Gegenstelle */
const from = (address: string | null, headers: Record<string, string> = {}) =>
  app.app.request(
    "http://localhost/api/v1/accounts",
    { headers: { host: "localhost", ...headers } },
    { requestIP: () => (address === null ? null : { address }) },
  );

describe("Zugriff ohne Token", () => {
  it.each(["127.0.0.1", "127.8.8.8", "::1", "::ffff:127.0.0.1"])("von %s erlaubt", async (ip) => {
    expect((await from(ip)).status).toBe(200);
  });

  it.each(["192.168.1.20", "::ffff:10.0.0.5", "172.17.0.1", "fe80::1", null])(
    "von %s abgewiesen, auch mit Host localhost",
    async (ip) => {
      expect((await from(ip)).status).toBe(403);
    },
  );

  it("mit Token zählt nur das Token", async () => {
    await app.service.setAccessEnabled(true);
    const { token } = await app.service.createAccessToken({ name: "LAN", scopes: ["read"] });
    const headers = { host: "rechner.lan", authorization: `Bearer ${token}` };
    expect((await from("192.168.1.20", headers)).status).toBe(200);
  });
});
