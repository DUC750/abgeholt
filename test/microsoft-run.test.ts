/**
 * Doku-Regel aus #85 (docs/anmelden.md, „No longer valid“): Gilt die Verbindung zu Microsoft nicht mehr, sagt es auch
 * der Abruf, nicht nur der Test des Postfachs. Nachgebauter Endpunkt von Microsoft, erfundene Werte.
 */
import { describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService } from "../src/server/service.ts";
import { releasedAccount, testDir, until } from "./helpers.ts";

const CLIENT_ID = "11111111-2222-3333-4444-555555555555";

/** Rezept, das einen Code aus dem Postfach braucht */
const mailRecipe = defineApiRecipe({
  id: "mailcode",
  name: "Mailcode",
  version: "1.0.0",
  async listInvoices({ mail, step }) {
    const code = await step("Code aus der Mail", () =>
      mail.code({ from: "portal.example", label: "Code aus der E-Mail" }),
    );
    return [{ id: `R-${code}`, date: "2026-12-01" }];
  },
  async download() {
    return { bytes: new TextEncoder().encode("%PDF-1.4") };
  },
});

describe("Abruf mit einer Verbindung zu Microsoft, die nicht mehr gilt", () => {
  it("widerrufener Refresh-Token: sonst stünde im Protokoll des Abrufs nicht, dass man erneut verbinden muss", async () => {
    const t = await testDir("microsoft-run");
    const db = openDb(`${t.dir}/abgeholt.db`);
    const tokenReplies: Record<string, unknown>[] = [
      { token_type: "Bearer", expires_in: 0, access_token: "at-1", refresh_token: "rt-1" },
      { error: "invalid_grant", error_codes: [70000] },
    ];
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["mailcode", { recipe: mailRecipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      now: () => new Date("2026-12-05T10:00:00Z"),
      askTimeoutMs: 50,
      fetch: (async (input: RequestInfo | URL) => {
        const body = String(input).endsWith("/devicecode")
          ? {
              device_code: "dc-1",
              user_code: "ABCD-1234",
              verification_uri: "https://microsoft.com/devicelogin",
              expires_in: 900,
              interval: 0,
            }
          : (tokenReplies.shift() ?? { error: "authorization_pending" });
        return new Response(JSON.stringify(body), {
          status: "error" in body ? 400 : 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
      // Käme der Abruf bis zum Postfach, wäre die Prüfung sinnlos
      mailSource: () => async () => {
        throw new Error("Postfach darf nicht gelesen werden");
      },
    });
    try {
      await service.startMicrosoft({ user: "ich@outlook.com", clientId: CLIENT_ID });
      await until(
        () => service.getMicrosoftStatus().status,
        (status) => status === "connected",
      );
      const account = await service.createAccount({ recipeId: "mailcode", name: "A" });
      const run = await service.startRun(account.id, { since: "2026-01-01" });
      await service.idle();
      const log = service.getRun(run.id).log.join("\n");
      expect(log).toContain("gilt nicht mehr");
      expect(log).toContain("erneut");
      expect((await service.getMailSettings())?.microsoft?.needsReconnect).toBe(true);
    } finally {
      await service.idle();
      db.$client.close();
      await t.cleanup();
    }
  });
});

/** Rezept mit einer Rechnung, ohne Postfach */
const plainRecipe = defineApiRecipe({
  id: "plain",
  name: "Plain",
  version: "1.0.0",
  async listInvoices() {
    return [{ id: "R-1", date: "2026-12-01" }];
  },
  async download() {
    return { bytes: new TextEncoder().encode("%PDF-1.4") };
  },
});

describe("Zustellung per E-Mail, wenn die Verbindung zu Microsoft sich nicht erneuern lässt", () => {
  it("behält Microsofts Wortlaut in der Zustellung (#131)", async () => {
    const t = await testDir("microsoft-delivery");
    const db = openDb(`${t.dir}/abgeholt.db`);
    const tokenReplies: Record<string, unknown>[] = [
      { token_type: "Bearer", expires_in: 0, access_token: "at-1", refresh_token: "rt-1" },
      { error: "temporarily_unavailable", error_codes: [90033] },
    ];
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["plain", { recipe: plainRecipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      now: () => new Date("2026-12-05T10:00:00Z"),
      fetch: (async (input: RequestInfo | URL) => {
        const body = String(input).endsWith("/devicecode")
          ? {
              device_code: "dc-1",
              user_code: "ABCD-1234",
              verification_uri: "https://microsoft.com/devicelogin",
              expires_in: 900,
              interval: 0,
            }
          : (tokenReplies.shift() ?? { error: "authorization_pending" });
        return new Response(JSON.stringify(body), {
          status: "error" in body ? 400 : 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
      sendMail: async () => {
        throw new Error("Ohne Anmeldung darf nichts gesendet werden");
      },
    });
    try {
      await service.startMicrosoft({ user: "ich@outlook.com", clientId: CLIENT_ID });
      await until(
        () => service.getMicrosoftStatus().status,
        (status) => status === "connected",
      );
      await service.saveSmtpSettings({ source: "mailbox" });
      await service.createWebhook({
        kind: "email",
        name: "Mail",
        to: "buch@beispiel.test",
        subject: "Rechnung",
      });
      const account = await releasedAccount(service, { recipeId: "plain", name: "A" });
      await service.startRun(account.id, { since: "2026-01-01" });
      await service.idle();
      const [delivery] = service.listDeliveries({});
      expect(delivery?.lastErrorCode).toBe("microsoft_refused");
      expect(delivery?.lastErrorDetail).toBe("temporarily_unavailable (AADSTS90033)");
    } finally {
      await service.idle();
      db.$client.close();
      await t.cleanup();
    }
  });
});
