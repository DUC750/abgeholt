/**
 * Ziel-Vorlagen (targets/<name>/target.json): alle im Repo laden, kaputte werden abgewiesen, Haben und Belegt
 * ergeben dasselbe Ziel wie die früheren festen Dialoge, die REST-API listet sie und bestehende Ziele bleiben.
 */
import { Database } from "bun:sqlite";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db/index.ts";
import {
  loadTargetTemplates,
  parseTargetTemplate,
  type TargetTemplate,
} from "../src/server/targets.ts";
import { invalidFields, targetFromTemplate, templateUrl } from "../src/ui/target-template.ts";
import { testDir } from "./helpers.ts";

const targetsDir = join(import.meta.dirname, "../targets");

/** Eine gültige Vorlage; die Fälle unten ändern je eine Stelle */
const valid = () => ({
  name: "Beispiel",
  kind: "webhook",
  description: { de: "Legt jede Rechnung an.", en: "Files every invoice." },
  fields: [
    { name: "address", type: "url", label: { de: "Adresse", en: "Address" } },
    { name: "token", type: "secret", label: { de: "Token", en: "Token" } },
  ],
  webhook: {
    url: "{{address}}/upload",
    headers: { Authorization: "Bearer {{token}}" },
    fileField: "file",
    params: { ref: "{{recipe}}:{{invoice_id}}" },
  },
});
const parse = (value: unknown) => parseTargetTemplate("beispiel", JSON.stringify(value), null);

describe("Ziel-Vorlagen im Repo", () => {
  let templates: TargetTemplate[];
  beforeAll(async () => {
    const loaded = await loadTargetTemplates(targetsDir);
    expect(loaded.errors).toEqual([]);
    templates = loaded.templates;
  });
  const byId = (id: string) => {
    const t = templates.find((x) => x.id === id);
    if (!t) throw new Error(`Vorlage ${id} fehlt`);
    return t;
  };

  it("laden alle fehlerfrei, je mit README", () => {
    expect(templates.map((t) => t.id).sort()).toEqual(["belegt", "haben", "lexware-office"]);
    for (const t of templates) expect(t.readme).toMatch(/Last checked: \d{4}-\d{2}-\d{2}/);
  });

  // Erwartet ist genau der Körper, den die früheren festen Dialoge an POST /webhooks schickten
  it("Haben ergibt dasselbe Ziel wie der frühere Dialog", () => {
    const values = { address: " https://haben.example.de/ ", token: " hb_token " };
    expect(targetFromTemplate(byId("haben"), values)).toEqual({
      name: "Haben",
      template: "haben",
      url: "https://haben.example.de/api/v1/belege",
      fileField: "datei",
      headers: { Authorization: "Bearer hb_token" },
      params: {
        externalSource: "abgeholt",
        externalId: "{{recipe}}:{{invoice_id}}",
        dateiname: "{{recipe}} {{date}} {{invoice_id}}",
      },
      enabled: true,
    });
  });

  it("Belegt ergibt dasselbe Ziel wie der frühere Dialog", () => {
    const values = { address: "https://belegt.example.de//", token: "bt_token" };
    expect(targetFromTemplate(byId("belegt"), values)).toEqual({
      name: "Belegt",
      template: "belegt",
      url: "https://belegt.example.de/api/dokumente",
      fileField: "datei",
      headers: { Authorization: "Bearer bt_token" },
      params: {},
      enabled: true,
    });
  });

  it("Lexware Office: fester Endpunkt, nur der API-Schlüssel wird abgefragt", () => {
    const lexware = byId("lexware-office");
    expect(lexware.fields.map((f) => [f.name, f.type])).toEqual([["api_key", "secret"]]);
    expect(templateUrl(lexware, {})).toBe("https://api.lexware.io/v1/files");
    expect(targetFromTemplate(lexware, { api_key: "lx_key" })).toMatchObject({
      url: "https://api.lexware.io/v1/files",
      fileField: "file",
      headers: { Authorization: "Bearer lx_key", Accept: "application/json" },
      params: { type: "voucher" },
    });
  });

  it("die Vorschau zeigt die fertige Adresse, ein eingegebener Platzhalter wird nicht ersetzt", () => {
    const haben = byId("haben");
    expect(templateUrl(haben, { address: "https://h.example/" })).toBe(
      "https://h.example/api/v1/belege",
    );
    expect(templateUrl(haben, {})).toBe("{{address}}/api/v1/belege");
    expect(templateUrl(haben, { address: "  " })).toBe("{{address}}/api/v1/belege");
    expect(
      targetFromTemplate(haben, { address: "https://h.example", token: "{{address}}" }).headers,
    ).toEqual({ Authorization: "Bearer {{address}}" });
  });

  it("leere, kopierte (<…>) und falsche Eingaben fallen auf", () => {
    const haben = byId("haben");
    const names = (values: Record<string, string>) =>
      invalidFields(haben, values).map((f) => f.name);
    expect(names({})).toEqual(["address", "token"]);
    expect(names({ address: "https://<haben>", token: "<token>" })).toEqual(["address", "token"]);
    expect(names({ address: "ftp://h.example", token: "t" })).toEqual(["address"]);
    expect(names({ address: "https://h.example", token: "t" })).toEqual([]);
  });
});

describe("Prüfung einer Vorlage", () => {
  it("nimmt eine gültige an", () => {
    expect(parse(valid()).fields).toHaveLength(2);
  });

  it.each([
    [
      "Feld heißt wie ein Platzhalter der Rechnung",
      (t: ReturnType<typeof valid>) => {
        t.fields[1]!.name = "invoice_id";
        t.webhook.headers.Authorization = "Bearer {{invoice_id}}";
      },
      /heißt wie ein Platzhalter/,
    ],
    [
      "unbekannter Platzhalter",
      (t: ReturnType<typeof valid>) => {
        t.webhook.url = "{{address}}/{{tenant}}";
      },
      /Unbekannter Platzhalter \{\{tenant\}\}/,
    ],
    [
      "Feld kommt im Webhook nicht vor",
      (t: ReturnType<typeof valid>) => {
        t.webhook.headers = {} as typeof t.webhook.headers;
      },
      /„token“ kommt im Webhook nicht vor/,
    ],
    [
      "Geheimnis in der Adresse",
      (t: ReturnType<typeof valid>) => {
        t.webhook.url = "{{address}}/upload?key={{token}}";
      },
      /nur in einem Header/,
    ],
    [
      "Geheimnis in den Parametern",
      (t: ReturnType<typeof valid>) => {
        t.webhook.params = { ref: "{{token}}" };
      },
      /nur in einem Header/,
    ],
    [
      "doppelte Feldnamen",
      (t: ReturnType<typeof valid>) => {
        t.fields.push({ name: "token", type: "text", label: { de: "Zweites", en: "Second" } });
      },
      /Feldnamen doppelt/,
    ],
    [
      "Adresse ohne http(s)",
      (t: ReturnType<typeof valid>) => {
        t.webhook.url = "ftp://example.org/{{address}}";
        t.fields[0]!.type = "text";
      },
      /http/,
    ],
    [
      "Art, die es noch nicht gibt",
      (t: ReturnType<typeof valid>) => {
        t.kind = "email";
      },
      /kind/,
    ],
    [
      "unbekannter Schlüssel (etwa ein Skript)",
      (t: ReturnType<typeof valid>) => {
        Object.assign(t.webhook, { script: "fetch()" });
      },
      /webhook/,
    ],
    [
      "Text nur in einer Sprache",
      (t: ReturnType<typeof valid>) => {
        t.description = { de: "Nur Deutsch" } as typeof t.description;
      },
      /description\.en/,
    ],
  ])("weist ab: %s", (_, change, message) => {
    const t = valid();
    change(t);
    expect(() => parse(t)).toThrow(message);
  });

  it("weist kaputtes JSON und einen ungültigen Ordnernamen ab", () => {
    expect(() => parseTargetTemplate("beispiel", "{ name: ", null)).toThrow(/kein JSON/);
    expect(() => parseTargetTemplate("Mit Leerzeichen", JSON.stringify(valid()), null)).toThrow(
      /Ordnername/,
    );
  });

  it("übergeht beim Laden eine kaputte Vorlage mit Meldung und lädt die anderen", async () => {
    const { dir, cleanup } = await testDir("targets");
    try {
      for (const [id, content] of [
        ["gut", JSON.stringify(valid())],
        ["kaputt", "{"],
      ] as const) {
        await mkdir(join(dir, id));
        await writeFile(join(dir, id, "target.json"), content);
      }
      await mkdir(join(dir, "leer"));
      const loaded = await loadTargetTemplates(dir);
      expect(loaded.templates.map((t) => t.id)).toEqual(["gut"]);
      expect(loaded.errors.map((e) => e.id).sort()).toEqual(["kaputt", "leer"]);
    } finally {
      await cleanup();
    }
  });
});

describe("REST: Vorlagen und Ziele daraus", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let cleanup: () => Promise<void>;
  beforeAll(async () => {
    const t = await testDir("target-templates-api");
    cleanup = t.cleanup;
    app = await createApp({
      dataDir: t.dir,
      recipesDir: "",
      recipes: { recipes: new Map(), errors: [] },
      targetsDir,
      deliveryIntervalMs: 0,
    });
  });
  afterAll(async () => {
    await app.close();
    await cleanup();
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.app.request(`http://localhost/api/v1${path}`, {
      method,
      headers: { host: "localhost", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, json: await response.json() };
  };

  it("GET /target-templates listet die Vorlagen, ohne Geheimnisse", async () => {
    const { status, json } = await call("GET", "/target-templates");
    expect(status).toBe(200);
    const list = json.data as TargetTemplate[];
    expect(list.map((t) => t.id).sort()).toEqual(["belegt", "haben", "lexware-office"]);
    // Ein Header enthält nur Felder ({{token}}) und feste Angaben, nie einen Wert für ein Geheimnis
    for (const t of list) {
      for (const f of t.fields.filter((x) => x.type === "secret")) {
        const headers = Object.values(t.webhook.headers ?? {}).join(" ");
        expect(headers).toContain(`{{${f.name}}}`);
        expect(f).not.toHaveProperty("example");
      }
    }
    const spec = await call("GET", "/openapi.json");
    expect(Object.keys(spec.json.paths)).toContain("/target-templates");
  });

  it("ein Ziel aus einer Vorlage merkt sich nur die Kennung und lässt sich frei ändern", async () => {
    const created = await call("POST", "/webhooks", {
      name: "Haben",
      template: "haben",
      url: "https://haben.example.de/api/v1/belege",
      fileField: "datei",
      headers: { Authorization: "Bearer geheim" },
    });
    expect(created.status).toBe(201);
    expect(created.json.template).toBe("haben");
    expect(JSON.stringify(created.json)).not.toContain("geheim");
    const changed = await call("PATCH", `/webhooks/${created.json.id}`, {
      url: "https://anders.example/upload",
    });
    expect(changed.json).toMatchObject({ url: "https://anders.example/upload", template: "haben" });
  });

  it("ohne Vorlage bleibt die Kennung leer; eine unbekannte wird abgewiesen", async () => {
    const plain = await call("POST", "/webhooks", { name: "X", url: "https://x.example" });
    expect(plain.json.template).toBeNull();
    const unknown = await call("POST", "/webhooks", {
      name: "X",
      url: "https://x.example",
      template: "gibt-es-nicht",
    });
    expect(unknown.status).toBe(400);
    expect(unknown.json.error).toMatchObject({
      messageCode: "target_template_unknown",
      params: { id: "gibt-es-nicht" },
    });
    const wrongKind = await call("POST", "/webhooks", {
      kind: "email",
      name: "X",
      to: "a@b.example",
      subject: "s",
      template: "haben",
    });
    expect(wrongKind.status).toBe(400);
  });
});

describe("Migration 0006: Herkunft eines Ziels", () => {
  it("lässt bestehende Ziele unverändert, die Vorlage bleibt leer", async () => {
    const { dir, cleanup } = await testDir("migration-0006");
    try {
      const old = join(dir, "alt");
      await cp(join(import.meta.dirname, "../drizzle"), old, { recursive: true });
      const journalFile = join(old, "meta/_journal.json");
      const journal = JSON.parse(await readFile(journalFile, "utf8")) as {
        entries: { idx: number }[];
      };
      journal.entries = journal.entries.filter((e) => e.idx <= 5);
      await writeFile(journalFile, JSON.stringify(journal));
      const file = join(dir, "abgeholt.db");
      openDb(file, old).$client.close();
      const raw = new Database(file, { strict: true });
      raw.run(
        "INSERT INTO webhooks (id, name, url, file_field, params) VALUES ('w1', 'Haben', 'https://h.example/api/v1/belege', 'datei', '{\"externalSource\":\"abgeholt\"}')",
      );
      const before = raw.query("SELECT * FROM webhooks").get() as Record<string, unknown>;
      raw.close();
      openDb(file).$client.close();
      const after = new Database(file, { strict: true });
      const row = after.query("SELECT * FROM webhooks").get() as Record<string, unknown>;
      after.close();
      // Nur was 0006 betrifft: die alten Spalten bleiben, `template` kommt leer dazu. Spalten späterer Migrationen
      // (etwa all_accounts, #64) gehören in deren Tests; toMatchObject lässt sie zu (#132).
      expect(row).toMatchObject({ ...before, template: null });
    } finally {
      await cleanup();
    }
  });
});
