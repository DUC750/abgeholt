/** Läufe, die ein Absturz oder Neustart auf „running“ bzw. „waiting“ stehen ließ, werden beim Start beendet */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db/index.ts";
import { accounts, runs } from "../src/server/db/schema.ts";
import { testDir } from "./helpers.ts";
import { emptyRecipe } from "./run-helpers.ts";

describe("Start der App", () => {
  it("setzt offene Läufe auf „failed“ mit übersetzbarem Code, fertige bleiben", async () => {
    const t = await testDir("interrupted");
    const db = openDb(join(t.dir, "abgeholt.db"));
    db.insert(accounts).values({ id: "a", recipeId: "beispiel", name: "Privat" }).run();
    for (const status of ["running", "waiting", "ok"] as const)
      db.insert(runs)
        .values({
          id: status,
          accountId: "a",
          recipeId: "beispiel",
          recipeVersion: "1.0.0",
          status,
          since: "2026-01-01",
          log: JSON.stringify(["→ Schritt"]),
        })
        .run();
    db.$client.close();

    const app = await createApp({
      dataDir: t.dir,
      recipesDir: "",
      recipes: {
        recipes: new Map([["beispiel", { recipe: emptyRecipe, readme: null }]]),
        errors: [],
      },
      deliveryIntervalMs: 0,
      now: () => new Date("2026-12-01T10:00:00Z"),
    });
    for (const id of ["running", "waiting"])
      expect(app.service.getRun(id)).toMatchObject({
        status: "failed",
        finishedAt: "2026-12-01T10:00:00.000Z",
        log: ["→ Schritt"],
        errors: [{ messageCode: "run_interrupted", message: expect.stringContaining("Aborted") }],
      });
    expect(app.service.getRun("ok")).toMatchObject({ status: "ok", errors: [], finishedAt: null });
    await app.close();
    await t.cleanup();
  });
});

describe("Zweiter Start, während der Dienst läuft", () => {
  it("scheitert am belegten Port, ohne die laufenden Abrufe des ersten anzufassen", async () => {
    // Autostart (--background) neben einem von Hand gestarteten Dienst, oder `open`, wenn der Dienst gerade trödelt
    const running = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const t = await testDir("second-instance");
    const db = openDb(join(t.dir, "abgeholt.db"));
    db.insert(accounts).values({ id: "a", recipeId: "beispiel", name: "Privat" }).run();
    db.insert(runs)
      .values({
        id: "live",
        accountId: "a",
        recipeId: "beispiel",
        recipeVersion: "1.0.0",
        status: "running",
        since: "2026-01-01",
      })
      .run();
    try {
      const proc = Bun.spawn(["bun", "src/server/main.ts", "--background"], {
        env: { ...process.env, ABGEHOLT_PORT: String(running.port), ABGEHOLT_DATA: t.dir },
        stdout: "pipe",
        stderr: "pipe",
      });
      const exit = await Promise.race([proc.exited, Bun.sleep(15_000).then(() => "hängt")]);
      if (exit === "hängt") proc.kill();
      expect(await new Response(proc.stderr).text()).toContain("EADDRINUSE");
      expect(db.select({ status: runs.status }).from(runs).get()).toEqual({ status: "running" });
    } finally {
      running.stop(true);
      db.$client.close();
      await t.cleanup();
    }
  }, 20_000);
});
