/**
 * Strenge Prüfung von Webhook-Zielen beim Anlegen und Ändern (#104, #105): nur Platzhalter aus der Liste, kein
 * Platzhalter im Host, keine Zugangsdaten (@) in der Adresse. Schon gespeicherte Ziele bleiben unberührt.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  const t = await testDir("webhook-url");
  cleanup = t.cleanup;
  app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

async function call(method: string, path: string, body?: unknown) {
  const response = await app.app.request(`http://localhost/api/v1${path}`, {
    method,
    headers: { host: "localhost", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
}

const errorCode = async (method: string, path: string, body: unknown) => {
  const result = await call(method, path, body);
  return { status: result.status, code: result.json?.error?.messageCode };
};

describe("Platzhalter aus Object.prototype (#104)", () => {
  it("weist {{constructor}} und {{__proto__}} in jedem Feld eines Webhooks ab, statt sie als bekannt zu speichern", async () => {
    for (const body of [
      { url: "https://example.org/{{constructor}}" },
      { url: "https://example.org/x", headers: { Authorization: "{{constructor}}" } },
      { url: "https://example.org/x", params: { id: "{{__proto__}}" } },
    ]) {
      expect(await errorCode("POST", "/webhooks", { name: "W", ...body })).toEqual({
        status: 400,
        code: "webhook_unknown_placeholders",
      });
    }
    const created = await call("POST", "/webhooks", { name: "W", url: "https://example.org/x" });
    expect(
      await errorCode("PATCH", `/webhooks/${created.json.id}`, {
        headers: { Authorization: "{{constructor}}" },
      }),
    ).toEqual({ status: 400, code: "webhook_unknown_placeholders" });
  });

  it("weist {{constructor}} in Betreff und Text eines E-Mail-Ziels ab", async () => {
    for (const fields of [
      { subject: "Rechnung {{constructor}}" },
      { subject: "Rechnung", text: "{{__proto__}}" },
    ]) {
      expect(
        await errorCode("POST", "/webhooks", {
          kind: "email",
          name: "M",
          to: "belege@example.org",
          ...fields,
        }),
      ).toEqual({ status: 400, code: "webhook_unknown_placeholders" });
    }
  });
});

describe("Webhook-Adresse beim Anlegen und Ändern (#105)", () => {
  const hostPlaceholders = [
    "https://{{recipe}}.example.org/x",
    "https://example.org{{invoice_id}}/x",
    "https://{{ account }}/x",
  ];
  const userinfo = [
    "https://user@example.org/x",
    "https://@example.org/x",
    " https://@example.org/x",
    "\thttps://@example.org/x",
    "ht\ttps://@example.org/x",
    "https:\\\\user@example.org/x",
    "https:\\\\@example.org/x",
    "https://user＠example.org/x",
  ];

  it("weist einen Platzhalter im Host ab, damit kein Portal Token und Rechnung an einen fremden Host umlenkt", async () => {
    for (const url of hostPlaceholders) {
      expect(await errorCode("POST", "/webhooks", { name: "W", url }), url).toEqual({
        status: 400,
        code: "webhook_url_placeholder_host",
      });
    }
  });

  it("weist einen Platzhalter hinter einer offenen Prozent-Kodierung im Host ab, sonst bestimmt der Wert aus dem Portal den Host", async () => {
    // WHATWG URL, host parser: der Host wird prozent-dekodiert und nach UTS #46 abgebildet; %EF%B8%8a und %EF%B8%8b
    // sind U+FE0A und U+FE0B (Variantenselektoren, „ignored“) und fallen weg. Mit dem Titel „a.evil.example“ ginge
    // die Rechnung an example.org.evil.example.
    const url = "https://example.org%EF%B8%8{{title}}/upload";
    expect(new URL(url.replace("{{title}}", "a.evil.example")).host).toBe(
      "example.org.evil.example",
    );
    expect(await errorCode("POST", "/webhooks", { name: "W", url })).toEqual({
      status: 400,
      code: "webhook_url_placeholder_host",
    });
  });

  it("weist Zugangsdaten (@) in der Adresse ab, auch versteckt, damit keine Zieladresse vorgetäuscht wird", async () => {
    for (const url of userinfo) {
      expect(await errorCode("POST", "/webhooks", { name: "W", url }), JSON.stringify(url)).toEqual(
        { status: 400, code: "webhook_url_userinfo" },
      );
    }
  });

  it("erlaubt Platzhalter in Pfad und Query, damit bestehende Ziele wie bisher funktionieren", async () => {
    const url = "https://example.org/{{recipe}}?id={{invoice_id}}";
    const created = await call("POST", "/webhooks", { name: "W", url });
    expect(created).toMatchObject({ status: 201, json: { url } });
    const changed = await call("PATCH", `/webhooks/${created.json.id}`, {
      url: "https://example.org/{{account}}/{{date}}#{{filename}}",
    });
    expect(changed.status).toBe(200);
  });

  it("weist beim Ändern eine schlechte Adresse ab und lässt die alte stehen, damit ein gutes Ziel nicht umgelenkt wird", async () => {
    const created = await call("POST", "/webhooks", { name: "W", url: "https://example.org/x" });
    const id = created.json.id;
    for (const url of [...hostPlaceholders, ...userinfo]) {
      const result = await errorCode("PATCH", `/webhooks/${id}`, { name: "Neu", url });
      expect(result.status, JSON.stringify(url)).toBe(400);
    }
    const stored = (await call("GET", "/webhooks")).json.data.find(
      (w: { id: string }) => w.id === id,
    );
    expect(stored).toMatchObject({ name: "W", url: "https://example.org/x" });
  });
});

describe("Vertippte Platzhalter beim Speichern", () => {
  it("weist {{Recipe}}, {{invoice-id}} und {{foo1}} in jedem Feld ab, damit ein Tippfehler nicht wörtlich beim Ziel landet", async () => {
    const mail = { kind: "email", to: "belege@example.org" };
    for (const body of [
      { url: "https://example.org/{{Recipe}}" },
      { url: "https://example.org/x", headers: { A: "{{invoice-id}}" } },
      { url: "https://example.org/x", params: { id: "{{foo1}}" } },
      { ...mail, subject: "{{Recipe}}" },
      { ...mail, subject: "Rechnung", text: "{{invoice-id}}" },
    ]) {
      expect(
        await errorCode("POST", "/webhooks", { name: "T", ...body }),
        JSON.stringify(body),
      ).toEqual({ status: 400, code: "webhook_unknown_placeholders" });
    }
  });
});
