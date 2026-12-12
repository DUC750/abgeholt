/**
 * Schon gespeicherte Ziele bleiben unberührt (#104, #105): Ein Webhook, der vor der strengen Prüfung gespeichert wurde
 * und sie verletzt, wird weiter zugestellt und lässt sich umbenennen und an- oder ausschalten, auch wenn die
 * Oberfläche dabei die unveränderte Adresse mitschickt. Abgewiesen wird erst eine geänderte Adresse.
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
    const bytes = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
    return { bytes, filename: `${invoice.id}.pdf` };
  },
});

let service: Service;
let db: Db;
let cleanup: () => Promise<void>;
let calls: string[];
let cipher: Cipher;

beforeEach(async () => {
  const t = await testDir("webhook-url-existing");
  cleanup = t.cleanup;
  calls = [];
  db = openDb(`${t.dir}/abgeholt.db`);
  cipher = await loadCipher(t.dir);
  service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map([["beispiel", { recipe, readme: null }]]),
    cipher,
    now: () => new Date("2026-12-01T10:00:00Z"),
    fetch: (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch,
  });
});

afterEach(async () => {
  await service.idle();
  db.$client.close();
  await cleanup();
});

/** Ein Ziel, wie es vor der strengen Prüfung gespeichert werden konnte */
async function storedTarget(url: string, params: Record<string, string> = {}) {
  const hook = await service.createWebhook({ name: "Alt", url: "https://example.org/x" });
  db.$client.run("UPDATE webhooks SET url = ?, params = ? WHERE id = ?", [
    url,
    JSON.stringify(params),
    hook.id,
  ]);
  return hook.id;
}

describe("Gespeicherte Ziele, die die strenge Prüfung verletzen", () => {
  it("lassen sich umbenennen und ausschalten, auch mit unveränderter Adresse, damit niemand ein laufendes Ziel löschen muss", async () => {
    const url = "https://{{recipe}}.example.org/{{constructor}}";
    const params = { id: "{{__proto__}}" };
    const id = await storedTarget(url, params);
    const renamed = await service.updateWebhook(id, { name: "Neu", url, params, headers: {} });
    expect(renamed).toMatchObject({ name: "Neu", url, params });
    expect((await service.updateWebhook(id, { enabled: false })).enabled).toBe(false);
  });

  it("lassen sich auch umbenennen, wenn die Oberfläche Leerzeichen am Rand abschneidet, damit ein per API gespeichertes Ziel nicht festhängt", async () => {
    const id = await storedTarget(" https://@example.org/x ", { id: " {{constructor}} " });
    const renamed = await service.updateWebhook(id, {
      name: "Neu",
      url: "https://@example.org/x",
      params: { id: "{{constructor}}" },
    });
    expect(renamed.name).toBe("Neu");
  });

  it("weisen eine geänderte Adresse ab und behalten die alte, damit die neue Regel ab der nächsten Änderung gilt", async () => {
    const url = "https://user@example.org/x";
    const id = await storedTarget(url);
    await expect(
      service.updateWebhook(id, { url: "https://user@example.org/y" }),
    ).rejects.toMatchObject({ status: 400, messageCode: "webhook_url_userinfo" });
    expect(await service.getWebhook(id)).toMatchObject({ url });
  });

  it("werden weiter zugestellt, damit ein Update keine laufende Weitergabe abbricht", async () => {
    await storedTarget("https://{{recipe}}.example.org/upload");
    const account = await releasedAccount(service, {
      recipeId: "beispiel",
      name: "A",
      secrets: { token: "t" },
    });
    await service.startRun(account.id, { since: "2026-01-01" });
    await until(
      () => calls.length,
      (n) => n === 1,
    );
    expect(calls).toEqual(["https://beispiel.example.org/upload"]);
  });
});

describe("E-Mail-Ziele, die vor #104 gespeichert wurden", () => {
  it("lassen sich mit unverändertem Betreff umbenennen, damit die Oberfläche beim Speichern nicht scheitert", async () => {
    const hook = await service.createWebhook({
      kind: "email",
      name: "Alt",
      to: "belege@example.org",
      subject: "Rechnung",
    });
    db.$client.run("UPDATE webhooks SET email_subject = ?, email_text = ? WHERE id = ?", [
      "Rechnung {{constructor}}",
      "{{__proto__}}",
      hook.id,
    ]);
    const renamed = await service.updateWebhook(hook.id, {
      name: "Neu",
      to: "belege@example.org",
      subject: "Rechnung {{constructor}}",
      text: "{{__proto__}}",
    });
    expect(renamed.name).toBe("Neu");
    await expect(
      service.updateWebhook(hook.id, { subject: "Neu {{constructor}}" }),
    ).rejects.toMatchObject({ status: 400, messageCode: "webhook_unknown_placeholders" });
  });
});

describe("Die Ausnahme für unveränderte Felder lockert sonst nichts", () => {
  it("weist Felder der anderen Art weiter ab, auch wenn sie dem leeren gespeicherten Wert gleichen, damit nichts still entfällt", async () => {
    const hook = await service.createWebhook({ name: "W", url: "https://example.org/x" });
    await expect(service.updateWebhook(hook.id, { text: "" })).rejects.toMatchObject({
      messageCode: "target_field_not_applicable",
    });
  });

  it("weist eine neue Adresse mit unsichtbarem Zeichen davor ab, damit kein Ziel gespeichert wird, das nie zugestellt werden kann", async () => {
    const hook = await service.createWebhook({ name: "W", url: "https://example.org/x" });
    await expect(
      service.updateWebhook(hook.id, { url: "　https://example.org/x" }),
    ).rejects.toMatchObject({ messageCode: "webhook_url_invalid" });
  });
});

describe("Ziele mit vertipptem Platzhalter von früher", () => {
  const rejected = { status: 400, messageCode: "webhook_unknown_placeholders" };

  it("Webhook: bleibt schaltbar, wie die Oberfläche speichert (Header leer), und weist erst geänderte Werte ab", async () => {
    const url = "https://example.org/{{Recipe}}";
    const params = { id: "{{Recipe}}" };
    const id = await storedTarget(url, params);
    db.$client.run("UPDATE webhooks SET headers_ciphertext = ? WHERE id = ?", [
      await cipher.encrypt({ A: "{{Recipe}}" }),
      id,
    ]);
    const sent = { url, params, headers: { A: "" } };
    const renamed = await service.updateWebhook(id, { ...sent, name: "Neu", enabled: false });
    expect(renamed).toMatchObject({ name: "Neu", enabled: false, headerNames: ["A"] });
    expect((await service.updateWebhook(id, { ...sent, enabled: true })).enabled).toBe(true);
    for (const change of [
      { url: `${url}/y` },
      { params: { id: "x {{Recipe}}" } },
      { headers: { A: "x {{Recipe}}" } },
    ]) {
      await expect(service.updateWebhook(id, change)).rejects.toMatchObject(rejected);
    }
  });

  it("E-Mail-Ziel: bleibt schaltbar und weist erst geänderten Betreff oder Text ab", async () => {
    const hook = await service.createWebhook({
      kind: "email",
      name: "Alt",
      to: "belege@example.org",
      subject: "Rechnung",
    });
    db.$client.run("UPDATE webhooks SET email_subject = ?, email_text = ? WHERE id = ?", [
      "{{Recipe}}",
      "Hallo {{Recipe}}",
      hook.id,
    ]);
    const sent = { to: "belege@example.org", subject: "{{Recipe}}", text: "Hallo {{Recipe}}" };
    const renamed = await service.updateWebhook(hook.id, { ...sent, name: "Neu", enabled: false });
    expect(renamed).toMatchObject({ name: "Neu", enabled: false });
    expect((await service.updateWebhook(hook.id, { ...sent, enabled: true })).enabled).toBe(true);
    for (const change of [{ subject: "x {{Recipe}}" }, { text: "x {{Recipe}}" }]) {
      await expect(service.updateWebhook(hook.id, change)).rejects.toMatchObject(rejected);
    }
  });
});

describe("changedOnly: Parameter", () => {
  const rejected = { status: 400, messageCode: "webhook_unknown_placeholders" };

  it("speichert sonst einen neuen Parameter mit unbekanntem Platzhalter, wenn ein gespeicherter Wert \\0 ist (früherer Ersatzwert beim Vergleich)", async () => {
    const hook = await service.createWebhook({
      name: "W",
      url: "https://example.org/x",
      params: { a: "\u0000" },
    });
    await expect(
      service.updateWebhook(hook.id, { params: { b: "{{doc_id}}" } }),
    ).rejects.toMatchObject(rejected);
    expect(await service.getWebhook(hook.id)).toHaveProperty("params", { a: "\u0000" });
  });

  it("speichert sonst einen neuen Parameter mit unbekanntem Platzhalter, wenn zwei gespeicherte Schlüssel nach trim gleich sind", async () => {
    const hook = await service.createWebhook({
      name: "W",
      url: "https://example.org/x",
      params: { k: "v", " k": "v" },
    });
    await expect(
      service.updateWebhook(hook.id, { params: { k: "v", z: "{{doc_id}}" } }),
    ).rejects.toMatchObject(rejected);
  });

  it("prüft jeden neuen oder geänderten Parameter einzeln, damit ein alter Wert weder Neues durchlässt noch Gutes sperrt", async () => {
    const hook = await service.createWebhook({ name: "W", url: "https://example.org/x" });
    const id = hook.id;
    db.$client.run("UPDATE webhooks SET params = ? WHERE id = ?", [
      JSON.stringify({ a: "{{constructor}}" }),
      id,
    ]);
    await expect(
      service.updateWebhook(id, { params: { a: "{{constructor}}", b: "{{doc_id}}" } }),
    ).rejects.toMatchObject({ ...rejected, params: { placeholders: "{{doc_id}}" } });
    const next = { a: "{{constructor}}", b: "{{invoice_id}}" };
    expect(await service.updateWebhook(id, { params: next })).toMatchObject({ params: next });
  });
});

describe("Doku: „A destination saved earlier with a misspelled placeholder keeps sending it literally until you change that value“", () => {
  it("nimmt einen unveränderten Headerwert per API an, sonst scheitert ein PATCH, der nichts ändert", async () => {
    const hook = await service.createWebhook({ name: "Alt", url: "https://example.org/x" });
    db.$client.run("UPDATE webhooks SET headers_ciphertext = ? WHERE id = ?", [
      await cipher.encrypt({ A: "{{Recipe}}" }),
      hook.id,
    ]);
    const renamed = await service.updateWebhook(hook.id, {
      name: "Neu",
      headers: { A: "{{Recipe}}" },
    });
    expect(renamed).toMatchObject({ name: "Neu" });
    await expect(
      service.updateWebhook(hook.id, { headers: { A: "{{Recipe}}", B: "{{doc_id}}" } }),
    ).rejects.toMatchObject({ status: 400, params: { placeholders: "{{doc_id}}" } });
  });
});

describe("Doku: „anything made of ASCII letters, digits, _ and - in double braces counts as a placeholder“", () => {
  it("hält {{Empfänger}} (Umlaut) nicht für einen Platzhalter und lässt es wie fremde Syntax stehen", async () => {
    const url = "https://example.org/{{Empfänger}}";
    expect(await service.createWebhook({ name: "W", url })).toMatchObject({ url });
  });
});

describe("Altziel: ein Eintrag unter anderem Namen ist ein neuer Wert", () => {
  const rejected = { status: 400, messageCode: "webhook_unknown_placeholders" };

  it("weist einen Parameter unter neuem Namen mit dem alten vertippten Wert ab, sonst entstünde ein neuer Parameter ungeprüft", async () => {
    const id = await storedTarget("https://example.org/x", { a: "{{Recipe}}" });
    await expect(service.updateWebhook(id, { params: { b: "{{Recipe}}" } })).rejects.toMatchObject(
      rejected,
    );
    expect(await service.getWebhook(id)).toHaveProperty("params", { a: "{{Recipe}}" });
  });

  it("weist einen Header in anderer Groß-/Kleinschreibung ab, sonst würde er ungeprüft neu gespeichert", async () => {
    const id = await storedTarget("https://example.org/x");
    db.$client.run("UPDATE webhooks SET headers_ciphertext = ? WHERE id = ?", [
      await cipher.encrypt({ "X-A": "{{constructor}}" }),
      id,
    ]);
    await expect(
      service.updateWebhook(id, { headers: { "x-a": "{{constructor}}" } }),
    ).rejects.toMatchObject(rejected);
    expect(await service.getWebhook(id)).toHaveProperty("headerNames", ["X-A"]);
  });

  it("E-Mail-Text mit einzelnem CR bleibt umbenennbar, wie das Textfeld ihn mit LF zurückschickt, sonst hinge das Ziel fest", async () => {
    const hook = await service.createWebhook({
      kind: "email",
      name: "Alt",
      to: "belege@example.org",
      subject: "Rechnung",
    });
    db.$client.run("UPDATE webhooks SET email_text = ? WHERE id = ?", [
      "Hallo\r{{Recipe}}",
      hook.id,
    ]);
    const renamed = await service.updateWebhook(hook.id, {
      name: "Neu",
      text: "Hallo\n{{Recipe}}",
    });
    expect(renamed.name).toBe("Neu");
  });
});

describe("Ein @ hinter dem Host ist keine Zugangsangabe", () => {
  it("speichert Adressen mit @ in Pfad, Query oder Fragment, sonst ließen sich gültige Ziele nicht anlegen", async () => {
    for (const url of [
      "https://example.org/a@b",
      "https://example.org?mail=a@b.de",
      "https://example.org#a@b",
    ]) {
      expect(await service.createWebhook({ name: "W", url }), url).toMatchObject({ url });
    }
  });
});
