/**
 * ZIP als Strom, ohne Kompression (PDF ist schon komprimiert) und ohne ZIP64, nach APPNOTE.TXT von PKWARE
 * (https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT, Abschnitte 4.3.7 lokaler Kopf, 4.3.12
 * Verzeichnis, 4.3.16 Ende, 4.4.6 Datum wie MS-DOS). Im Speicher liegt immer nur eine Datei und das Verzeichnis.
 */
import { crc32 } from "node:zlib";

export type ZipEntry = { name: string; bytes: Uint8Array };

/** Ohne ZIP64 haben Größen und Lagen 32 Bit, die Anzahl 16 Bit */
export const ZIP_MAX_BYTES = 0xffff_ffff;
export const ZIP_MAX_ENTRIES = 0xffff;

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** Version 2.0; Bit 11: Name in UTF-8 */
const VERSION = 20;
const UTF8 = 0x0800;

/** Felder in Little Endian, je [Wert, Länge in Byte] */
function record(fields: [number, 2 | 4][], name: Uint8Array = new Uint8Array()) {
  const size = fields.reduce((sum, [, length]) => sum + length, 0);
  const bytes = new Uint8Array(size + name.byteLength);
  const view = new DataView(bytes.buffer);
  fields.reduce((at, [value, length]) => {
    if (length === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    return at + length;
  }, 0);
  bytes.set(name, size);
  return bytes;
}

function dosTime(at: Date) {
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
    date: ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

async function* zipChunks(entries: AsyncIterable<ZipEntry>, at: Date) {
  const { time, date } = dosTime(at);
  const directory: Uint8Array[] = [];
  /** Lage jedes lokalen Kopfs; die letzte ist die des Verzeichnisses */
  const offsets = [0];
  for await (const entry of entries) {
    const name = new TextEncoder().encode(entry.name);
    const size = entry.bytes.byteLength;
    // Gemeinsam für lokalen Kopf und Verzeichnis: Version, Merkmale, Methode 0, Zeit, Summe, Größen, Namen
    const shared: [number, 2 | 4][] = [
      [VERSION, 2],
      [UTF8, 2],
      [0, 2],
      [time, 2],
      [date, 2],
      [crc32(entry.bytes), 4],
      [size, 4],
      [size, 4],
      [name.byteLength, 2],
      [0, 2],
    ];
    const offset = offsets.at(-1) ?? 0;
    const header = record([[LOCAL, 4], ...shared], name);
    directory.push(
      record(
        [[CENTRAL, 4], [VERSION, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]],
        name,
      ),
    );
    offsets.push(offset + header.byteLength + size);
    yield header;
    yield entry.bytes;
  }
  yield* directory;
  yield record([
    [END, 4],
    [0, 2],
    [0, 2],
    [directory.length, 2],
    [directory.length, 2],
    [directory.reduce((sum, entry) => sum + entry.byteLength, 0), 4],
    [offsets.at(-1) ?? 0, 4],
    [0, 2],
  ]);
}

/** Liest die nächste Datei erst, wenn der Empfänger Platz hat */
export function zipStream(entries: AsyncIterable<ZipEntry>, at = new Date()) {
  const chunks = zipChunks(entries, at);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}
