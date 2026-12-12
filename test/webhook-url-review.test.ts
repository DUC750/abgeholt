/**
 * TDD-Review #104/#105: Belege für die Prüfkriterien über die REST-API (Tab, Backslash, CR/LF in der Adresse, auch
 * vor dem @), Fehlertexte de/en, Ziele aus den mitgelieferten Vorlagen und gespeicherte Altziele, wie die Oberfläche
 * sie beim Speichern schickt.
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { loadTargetTemplates } from "../src/server/targets.ts";
import { storedErrorText } from "../src/ui/errors.ts";
import { exampleValues, targetFromTemplate } from "../src/ui/target-template.ts";
import { testDir } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;
let sqlite: Database;
const targetsDir = join(import.meta.dirname, "../targets");

beforeAll(async () => {
  const t = await testDir("webhook-url-review");
  cleanup = t.cleanup;
  app = await createApp({
    dataDir: t.dir,
    recipesDir: "recipes",
    targetsDir,
    deliveryIntervalMs: 0,
  });
  sqlite = new Database(join(t.dir, "abgeholt.db"));
});

afterAll(async () => {
  sqlite.close();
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

const codeOf = async (method: string, path: string, body: unknown) => {
  const r = await call(method, path, body);
  return { status: r.status, code: r.json?.error?.messageCode };
};

const stored = async (id: string) =>
  (await call("GET", "/webhooks")).json.data.find((w: { id: string }) => w.id === id);

/** Adressen mit @ in der Userinfo, versteckt hinter Tab, Backslash oder CR/LF (Kriterium 7) */
const hiddenUserinfo = [
  "https://user\t@example.org/x",
  "https://\t@example.org/x",
  "https://us\ter@example.org/x",
  "\thttps://user@example.org/x",
  "https:\\\\user@example.org/x",
  "https:/\\user@example.org/x",
  "https:\\\\@example.org/x",
  "https://example.org\r\n@evil.example/x",
  "https://example.org\n@evil.example/x",
];

describe("Kriterium 7: Tab, Backslash und CR/LF in der Adresse über die REST-API", () => {
  it("POST weist jede versteckte Userinfo mit webhook_url_userinfo ab, sonst ginge die Rechnung an einen anderen Host als angezeigt", async () => {
    for (const url of hiddenUserinfo) {
      expect(await codeOf("POST", "/webhooks", { name: "W", url }), JSON.stringify(url)).toEqual({
        status: 400,
        code: "webhook_url_userinfo",
      });
    }
  });

  it("PATCH weist jede versteckte Userinfo mit webhook_url_userinfo ab und lässt die gute Adresse stehen", async () => {
    const created = await call("POST", "/webhooks", { name: "Gut", url: "https://example.org/x" });
    for (const url of hiddenUserinfo) {
      expect(
        await codeOf("PATCH", `/webhooks/${created.json.id}`, { name: "Neu", url }),
        JSON.stringify(url),
      ).toEqual({ status: 400, code: "webhook_url_userinfo" });
    }
    expect(await stored(created.json.id)).toMatchObject({
      name: "Gut",
      url: "https://example.org/x",
    });
  });

  it("weist einen Backslash vor dem @ ab, sonst geht die Rechnung an evil.example, obwohl die Adresse wie example.org aussieht", async () => {
    // Der Parser macht aus \ einen /: Host ist evil.example, „@example.org“ landet im Pfad
    const url = "https://evil.example\\@example.org/x";
    expect(new URL(url).host).toBe("evil.example");
    expect(await codeOf("POST", "/webhooks", { name: "W", url })).toEqual({
      status: 400,
      code: "webhook_url_userinfo",
    });
  });
});

describe("Kriterien 1, 2, 4, 5 und {{Recipe}} über die REST-API mit Fehlercode", () => {
  const criterion1 = "https://{{recipe}}.example.org/x";
  const criterion2 = [
    "https://user@example.org/x",
    "https://@example.org/x",
    " https://@example.org/x",
  ];

  it("PATCH auf eine Adresse aus Kriterium 1 oder 2 nennt den passenden Code und lässt die alte Adresse stehen", async () => {
    const created = await call("POST", "/webhooks", { name: "Gut", url: "https://example.org/x" });
    const id = created.json.id;
    expect(await codeOf("PATCH", `/webhooks/${id}`, { url: criterion1 })).toEqual({
      status: 400,
      code: "webhook_url_placeholder_host",
    });
    for (const url of criterion2) {
      expect(await codeOf("PATCH", `/webhooks/${id}`, { url }), JSON.stringify(url)).toEqual({
        status: 400,
        code: "webhook_url_userinfo",
      });
    }
    expect((await stored(id)).url).toBe("https://example.org/x");
  });

  it("PATCH weist {{Recipe}} und {{constructor}} in Adresse und Header als unbekannte Platzhalter ab", async () => {
    const created = await call("POST", "/webhooks", { name: "Gut", url: "https://example.org/x" });
    for (const change of [
      { url: "https://example.org/{{Recipe}}" },
      { headers: { Authorization: "{{Recipe}}" } },
      { headers: { Authorization: "{{constructor}}" } },
    ]) {
      expect(
        await codeOf("PATCH", `/webhooks/${created.json.id}`, change),
        JSON.stringify(change),
      ).toEqual({ status: 400, code: "webhook_unknown_placeholders" });
    }
  });

  it("die neuen Fehlercodes haben deutsche und englische Texte, sonst sähe der Nutzer nur die interne Meldung", () => {
    for (const code of ["webhook_url_placeholder_host", "webhook_url_userinfo"]) {
      const de = storedErrorText({ message: "intern", messageCode: code }, "de");
      const en = storedErrorText({ message: "intern", messageCode: code }, "en");
      expect(de).not.toBe("intern");
      expect(en).not.toBe("intern");
      expect(de).not.toBe(en);
    }
    expect(
      storedErrorText({ message: "intern", messageCode: "webhook_url_placeholder_host" }, "de"),
    ).toMatch(/Host/);
    expect(
      storedErrorText({ message: "intern", messageCode: "webhook_url_placeholder_host" }, "en"),
    ).toMatch(/host/);
    expect(
      storedErrorText(
        {
          message: "intern",
          messageCode: "webhook_unknown_placeholders",
          params: { placeholders: "{{Recipe}}" },
        },
        "de",
      ),
    ).toBe("Unbekannte Platzhalter: {{Recipe}}");
  });
});

describe("Kriterium 6: Ziele aus den mitgelieferten Vorlagen", () => {
  it("lassen sich mit den Beispielwerten anlegen, sonst sperrte die strenge Prüfung die Vorlagen aus", async () => {
    const { templates, errors } = await loadTargetTemplates(targetsDir);
    expect(errors).toEqual([]);
    expect(templates.length).toBeGreaterThan(0);
    for (const template of templates) {
      const body = targetFromTemplate(template, exampleValues(template));
      const created = await call("POST", "/webhooks", body);
      expect(created.status, `${template.id}: ${JSON.stringify(created.json)}`).toBe(201);
    }
  });
});

describe("Gespeicherte Altziele über die REST-API, so wie das Formular speichert", () => {
  /** Legt ein Ziel an und überschreibt die Werte in SQLite, wie sie vor der strengen Prüfung möglich waren */
  async function legacy(url: string, params: Record<string, string>) {
    const created = await call("POST", "/webhooks", { name: "Alt", url: "https://example.org/x" });
    sqlite.run("UPDATE webhooks SET url = ?, params = ? WHERE id = ?", [
      url,
      JSON.stringify(params),
      created.json.id,
    ]);
    return created.json.id as string;
  }

  it("bleiben umbenenn- und schaltbar mit dem Körper des Formulars, wer die Adresse ändert, bekommt 400", async () => {
    const url = "https://{{recipe}}.example.org/{{constructor}}/{{Recipe}}";
    const params = { id: "{{__proto__}}", b: "{{Recipe}}" };
    const id = await legacy(url, params);
    const form = {
      name: "Neu",
      url,
      fileField: "file",
      headers: {},
      params,
      enabled: false,
    };
    const renamed = await call("PATCH", `/webhooks/${id}`, form);
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
    expect(renamed.json).toMatchObject({ name: "Neu", enabled: false, url, params });
    expect((await call("PATCH", `/webhooks/${id}`, { ...form, enabled: true })).status).toBe(200);
    expect(await codeOf("PATCH", `/webhooks/${id}`, { ...form, url: `${url}/y` })).toEqual({
      status: 400,
      code: "webhook_unknown_placeholders",
    });
    expect(
      await codeOf("PATCH", `/webhooks/${id}`, { url: "https://{{recipe}}.example.org/y" }),
    ).toEqual({ status: 400, code: "webhook_url_placeholder_host" });
    expect((await stored(id)).url).toBe(url);
  });

  it("weisen einen neu hinzugefügten Parameter mit unbekanntem Platzhalter ab, auch wenn die alten unverändert bleiben", async () => {
    const id = await legacy("https://example.org/x", { id: "{{constructor}}" });
    expect(
      await codeOf("PATCH", `/webhooks/${id}`, {
        params: { id: "{{constructor}}", neu: "{{Recipe}}" },
      }),
    ).toEqual({ status: 400, code: "webhook_unknown_placeholders" });
  });

  it("weisen einen umbenannten Parameter mit unbekanntem Platzhalter ab, auch wenn der alte Wert leer war", async () => {
    const id = await legacy("https://example.org/x", { alt: "" });
    expect(await codeOf("PATCH", `/webhooks/${id}`, { params: { neu: "{{Recipe}}" } })).toEqual({
      status: 400,
      code: "webhook_unknown_placeholders",
    });
  });

  it("bleiben umbenennbar, wenn das Formular Leerzeichen am Namen eines Parameters abschneidet", async () => {
    const id = await legacy("https://example.org/x", { " id ": "{{constructor}}" });
    const renamed = await call("PATCH", `/webhooks/${id}`, {
      name: "Neu",
      params: { id: "{{constructor}}" },
    });
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
  });

  it("schmuggeln keinen neuen Parameter durch, wenn zwei gespeicherte Namen nach dem Abschneiden gleich sind", async () => {
    const id = await legacy("https://example.org/x", {
      " id": "{{constructor}}",
      id: "{{constructor}}",
    });
    expect(
      await codeOf("PATCH", `/webhooks/${id}`, {
        params: { id: "{{constructor}}", neu: "{{Recipe}}" },
      }),
    ).toEqual({ status: 400, code: "webhook_unknown_placeholders" });
  });

  it("E-Mail-Ziel mit CRLF mitten im Text bleibt umbenennbar, wie das Textfeld es mit LF zurückschickt", async () => {
    const created = await call("POST", "/webhooks", {
      kind: "email",
      name: "Alt",
      to: "belege@example.org",
      subject: "Rechnung",
    });
    const id = created.json.id;
    sqlite.run("UPDATE webhooks SET email_text = ? WHERE id = ?", ["Hallo\r\n{{Recipe}}", id]);
    const renamed = await call("PATCH", `/webhooks/${id}`, {
      name: "Neu",
      to: "belege@example.org",
      subject: "Rechnung",
      text: "Hallo\n{{Recipe}}",
      from: "",
      enabled: true,
    });
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
  });

  it("E-Mail-Ziel mit CRLF und Zeilenumbruch am Ende im Text bleibt umbenennbar, wie das Textfeld es zurückschickt", async () => {
    const created = await call("POST", "/webhooks", {
      kind: "email",
      name: "Alt",
      to: "belege@example.org",
      subject: "Rechnung",
    });
    const id = created.json.id;
    sqlite.run("UPDATE webhooks SET email_text = ? WHERE id = ?", ["Hallo {{Recipe}}\r\n", id]);
    // Ein Textfeld gibt Zeilenenden als LF zurück, das Formular schneidet den Text nicht ab
    const renamed = await call("PATCH", `/webhooks/${id}`, {
      name: "Neu",
      to: "belege@example.org",
      subject: "Rechnung",
      text: "Hallo {{Recipe}}\n",
      from: "",
      enabled: true,
    });
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
  });
});
