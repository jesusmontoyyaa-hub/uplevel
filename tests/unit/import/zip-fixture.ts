/**
 * Builds tiny, uncompressed zip archives for tests, with options to make
 * them lie (declared sizes, encryption flag) the way hostile files do.
 */
type Entry = { name: string; data?: Uint8Array | string; declaredSize?: number; flags?: number; method?: number };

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

export function buildZip(entries: Entry[], options: { zip64Marker?: boolean } = {}): Uint8Array {
  const enc = new TextEncoder();
  const locals: number[] = [];
  const central: number[] = [];
  const u16 = (arr: number[], v: number) => arr.push(v & 0xff, (v >>> 8) & 0xff);
  const u32 = (arr: number[], v: number) => arr.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = typeof e.data === "string" ? enc.encode(e.data) : (e.data ?? new Uint8Array());
    const offset = locals.length;
    const crc = crc32(data);
    u32(locals, 0x04034b50); u16(locals, 20); u16(locals, e.flags ?? 0); u16(locals, e.method ?? 0);
    u16(locals, 0); u16(locals, 0); u32(locals, crc); u32(locals, data.length); u32(locals, e.declaredSize ?? data.length);
    u16(locals, name.length); u16(locals, 0); locals.push(...name, ...data);

    u32(central, 0x02014b50); u16(central, 20); u16(central, 20); u16(central, e.flags ?? 0); u16(central, e.method ?? 0);
    u16(central, 0); u16(central, 0); u32(central, crc); u32(central, data.length); u32(central, e.declaredSize ?? data.length);
    u16(central, name.length); u16(central, 0); u16(central, 0); u16(central, 0); u16(central, 0); u32(central, 0); u32(central, offset);
    central.push(...name);
  }
  const end: number[] = [];
  u32(end, 0x06054b50); u16(end, 0); u16(end, 0);
  u16(end, options.zip64Marker ? 0xffff : entries.length); u16(end, options.zip64Marker ? 0xffff : entries.length);
  u32(end, central.length); u32(end, locals.length); u16(end, 0);
  return new Uint8Array([...locals, ...central, ...end]);
}

export const WORKBOOK_PARTS = [
  { name: "[Content_Types].xml", data: "<Types/>" },
  { name: "xl/workbook.xml", data: "<workbook/>" },
  { name: "xl/worksheets/sheet1.xml", data: "<worksheet/>" },
];
