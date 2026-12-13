/**
 * „Anmeldung nötig“ mitten im Abruf (#133) über den Dienst: Das Konto steht danach so da wie nach einer
 * gescheiterten Anmelde-Prüfung vor dem Abruf (Status, Benachrichtigung, nächster Schritt „Anmelden“). Mit echtem
 * Chromium, ohne Portal.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineBrowserRecipe, LoginRequiredError } from "../src/recipe/contract.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { releasedAccount, testDir } from "./helpers.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** Wann die Sitzung beim Portal abläuft: vor dem Laden welcher Rechnung, oder nie */
let expiresAt: string | null = null;
let portal: { id: string; date: string }[] = [];

const recipe = defineBrowserRecipe({
  id: "sitzung-de",
  name: "Sitzung",
  version: "1.0.0",
  loginUrl: "https://abgeholt.invalid/login",
  async isLoggedIn() {
    return true;
  },
  async listInvoices() {
    return portal;
  },
  async download({ step }, invoice) {
    return step("PDF herunterladen", () => {
      if (invoice.id === expiresAt) throw new LoginRequiredError("Sitzung abgelaufen");
      return { bytes: pdf(invoice.id) };
    });
  },
});

describe("Anmeldung nötig mitten im Abruf, am Konto", () => {
  let service: Service;
  let cleanup: () => Promise<void>;
  let close: () => void;
  let notices: string[];
  let clock: number;

  beforeEach(async () => {
    const t = await testDir("login-required-service");
    cleanup = t.cleanup;
    notices = [];
    expiresAt = null;
    portal = [];
    clock = Date.parse("2026-12-01T10:00:00Z");
    const db = openDb(`${t.dir}/abgeholt.db`);
    close = () => db.$client.close();
    service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["sitzung-de", { recipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      // Die Uhr läuft: Ob die Sitzung neuer ist als der Abruf, entscheidet den Knopf am Konto
      now: () => {
        clock += 1000;
        return new Date(clock);
      },
      fetch: (async () => new Response("{}", { status: 201 })) as unknown as typeof fetch,
      notify: (_title, text) => notices.push(text),
    });
  });

  afterEach(async () => {
    await service.idle();
    close();
    await cleanup();
  });

  async function runAndWait(accountId: string) {
    const run = await service.startRun(accountId, { since: "2026-01-01" });
    await service.idle();
    return service.getRun(run.id);
  }

  it("meldet „Anmeldung nötig“ wie die Prüfung vor dem Abruf, sonst steht ein abgelaufenes Konto auf fehlgeschlagen und niemand meldet sich an", async () => {
    const account = await releasedAccount(service, { recipeId: "sitzung-de", name: "Sitzung" });
    portal = [{ id: "R-1", date: "2026-10-02" }];
    expect((await runAndWait(account.id)).status).toBe("ok");

    // Beim nächsten Abruf läuft die Sitzung nach der ersten neuen Rechnung ab
    portal = [
      { id: "R-1", date: "2026-10-02" },
      { id: "R-2", date: "2026-11-02" },
      { id: "R-3", date: "2026-11-15" },
      { id: "R-4", date: "2026-11-20" },
    ];
    expiresAt = "R-3";
    notices = [];
    const run = await runAndWait(account.id);
    expect(run).toMatchObject({
      status: "login_required",
      found: 4,
      downloaded: 1,
      skipped: 1,
      errors: [{ step: "PDF herunterladen", message: "Sitzung abgelaufen", invoiceId: "R-3" }],
    });
    expect(notices).toEqual(["Anmeldung nötig: in Abgeholt auf „Anmelden“ klicken"]);
    // Die vor dem Fehler geladene Rechnung bleibt gespeichert; R-4 wird nicht mehr geholt
    const ids = service
      .listInvoices({})
      .data.map((i) => i.invoiceId)
      .sort();
    expect(ids).toEqual(["R-1", "R-2"]);

    // Am Konto: wie nach „Anmeldung nötig“ vor dem Abruf zählt es zu „braucht Handeln“, der Knopf heißt
    // „Anmelden“ (src/ui/pages/AccountList.tsx, nextStep: nur eine Sitzung, die neuer ist als der Abruf, macht
    // daraus „Erneut abrufen“)
    const after = await service.getAccount(account.id);
    expect(after.lastRun?.status).toBe("login_required");
    expect(service.overview().accountsNeedingAttention).toBe(1);
    expect(after.sessionSavedAt === null || after.sessionSavedAt <= run.startedAt).toBe(true);
  });
});
