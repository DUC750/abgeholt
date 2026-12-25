/** Beginn eines Abrufs ohne `since`: nur erfolgreiche Läufe zählen, die lückenlos an den vorigen anschließen */
import { afterEach, describe, expect, it } from "vitest";
import { runs } from "../src/server/db/schema.ts";
import { runService } from "./run-helpers.ts";

let cleanup: () => Promise<void>;
afterEach(() => cleanup());

async function setup(startDate?: string) {
  const clock = { now: new Date("2026-06-01T10:00:00Z") };
  const s = await runService(undefined, { now: () => clock.now });
  cleanup = s.cleanup;
  const account = await s.service.createAccount({
    recipeId: "beispiel",
    name: "Privat",
    ...(startDate ? { startDate } : {}),
  });
  const run = async (day: string, since?: string) => {
    clock.now = new Date(`${day}T10:00:00Z`);
    const started = await s.service.startRun(account.id, since ? { since } : {});
    await s.service.idle();
    return s.service.getRun(started.id).since;
  };
  /** Ein erfolgreicher Lauf aus einer älteren Version (ohne Markierung), mit dem Fenster von damals */
  const past = (day: string, since: string) =>
    s.db
      .insert(runs)
      .values({
        id: day,
        accountId: account.id,
        recipeId: "beispiel",
        recipeVersion: "1.0.0",
        status: "ok",
        since,
        startedAt: `${day}T10:00:00.000Z`,
      })
      .run();
  const latest = () => s.service.listRuns({ limit: 1 })[0]!;
  return { run, past, latest };
}

describe("Standardfenster", () => {
  it("bleibt nach einem Lauf mit engem since beim letzten lückenlosen", async () => {
    const { run } = await setup();
    await run("2026-06-01");
    await run("2026-11-01", "2026-10-30");
    expect(await run("2026-12-01")).toBe("2026-05-01");
  });

  it("zählt ein enges since beim ersten Lauf nicht: danach wieder ein Jahr zurück", async () => {
    const { run } = await setup();
    await run("2026-06-01", "2026-05-30");
    expect(await run("2026-06-02")).toBe("2025-06-02");
  });

  it("beginnt nach einem engen ersten Lauf wieder beim Startdatum", async () => {
    const { run } = await setup("2026-01-01");
    await run("2026-06-01", "2026-05-30");
    expect(await run("2026-06-02")).toBe("2026-01-01");
  });

  it("zählt ein eigenes since, das die Lücke schließt", async () => {
    const { run } = await setup();
    await run("2026-06-01");
    await run("2026-11-01", "2026-01-01");
    expect(await run("2026-12-01")).toBe("2026-10-01");
  });

  it("rückt mit jedem Lauf ohne since weiter", async () => {
    const { run } = await setup("2026-01-01");
    expect(await run("2026-06-01")).toBe("2026-01-01");
    expect(await run("2026-07-01")).toBe("2026-05-01");
    expect(await run("2026-08-01")).toBe("2026-05-31");
  });

  it("rechnet nach einem engen Lauf in der Vorgeschichte die lückenlos anschließenden Läufe mit", async () => {
    const { run, past } = await setup();
    past("2026-01-10", "2025-01-10");
    // einmal mit since=heute über MCP; danach rechnete die alte Version wie gewohnt 31 Tage vor dem letzten Lauf
    past("2026-01-20", "2026-01-20");
    past("2026-01-21", "2025-12-20");
    past("2026-06-01", "2025-12-21");
    past("2026-11-01", "2026-05-01");
    // Ohne Lücke geholt bis 01.11.: 31 Tage davor, nicht zurück bis Dezember 2025
    expect(await run("2026-12-01")).toBe("2026-10-01");
  });

  // Nach dem Update nichts ungefragt nachholen: sonst gingen bis zu ein Jahr alte Rechnungen an die Ziele
  it.each([undefined, "2025-01-01"])(
    "zählt jeden erfolgreichen Lauf von früher wie bisher (Startdatum %s)",
    async (startDate) => {
      const { run, past } = await setup(startDate);
      past("2026-11-01", "2026-10-30");
      expect(await run("2026-12-01")).toBe("2026-10-01");
    },
  );

  it("wendet die neue Regel auf Läufe nach der Vorgeschichte an", async () => {
    const { run, past, latest } = await setup();
    past("2026-06-01", "2026-05-30");
    await run("2026-11-01", "2026-10-30");
    expect(await run("2026-12-01")).toBe("2026-05-01");
    // Die Markierung bleibt intern
    expect(latest()).not.toHaveProperty("gapRule");
  });
});
