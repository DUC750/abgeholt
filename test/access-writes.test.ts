/** Der Zugang liegt in einem Eintrag: Gleichzeitige Änderungen dürfen einander nicht zurückschreiben. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  const t = await testDir("access-writes");
  cleanup = t.cleanup;
  app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

/** Ein eingeschalteter Zugang mit einem Token, das gerade einen Aufruf gemacht hat */
async function caller() {
  await app.service.setAccessEnabled(true);
  const { token, id } = await app.service.createAccessToken({ name: "A", scopes: ["read"] });
  const access = await app.service.authenticate(`Bearer ${token}`);
  if (!access) throw new Error("Token gilt nicht");
  return { token, id, record: () => app.service.recordCall(access, "GET /x", true, 1) };
}

describe("gleichzeitig mit dem Protokoll eines Aufrufs", () => {
  it("bleibt ein Widerruf bestehen", async () => {
    const { token, id, record } = await caller();
    await Promise.all([app.service.revokeAccessToken(id), record()]);
    expect(await app.service.authenticate(`Bearer ${token}`)).toBeNull();
    const again = await caller();
    await Promise.all([again.record(), app.service.revokeAccessToken(again.id)]);
    expect(await app.service.authenticate(`Bearer ${again.token}`)).toBeNull();
  });

  it("bleibt das Abschalten bestehen", async () => {
    const { record } = await caller();
    await Promise.all([record(), app.service.setAccessEnabled(false), record()]);
    expect((await app.service.getAccessSettings()).enabled).toBe(false);
  });

  it("bleibt ein neues Token bestehen und jeder Aufruf steht im Protokoll", async () => {
    const { record } = await caller();
    const before = (await app.service.getAccessSettings()).calls.length;
    const [, created] = await Promise.all([
      record(),
      app.service.createAccessToken({ name: "Neu", scopes: ["read"] }),
      record(),
    ]);
    const settings = await app.service.getAccessSettings();
    expect(settings.tokens.map((t) => t.id)).toContain(created.id);
    expect(settings.calls.length).toBe(before + 2);
  });

  it("ein unbekanntes Token zu widerrufen hält spätere Änderungen nicht auf", async () => {
    await expect(app.service.revokeAccessToken("gibt-es-nicht")).rejects.toThrow();
    await app.service.setAccessEnabled(true);
    expect((await app.service.getAccessSettings()).enabled).toBe(true);
  });
});
