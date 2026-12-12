/**
 * Werte der Rechnung in Headern eines Webhook-Ziels (#120), gegen einen echten lokalen HTTP-Server: Was ein Header
 * nicht tragen kann (Zeilenumbruch, andere Steuerzeichen), wird zum Leerzeichen; Zeichen außerhalb von Latin-1 gehen
 * als UTF-8 mit. Ein Wert aus dem Portal erzeugt keinen weiteren Header und keinen weiteren Teil der Anfrage.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { defineApiRecipe } from "../src/recipe/contract.ts";
import { type Db, openDb } from "../src/server/db/index.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { createService, type Service } from "../src/server/service.ts";
import { attemptDelivery } from "../src/server/webhook/deliver.ts";
import { releasedAccount, testDir } from "./helpers.ts";

interface Received {
  headers: Record<string, string>;
  /** Die Bytes jedes Header-Werts, wie sie ankamen (Bun liest Header als Latin-1, ein Zeichen je Byte) */
  bytes: Record<string, number[]>;
  fields: Record<string, string>;
  files: { field: string; name: string; type: string; text: string }[];
}

let received: Received[] = [];
let server: ReturnType<typeof Bun.serve>;
/** Der rohe Anfang jeder Anfrage bis zur Leerzeile, über TCP mitgeschnitten */
let rawHeads: string[] = [];
let rawServer: Bun.TCPSocketListener;

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const headers: Record<string, string> = {};
      const bytes: Record<string, number[]> = {};
      for (const [name, value] of req.headers) {
        headers[name] = value;
        bytes[name] = [...value].map((ch) => ch.charCodeAt(0));
      }
      const fields: Record<string, string> = {};
      const files: Received["files"] = [];
      for (const [field, value] of await req.formData()) {
        if (typeof value === "string") fields[field] = value;
        else files.push({ field, name: value.name, type: value.type, text: await value.text() });
      }
      received.push({ headers, bytes, fields, files });
      return new Response("{}", { status: 201 });
    },
  });
  let buffer = "";
  rawServer = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(socket, data) {
        buffer += Buffer.from(data).toString("latin1");
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0 || !buffer.endsWith("--\r\n")) return;
        rawHeads.push(buffer.slice(0, end));
        buffer = "";
        socket.write("HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        socket.end();
      },
    },
  });
});

afterAll(() => {
  server.stop(true);
  rawServer.stop(true);
});

beforeEach(() => {
  received = [];
  rawHeads = [];
});

const file = {
  bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF\n"),
  kind: "pdf" as const,
  filename: "rechnung.pdf",
};
const values = (title: string, extra: Partial<Record<string, string>> = {}) => ({
  recipe: "beispiel",
  recipe_name: "Beispiel",
  account: "A",
  invoice_id: "R-1",
  date: "2026-11-02",
  title,
  filename: "rechnung.pdf",
  ...extra,
});
const target = (url: string) => ({
  url: `${url}/upload?ref={{invoice_id}}`,
  headers: { Authorization: "Bearer abc", "X-Title": "{{title}}" },
  fileField: "datei",
  params: { titel: "{{title}}" },
});

/** UTF-8-Bytes eines Texts */
const utf8 = (text: string) => [...new TextEncoder().encode(text)];

describe("Header-Werte gegen einen echten HTTP-Server", () => {
  it("ersetzt einen Zeilenumbruch im Titel durch ein Leerzeichen, damit die Rechnung trotzdem rausgeht statt Headers.set werfen zu lassen", async () => {
    const result = await attemptDelivery(
      target(server.url.origin),
      file,
      values("Rechnung\nNovember"),
    );
    expect(result).toEqual({ outcome: "sent", status: 201 });
    expect(received[0]?.headers["x-title"]).toBe("Rechnung November");
  });

  it("schickt „€“ und Emojis als UTF-8, damit ein Empfänger, der UTF-8 liest, den Titel unverändert sieht", async () => {
    const title = "Rechnung 10 € 😀";
    const result = await attemptDelivery(target(server.url.origin), file, values(title));
    expect(result).toEqual({ outcome: "sent", status: 201 });
    expect(received[0]?.bytes["x-title"]).toEqual(utf8(title));
    // So liest ihn ein Empfänger, der UTF-8 erwartet
    expect(Buffer.from(received[0]!.bytes["x-title"]!).toString("utf8")).toBe(title);
  });

  it("schickt einen Wert mit „€“ ganz als UTF-8, damit auch Umlaute daneben beim Empfänger richtig ankommen", async () => {
    const title = "März 10 €";
    await attemptDelivery(target(server.url.origin), file, values(title));
    expect(Buffer.from(received[0]!.bytes["x-title"]!).toString("utf8")).toBe(title);
  });

  it("lässt einen Wert ohne Zeichen außerhalb von Latin-1 Byte für Byte wie bisher, damit bestehende Ziele unverändert beliefert werden", async () => {
    await attemptDelivery(target(server.url.origin), file, values("März"));
    expect(received[0]?.bytes["x-title"]).toEqual([0x4d, 0xe4, 0x72, 0x7a]);
    expect(received[0]?.headers.authorization).toBe("Bearer abc");
  });

  it("ersetzt \\0, \\r, andere Steuerzeichen und DEL, behält Tabs im Wert und lässt Leerraum am Rand fallen, damit kein Steuerzeichen den Empfänger erreicht", async () => {
    const title = "  A\0B\rC\u0001D\u001fE\u007fF\tG  ";
    const result = await attemptDelivery(target(server.url.origin), file, values(title));
    expect(result.outcome).toBe("sent");
    expect(received[0]?.headers["x-title"]).toBe("A B C D E F\tG");
  });

  it("lässt auch Tabs am Rand fallen, damit der Wert beim Empfänger nicht mit Leerraum beginnt oder endet", async () => {
    await attemptDelivery(target(server.url.origin), file, values("\tA\tB\t "));
    expect(received[0]?.headers["x-title"]).toBe("A\tB");
  });

  it("schickt ein einzelnes Surrogat als Ersatzzeichen U+FFFD in UTF-8, damit auch so ein Titel die Zustellung nicht anhält", async () => {
    const result = await attemptDelivery(target(server.url.origin), file, values("A\ud800B"), {});
    expect(result.outcome).toBe("sent");
    expect(Buffer.from(received[0]!.bytes["x-title"]!).toString("utf8")).toBe("A�B");
  });
});

describe("Kein Wert aus dem Portal ändert den Aufbau der Anfrage", () => {
  const sneaky = "x\r\nX-Injected: 1\r\n\r\nGET /andere HTTP/1.1\r\nHost: evil.example\r\n\r\n";

  it("ein Titel mit Zeilenumbrüchen und Header-Zeilen erzeugt keinen weiteren Header und keine weitere Anfrage", async () => {
    const result = await attemptDelivery(
      target(`http://127.0.0.1:${rawServer.port}`),
      file,
      values(sneaky),
    );
    expect(result.outcome).toBe("sent");
    expect(rawHeads).toHaveLength(1);
    const lines = rawHeads[0]!.split("\r\n");
    expect(lines[0]).toBe("POST /upload?ref=R-1 HTTP/1.1");
    expect(lines.filter((l) => /^x-injected:/i.test(l))).toEqual([]);
    expect(lines.filter((l) => /^host:/i.test(l))).toEqual([`Host: 127.0.0.1:${rawServer.port}`]);
    expect(lines.filter((l) => /^x-title:/i.test(l))).toHaveLength(1);
  });

  it("Werte in Parametern, Dateiname und Adresse bleiben in ihrem Feld, damit kein weiterer Teil oder Header entsteht", async () => {
    const part = '\r\nContent-Disposition: form-data; name="evil"\r\n\r\nboom';
    const result = await attemptDelivery(
      target(server.url.origin),
      { ...file, filename: `a"b\r\nContent-Type: text/html\r\n\r\nc.pdf` },
      values(`T${part}`, { invoice_id: "R-1&evil=1#x" }),
    );
    expect(result.outcome).toBe("sent");
    const got = received[0]!;
    expect(Object.keys(got.fields)).toEqual(["titel"]);
    expect(got.fields.titel).toBe(`T${part}`);
    expect(got.files).toHaveLength(1);
    expect(got.files[0]).toMatchObject({ field: "datei", type: "application/pdf" });
    expect(got.files[0]?.text).toBe("%PDF-1.4\n%%EOF\n");
    expect(Object.keys(got.headers).filter((h) => h === "evil" || h === "x-injected")).toEqual([]);
  });
});

describe("Zustellung im Durchlauf mit Werten aus dem Portal", () => {
  const titles = ["Rechnung\nNovember", "Dezember", "Rechnung 10 €"];
  const recipe = defineApiRecipe({
    id: "beispiel",
    name: "Beispiel",
    version: "1.0.0",
    secrets: [{ name: "token", label: "API-Token" }],
    async listInvoices() {
      return titles.map((title, i) => ({ id: `r-${i}`, date: "2026-11-02", total: 100, title }));
    },
    async download(_ctx, invoice) {
      return {
        bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF\n"),
        filename: `${invoice.id}.pdf`,
      };
    },
  });
  let db: Db;
  let service: Service;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const t = await testDir("delivery-header-values");
    cleanup = t.cleanup;
    db = openDb(`${t.dir}/abgeholt.db`);
    service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map([["beispiel", { recipe, readme: null }]]),
      cipher: await loadCipher(t.dir),
      now: () => new Date("2026-12-01T10:00:00Z"),
    });
  });

  afterEach(async () => {
    await service.idle();
    db.$client.close();
    await cleanup();
  });

  it("stellt alle Rechnungen zu, auch die mit Zeilenumbruch und „€“ im Titel, damit ein Titel nicht alle Zustellungen aufhält", async () => {
    const hook = await service.createWebhook({
      name: "Lokal",
      url: `${server.url.origin}/upload`,
      headers: { "X-Title": "{{title}}" },
    });
    const account = await releasedAccount(service, {
      recipeId: "beispiel",
      name: "A",
      secrets: { token: "t" },
    });
    await service.startRun(account.id, { since: "2026-01-01" });
    await service.idle();
    const list = service.listDeliveries({ webhookId: hook.id });
    expect(list.map((d) => [d.status, d.attempts])).toEqual([
      ["sent", 1],
      ["sent", 1],
      ["sent", 1],
    ]);
    const seen = received.map((r) => Buffer.from(r.bytes["x-title"]!).toString("utf8")).sort();
    expect(seen).toEqual(["Dezember", "Rechnung 10 €", "Rechnung November"]);
  });
});
