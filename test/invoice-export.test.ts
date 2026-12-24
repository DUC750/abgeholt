/** GET /invoices/export: die gefilterten Rechnungen als ZIP mit CSV für die Steuerberatung (#204) */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";
import { insertInvoices } from "./invoice-rows.ts";
import { readZip } from "./zip-reader.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;
let dataDir: string;

const file = (name: string) => `invoices/cloudflare/${name}.pdf`;
const put = (name: string) => Bun.write(join(dataDir, file(name)), `%PDF ${name}`);

beforeAll(async () => {
  const t = await testDir("invoice-export");
  cleanup = t.cleanup;
  dataDir = t.dir;
  app = await createApp({ dataDir, recipesDir: "recipes", deliveryIntervalMs: 0 });
  const accountId = (
    await app.service.createAccount({ recipeId: "cloudflare", name: '=Büro; "Nord"' })
  ).id;
  await mkdir(join(dataDir, "invoices/cloudflare"), { recursive: true });
  await Promise.all(["a", "b", "c", "d"].map(put));
  insertInvoices(dataDir, [
    {
      id: "a",
      accountId,
      invoiceId: "../../böse\\name",
      date: "2025-03-05",
      total: 123456,
      title: '=HYPERLINK("http://boese.example")',
      path: file("a"),
    },
    {
      id: "b",
      invoiceId: "+49",
      date: "2025-02-01",
      total: -5,
      title: "@SUM(A1)",
      path: file("b"),
    },
    // Zwei Nummern, die bereinigt gleich heißen, auch ohne Groß und Klein
    { id: "c", invoiceId: "R 1", date: "2025-01-02", total: null, path: file("c") },
    { id: "d", invoiceId: "r/1", date: "2025-01-02", total: 100, currency: "USD", path: file("d") },
    { id: "alt", date: "2024-12-31", path: file("a") },
  ]);
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

const get = (path: string, headers: Record<string, string> = { host: "localhost" }) =>
  app.app.request(`http://localhost/api/v1${path}`, { headers });

async function exported(query: string) {
  const response = await get(`/invoices/export?${query}`);
  expect(response.status).toBe(200);
  const files = readZip(new Uint8Array(await response.arrayBuffer()));
  return { response, files };
}
const text = (bytes: Uint8Array | undefined) =>
  new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

describe("Export als ZIP", () => {
  it("enthält die Dateien des Zeitraums unter sicheren Namen und die CSV", async () => {
    const { response, files } = await exported("from=2025-01-01&to=2025-12-31");
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="abgeholt_2025-01-01_2025-12-31.zip"',
    );
    const names = [...files.keys()];
    expect(names).toEqual([
      "cloudflare_2025-03-05___.._b_se_name.pdf",
      "cloudflare_2025-02-01__49.pdf",
      "cloudflare_2025-01-02_R_1.pdf",
      "cloudflare_2025-01-02_r_1_2.pdf",
      "rechnungen.csv",
    ]);
    // Kein Pfad, also kein Ausbruch aus dem Zielordner beim Entpacken
    for (const name of names) expect(name).not.toMatch(/[/\\]/);
    expect(text(files.get(names[0] ?? ""))).toBe("%PDF a");
  });

  it("CSV für deutsche Tabellenprogramme, ohne ausführbare Formeln", async () => {
    const { files } = await exported("from=2025-01-01");
    const csv = text(files.get("rechnungen.csv"));
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual([
      '"Datum";"Konto";"Portal";"Art";"Nummer";"Titel";"Betrag";"Währung";"Datei"',
      `05.03.2025;"'=Büro; ""Nord""";"Cloudflare";"Rechnung";"../../böse\\name";"'=HYPERLINK(""http://boese.example"")";1234,56;"EUR";"cloudflare_2025-03-05___.._b_se_name.pdf"`,
      `01.02.2025;"";"Cloudflare";"Rechnung";"'+49";"'@SUM(A1)";-0,05;"EUR";"cloudflare_2025-02-01__49.pdf"`,
      '02.01.2025;"";"Cloudflare";"Rechnung";"R 1";"";;"EUR";"cloudflare_2025-01-02_R_1.pdf"',
      '02.01.2025;"";"Cloudflare";"Rechnung";"r/1";"";1,00;"USD";"cloudflare_2025-01-02_r_1_2.pdf"',
      "",
    ]);
  });

  it("auf Englisch mit Komma als Trenner, Punkt als Dezimalzeichen und ISO-Datum", async () => {
    const { files } = await exported("to=2024-12-31&language=en");
    expect(text(files.get("invoices.csv")).slice(1).split("\r\n").slice(0, 2)).toEqual([
      '"Date","Account","Portal","Kind","Number","Title","Amount","Currency","File"',
      '2024-12-31,"","Cloudflare","Invoice","alt","",1.00,"EUR","cloudflare_2024-12-31_alt.pdf"',
    ]);
  });

  it("nennt eine fehlende Datei in der CSV und liest erst, wenn die Datei an der Reihe ist", async () => {
    const response = await get("/invoices/export?from=2025-01-01");
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const chunks = [(await reader.read()).value ?? new Uint8Array()];
    // Nach dem ersten Stück ist die letzte Datei noch nicht gelesen
    await rm(join(dataDir, file("d")));
    for (let r = await reader.read(); !r.done; r = await reader.read()) chunks.push(r.value);
    await put("d");
    const files = readZip(
      new Uint8Array(await new Blob(chunks as Uint8Array<ArrayBuffer>[]).arrayBuffer()),
    );
    expect([...files.keys()]).toHaveLength(4);
    expect(text(files.get("rechnungen.csv"))).toContain('1,00;"USD";"fehlt"');
  });

  it("lehnt ab, was ein ZIP ohne ZIP64 nicht fasst, bevor etwas gesendet wird", async () => {
    insertInvoices(dataDir, [{ id: "riesig", date: "2020-01-01", size: 2 ** 32 }]);
    const response = await get("/invoices/export?to=2020-01-01");
    expect(response.status).toBe(400);
    expect((await response.json()).error.messageCode).toBe("export_too_large");
  });

  it("mit API-Token wie das Lesen der Rechnungen: nur mit dem Recht read", async () => {
    await app.service.setAccessEnabled(true);
    const bearer = async (scope: "read" | "fetch") => ({
      authorization: `Bearer ${(await app.service.createAccessToken({ name: scope, scopes: [scope] })).token}`,
    });
    const status = async (headers: Record<string, string>) =>
      (await get("/invoices/export?from=2025-01-01", headers)).status;
    expect(await status(await bearer("read"))).toBe(200);
    expect(await status(await bearer("fetch"))).toBe(403);
    expect(await status({ host: "fremd.example" })).toBe(403);
  });

  it("lässt sich nicht von fremden Seiten auslösen: Ein Link dorthin schickt keinen Origin", async () => {
    const status = async (site: string) =>
      (await get("/invoices/export?from=2025-01-01", { host: "localhost", "sec-fetch-site": site }))
        .status;
    // Ein anderer lokaler Dienst (anderer Port) gilt dem Browser als „same-site“
    expect(await status("cross-site")).toBe(403);
    expect(await status("same-site")).toBe(403);
    // Die eigene Oberfläche und die von Hand eingegebene Adresse
    expect(await status("same-origin")).toBe(200);
    expect(await status("none")).toBe(200);
  });
});
