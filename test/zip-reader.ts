/**
 * Liest ein ZIP ohne Kompression nach APPNOTE.TXT (PKWARE, Abschnitte 4.3.7, 4.3.12, 4.3.16), unabhängig vom
 * Schreiber in src/server/zip.ts, und prüft dabei Köpfe und Prüfsummen.
 */
export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const check = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`ZIP: ${what}`);
  };
  const end = bytes.byteLength - 22;
  check(u32(end) === 0x06054b50, "Ende des Verzeichnisses");
  const count = u16(end + 10);
  check(u32(end + 12) + u32(end + 16) === end, "Lage des Verzeichnisses");
  const files = new Map<string, Uint8Array>();
  let at = u32(end + 16);
  for (let n = 0; n < count; n++) {
    check(u32(at) === 0x02014b50, "Eintrag im Verzeichnis");
    // Bit 11: Name in UTF-8; Methode 0: unverändert gespeichert
    check((u16(at + 8) & 0x0800) !== 0 && u16(at + 10) === 0, "Merkmale");
    const [crc, size, nameLength, local] = [u32(at + 16), u32(at + 24), u16(at + 28), u32(at + 42)];
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    check(u32(local) === 0x04034b50 && u32(local + 14) === crc && u32(local + 22) === size, name);
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = bytes.subarray(start, start + size);
    check(Bun.hash.crc32(data) === crc, `Prüfsumme ${name}`);
    check(!files.has(name), `doppelt ${name}`);
    files.set(name, data);
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);
  }
  return files;
}
