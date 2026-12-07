/**
 * Builds tiny, uncompressed zip archives for tests, with options to make
 * them lie (declared sizes, encryption flag) the way hostile files do.
 */
type Entry = {
  name: string;
  data?: Uint8Array | string;
  declaredSize?: number;
  flags?: number;
  method?: number;
  /** Checksum to declare (defaults to the stored bytes' checksum). */
  crc?: number;
  /** A different name in the local header than in the table of contents. */
  localName?: string;
  /** Extra field bytes in the table-of-contents entry. */
  extra?: Uint8Array;
  /** Point the table-of-contents entry at another part's local header. */
  sameOffsetAs?: number;
  /** Write a data descriptor after the data (and set flag 0x8). */
  descriptor?: boolean;
};

type Options = {
  zip64Marker?: boolean;
  /** Bytes added before the archive (offsets are not adjusted). */
  prefix?: Uint8Array;
  /** Bytes between the table of contents and the end record. */
  gap?: Uint8Array;
  /** Bytes after the end record (not declared as a comment). */
  trailing?: Uint8Array;
  /** Declared end-record comment. */
  comment?: Uint8Array;
  /** Entry count to declare instead of the real one. */
  declaredCount?: number;
  /** Disk number to declare in the end record. */
  disk?: number;
};

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function crc32Of(data: Uint8Array | string): number {
  return crc32(typeof data === "string" ? new TextEncoder().encode(data) : data);
}

export function buildZip(entries: Entry[], options: Options = {}): Uint8Array {
  const enc = new TextEncoder();
  const locals: number[] = [];
  const central: number[] = [];
  const u16 = (arr: number[], v: number) => arr.push(v & 0xff, (v >>> 8) & 0xff);
  const u32 = (arr: number[], v: number) => arr.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  const offsets: number[] = [];
  for (const e of entries) {
    const name = enc.encode(e.name);
    const localName = enc.encode(e.localName ?? e.name);
    const extra = e.extra ?? new Uint8Array();
    const data = typeof e.data === "string" ? enc.encode(e.data) : (e.data ?? new Uint8Array());
    offsets.push(locals.length);
    const offset = e.sameOffsetAs === undefined ? locals.length : offsets[e.sameOffsetAs];
    const crc = e.crc ?? crc32(data);
    const flags = (e.flags ?? 0) | (e.descriptor ? 0x8 : 0);
    u32(locals, 0x04034b50); u16(locals, 20); u16(locals, flags); u16(locals, e.method ?? 0);
    u16(locals, 0); u16(locals, 0); u32(locals, crc); u32(locals, data.length); u32(locals, e.declaredSize ?? data.length);
    u16(locals, localName.length); u16(locals, 0); locals.push(...localName, ...data);
    if (e.descriptor) { u32(locals, 0x08074b50); u32(locals, crc); u32(locals, data.length); u32(locals, e.declaredSize ?? data.length); }

    u32(central, 0x02014b50); u16(central, 20); u16(central, 20); u16(central, flags); u16(central, e.method ?? 0);
    u16(central, 0); u16(central, 0); u32(central, crc); u32(central, data.length); u32(central, e.declaredSize ?? data.length);
    u16(central, name.length); u16(central, extra.length); u16(central, 0); u16(central, 0); u16(central, 0); u32(central, 0); u32(central, offset);
    central.push(...name, ...extra);
  }
  const end: number[] = [];
  const count = options.zip64Marker ? 0xffff : (options.declaredCount ?? entries.length);
  const comment = options.comment ?? new Uint8Array();
  u32(end, 0x06054b50); u16(end, options.disk ?? 0); u16(end, 0);
  u16(end, count); u16(end, count);
  u32(end, central.length); u32(end, locals.length); u16(end, comment.length);
  return new Uint8Array([...(options.prefix ?? []), ...locals, ...central, ...(options.gap ?? []), ...end, ...comment, ...(options.trailing ?? [])]);
}

export const WORKBOOK_PARTS = [
  { name: "[Content_Types].xml", data: "<Types/>" },
  { name: "xl/workbook.xml", data: "<workbook/>" },
  { name: "xl/worksheets/sheet1.xml", data: "<worksheet/>" },
];
