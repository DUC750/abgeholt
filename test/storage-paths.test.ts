/** Pfade der Rechnungsdateien gelten auf jedem System, auch nach einem Umzug von Windows. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, win32 } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { resolveInDataDir, storeInvoiceFile } from "../src/server/storage.ts";
import { testDir } from "./helpers.ts";

// join wie unter Windows: Was gespeichert wird, darf davon nicht abhängen
vi.mock("node:path", async (original) => {
  const path = await original<typeof import("node:path")>();
  return { ...path, join: vi.fn(path.join) };
});

describe("Pfade der Rechnungsdateien", () => {
  it("speichert mit /, auch unter Windows", async () => {
    const t = await testDir("storage-paths-save");
    vi.mocked(join).mockImplementationOnce(win32.join);
    const stored = await storeInvoiceFile(t.dir, "demo", "R1", "pdf", new Uint8Array([1]));
    expect(stored.path).toMatch(/^invoices\/demo\/R1-[0-9a-f]{8}\.pdf$/);
    await t.cleanup();
  });

  it("findet Zeilen mit Backslash, die unter Windows entstanden sind", async () => {
    const t = await testDir("storage-paths-read");
    await mkdir(`${t.dir}/invoices/demo`, { recursive: true });
    await writeFile(`${t.dir}/invoices/demo/R1.pdf`, "x");
    const absolute = resolveInDataDir(t.dir, "invoices\\demo\\R1.pdf");
    expect(await readFile(absolute, "utf8")).toBe("x");
    await t.cleanup();
  });

  it("lässt weiterhin keinen Ausbruch aus dem Datenordner zu", () => {
    for (const path of ["..\\fremd", "invoices\\..\\..\\fremd", "../fremd", "/etc/passwd", "\\etc"])
      expect(() => resolveInDataDir("/tmp/daten", path)).toThrow("außerhalb");
  });
});
