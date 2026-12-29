import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync, crc32, deflateSync } from 'node:zlib';
import type { Page } from '@playwright/test';

/** NH-468: the test photos. All are drawn by code (make-pictures.py wrote pictures.br, once; the rest is made here). No real person's photo and no real place. */
export const L = (s: string) => Buffer.from(s, 'latin1');
const u16 = (n: number, le = false) => { const b = Buffer.alloc(2); if (le) b.writeUInt16LE(n & 0xffff); else b.writeUInt16BE(n & 0xffff); return b; };
const u32 = (n: number, le = false) => { const b = Buffer.alloc(4); if (le) b.writeUInt32LE(n >>> 0); else b.writeUInt32BE(n >>> 0); return b; };

let store: Map<string, Buffer> | null = null;
/** One saved picture. As NH-463's saved files: the length of a list, the list, then the bytes. */
export function drawn(name: string): Buffer {
  if (!store) {
    const all = brotliDecompressSync(readFileSync(join(__dirname, 'pictures.br')));
    const list = JSON.parse(all.toString('utf8', 4, 4 + all.readUInt32LE(0))) as [string, number][];
    let at = 4 + all.readUInt32LE(0);
    store = new Map(list.map(([n, size]) => { at += size; return [n, all.subarray(at - size, at)]; }));
  }
  return Buffer.from(store.get(name)!);
}

// ================================================================================================ JPG

export type Mark = { code: number; at: number; end: number; data: Buffer };
/** The blocks of a JPG up to its first end mark; a scan's picture data belongs to nothing. `rest` is what lies behind the end mark. */
export function blocks(b: Buffer): { marks: Mark[]; rest: Buffer } {
  const marks: Mark[] = []; let at = 2;
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error('not a JPG');
  for (;;) {
    if (at + 2 > b.length || b[at] !== 0xff) throw new Error(`no mark at ${at}`);
    const code = b[at + 1]!;
    if (code === 0xff) { at += 1; continue; }
    if (code === 0xd9) return { marks, rest: b.subarray(at + 2) };
    const end = at + 2 + b.readUInt16BE(at + 2);
    marks.push({ code, at, end, data: b.subarray(at + 4, end) });
    at = end;
    if (code === 0xda) while (at < b.length && !(b[at] === 0xff && b[at + 1] !== 0 && !(b[at + 1]! >= 0xd0 && b[at + 1]! <= 0xd7))) at += 1;
  }
}
export const block = (code: number, data: Buffer) => Buffer.concat([Buffer.from([0xff, code]), u16(data.length + 2), data]);
/** Blocks put straight after the start of a JPG (after its first block, the plain JFIF one, with `after`). */
export function withBlocks(b: Buffer, list: Buffer[], after = false): Buffer {
  const at = after ? blocks(b).marks[0]!.end : 2;
  return Buffer.concat([b.subarray(0, at), ...list, b.subarray(at)]);
}
/** The same picture in `n` scans: the first one of fine detail is sent again and again, each time with the same content, so nothing about the picture changes. */
export function scans(b: Buffer, n: number): Buffer {
  const { marks } = blocks(b); const all = marks.filter((m) => m.code === 0xda);
  const i = all.findIndex((m) => { const k = 1 + 2 * m.data[0]!; return m.data[k]! > 0 && m.data[k + 2]! >> 4 === 0; });
  const next = marks[marks.indexOf(all[i]!) + 1]!; const one = b.subarray(all[i]!.at, next.at);
  return Buffer.concat([b.subarray(0, next.at), ...Array.from({ length: n - all.length }, () => one), b.subarray(next.at)]);
}
/** The same JPG with another size in its header. */
export function sized(b: Buffer, width: number, height: number): Buffer {
  const out = Buffer.from(b); const m = blocks(b).marks.find((x) => [0xc0, 0xc1, 0xc2].includes(x.code))!;
  out.writeUInt16BE(height, m.at + 5); out.writeUInt16BE(width, m.at + 7);
  return out;
}

type Value = { tag: number; type: 2 | 3 | 4 | 5 | 7; count?: number; value: Buffer | number };
/** The hidden details of a photo, as phones and cameras write them. `le`: which way round its numbers are. */
export function details(o: { le?: boolean; turn?: number | Value; first?: Value[]; gps?: Value[]; thumb?: Buffer; thumbTurn?: number; more?: Value[] } = {}): Buffer {
  const le = o.le ?? false; const base = 8; let out = Buffer.concat([L(le ? 'II' : 'MM'), u16(42, le), u32(base, le)]);
  const turn = (t: number | Value | undefined): Value[] => (t === undefined ? [] : [typeof t === 'number' ? { tag: 0x0112, type: 3, value: t } : t]);
  const write = (list: Value[], next: number): Buffer => {
    const start = out.length; const heap: Buffer[] = []; let at = start + 2 + list.length * 12 + 4;
    const rows = [...list].sort((a, b) => a.tag - b.tag).map((v) => {
      const data = typeof v.value === 'number' ? (v.type === 3 ? Buffer.concat([u16(v.value, le), u16(0)]) : u32(v.value, le)) : v.value;
      const count = v.count ?? (typeof v.value === 'number' ? 1 : v.type === 5 ? data.length / 8 : data.length);
      if (data.length <= 4) return Buffer.concat([u16(v.tag, le), u16(v.type, le), u32(count, le), data, Buffer.alloc(4 - data.length)]);
      heap.push(data); at += data.length;
      return Buffer.concat([u16(v.tag, le), u16(v.type, le), u32(count, le), u32(at - data.length, le)]);
    });
    return Buffer.concat([u16(list.length, le), ...rows, u32(next, le), ...heap]);
  };
  const first = [...turn(o.turn), ...(o.first ?? []), ...(o.more ?? [])];
  if (o.gps) first.push({ tag: 0x8825, type: 4, value: 0 });
  const size = write(first, 0).length;
  if (o.gps) first.at(-1)!.value = base + size;
  const inner = o.gps ? (() => { const keep = out; out = Buffer.concat([out, Buffer.alloc(size)]); const g = write(o.gps, 0); out = keep; return g; })() : Buffer.alloc(0);
  const thumbAt = base + size + inner.length;
  out = Buffer.concat([out, write(first, o.thumb ? thumbAt : 0), inner]);
  if (o.thumb) { const list: Value[] = [...turn(o.thumbTurn), { tag: 0x0201, type: 4, value: 0 }, { tag: 0x0202, type: 4, value: o.thumb.length }]; const n = write(list, 0).length; list.find((v) => v.tag === 0x0201)!.value = thumbAt + n; out = Buffer.concat([out, write(list, 0), o.thumb]); }
  return block(0xe1, Buffer.concat([L('Exif\0\0'), out]));
}
export const text = (tag: number, s: string): Value => ({ tag, type: 2, value: L(`${s}\0`) });
export const place = (d: number, m: number, s: number, le = false) => Buffer.concat([d, 1, m, 1, s, 1000].map((n) => u32(n, le)));

// ================================================================================================ PNG

export const chunk = (type: string, data: Buffer = Buffer.alloc(0)) => { const body = Buffer.concat([L(type), data]); return Buffer.concat([u32(data.length), body, u32(crc32(body))]); };
export const SIGN = Buffer.from('89504e470d0a1a0a', 'hex');
export type Dot = [number, number, number, number]; // 0 to 255
export type Png = {
  w: number; h: number; /** 0 grey, 2 colour, 3 palette, 4 grey with clear, 6 colour with clear. */ colour?: 0 | 2 | 3 | 4 | 6; depth?: 1 | 2 | 4 | 8 | 16; woven?: boolean;
  dot: (x: number, y: number) => Dot; /** Clear parts of a kind without its own: the palette's list, or the one colour that is clear. */ clear?: Buffer;
  /** Pieces between the header and the picture, and after the picture. */ before?: Buffer[]; after?: Buffer[]; tail?: Buffer;
  /** To make a broken one. */ header?: { w: number; h: number }; raw?: (rows: Buffer) => Buffer; palette?: Dot[];
};
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;
const PER = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as const;
export function png(o: Png): Buffer {
  const colour = o.colour ?? 2; const depth = o.depth ?? 8;
  const palette = o.palette ?? []; const most = 2 ** depth - 1;
  const samples = ([r, g, b, a]: Dot): number[] => {
    const up = (v: number) => (depth === 16 ? v * 257 : Math.round((v * most) / 255)); const grey = (r * 299 + g * 587 + b * 114) / 1000;
    return colour === 0 ? [up(grey)] : colour === 2 ? [r, g, b].map(up) : colour === 4 ? [up(grey), up(a)] : colour === 6 ? [r, g, b, a].map(up) : [palette.findIndex((p) => p[0] === r && p[1] === g && p[2] === b && p[3] === a)];
  };
  const rows = (x0: number, y0: number, dx: number, dy: number): Buffer[] => {
    const out: Buffer[] = [];
    if (x0 >= o.w) return out;
    const wide = Math.ceil((o.w - x0) / dx);
    for (let y = y0; y < o.h; y += dy) {
      const row = Buffer.alloc(1 + Math.ceil((wide * depth * PER[colour]) / 8)); let bit = 8;
      for (let x = x0; x < o.w; x += dx) for (const v of samples(o.dot(x, y))) {
        if (depth === 16) row.writeUInt16BE(v, bit / 8); else if (depth === 8) row[bit / 8] = v; else row[bit >> 3]! |= v << (8 - depth - (bit % 8));
        bit += depth;
      }
      out.push(row);
    }
    return out;
  };
  const plain = Buffer.concat(o.woven ? PASSES.flatMap(([x, y, dx, dy]) => rows(x, y, dx, dy)) : rows(0, 0, 1, 1));
  const { w, h } = o.header ?? o;
  const pal = colour === 3 ? [chunk('PLTE', Buffer.from(palette.flatMap((p) => p.slice(0, 3)))), chunk('tRNS', Buffer.from(palette.map((p) => p[3])))] : [];
  return Buffer.concat([
    SIGN, chunk('IHDR', Buffer.concat([u32(w), u32(h), Buffer.from([depth, colour, 0, 0, o.woven ? 1 : 0])])), ...pal, ...(o.clear ? [chunk('tRNS', o.clear)] : []), ...(o.before ?? []),
    chunk('IDAT', deflateSync(o.raw ? o.raw(plain) : plain)), ...(o.after ?? []), chunk('IEND'), o.tail ?? Buffer.alloc(0),
  ]);
}

// ================================================================================================ how a photo looks

/** What a browser shows of each picture, on white: its size and 48 by 48 dots of it. The browser reads the picture itself, so none of our own reading is trusted here. */
export async function looks(page: Page, list: Buffer[]): Promise<{ w: number; h: number; dots: number[] }[]> {
  const out = [];
  for (const b of list) {
    out.push(await page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' });
      const c = new OffscreenCanvas(48, 48); const g = c.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, 48, 48); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, 48, 48);
      return { w: img.width, h: img.height, dots: [...g.getImageData(0, 0, 48, 48).data].filter((_v, i) => i % 4 !== 3) };
    }, b.toString('base64')));
  }
  return out;
}
export type Look = Awaited<ReturnType<typeof looks>>[number];
/** How far two pictures are apart: on average, and at the worst dot (0 to 255). */
export function apart(a: Look, b: Look): { mean: number; worst: number } {
  const d = a.dots.map((v, i) => Math.abs(v - b.dots[i]!));
  return { mean: d.reduce((n, v) => n + v, 0) / d.length, worst: Math.max(...d) };
}
