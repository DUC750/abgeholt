/** Ablage der Rechnungsdateien unter <Datenordner>/invoices/<Rezept>/. */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, posix, resolve, sep } from "node:path";
import type { FileKind } from "../recipe/file-kind.ts";

export function safeName(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "_");
  return cleaned.slice(0, 120) || "_";
}

export async function storeInvoiceFile(
  dataDir: string,
  recipeId: string,
  invoiceId: string,
  kind: FileKind,
  bytes: Uint8Array,
): Promise<{ path: string; sha256: string; size: number }> {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  // Kurzer Hash im Namen: zwei IDs, die gleich bereinigt werden, überschreiben sich nicht
  const name = `${safeName(invoiceId)}-${sha256.slice(0, 8)}.${kind}`;
  // Gespeichert mit „/“, damit der Datenordner auf ein anderes System umziehen kann
  const path = posix.join("invoices", safeName(recipeId), name);
  const absolute = resolveInDataDir(dataDir, path);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, bytes);
  return { path, sha256, size: bytes.byteLength };
}

export function resolveInDataDir(dataDir: string, path: string): string {
  const root = resolve(dataDir);
  // „\\“ aus Zeilen, die unter Windows gespeichert wurden; safeName lässt es in Namen nie zu
  const absolute = resolve(root, path.replaceAll("\\", "/"));
  if (!absolute.startsWith(root + sep)) throw new Error("Pfad außerhalb des Datenordners");
  return absolute;
}
