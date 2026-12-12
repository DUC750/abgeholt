/**
 * TDD-Review #104/#105: Ein gespeichertes Altziel mit {{constructor}}, {{__proto__}} und {{Recipe}} in Adresse, Header
 * und Parameter wird weiter zugestellt; der Text bleibt dabei wörtlich stehen.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { releasedAccount, testDir, until } from "./helpers.ts";

const recipe = defineApiRecipe({
  id: "beispiel",
  name: "Beispiel",
  version: "1.0.0",
  secrets: [{ name: "token", label: "API-Token" }],
  async listInvoices() {
    return [{ id: "r-1", date: "2026-11-02", total: 100, title: "November" }];
  },
  async download(_ctx, invoice) {
    return { bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF\n"), filename: `${invoice.id}.pdf` };
  },
});

let service: Service;
let db: Db;
let cipher: Cipher;
let cleanup: () => Promise<void>;
let sent: { url: string; headers: Headers; form: FormData }[];

beforeEach(async () => {
  const t = await testDir("webhook-url-review-delivery");
  cleanup = t.cleanup;
  sent = [];
  db = openDb(`${t.dir}/abgeholt.db`);
  cipher = await loadCipher(t.dir);
  service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher,
    now: () => new Date("2026-12-01T10:00:00Z"),
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({
        url: String(url),
        headers: new Headers(init.headers),
        form: init.body as FormData,
      });
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch,
  });
});

afterEach(async () => {
  await service.idle();
  db.$client.close();
  await cleanup();
});

describe("Altziel mit Namen aus Object.prototype und vertippten Platzhaltern", () => {
  it("wird weiter zugestellt und schickt die Texte wörtlich, statt Quelltext des Prototyps einzusetzen", async () => {
    const hook = await service.createWebhook({ name: "Alt", url: "https://example.org/x" });
    db.$client.run("UPDATE webhooks SET url = ?, params = ?, headers_ciphertext = ? WHERE id = ?", [
      "https://{{recipe}}.example.org/{{constructor}}/{{Recipe}}",
      JSON.stringify({ a: "{{__proto__}}", b: "{{Recipe}} {{invoice_id}}" }),
      await cipher.encrypt({ "X-A": "{{constructor}}", "X-B": "{{Recipe}}" }),
      hook.id,
    ]);
    const account = await releasedAccount(service, {
      recipeId: "beispiel",
      name: "A",
      secrets: { token: "t" },
    });
    await service.startRun(account.id, { since: "2026-01-01" });
    await until(
      () => sent.length,
      (n) => n === 1,
    );
    const [request] = sent;
    expect(request?.url).toBe("https://beispiel.example.org/{{constructor}}/{{Recipe}}");
    expect(request?.headers.get("x-a")).toBe("{{constructor}}");
    expect(request?.headers.get("x-b")).toBe("{{Recipe}}");
    expect(request?.form.get("a")).toBe("{{__proto__}}");
    expect(request?.form.get("b")).toBe("{{Recipe}} r-1");
  });
});
