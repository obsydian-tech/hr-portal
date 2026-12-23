/**
 * NH-442: test files made byte by byte (nothing is read from disk; all content is invented). `word` writes a .docx whose directory can lie
 * in one named way; everything a case does not name is as an ordinary Word file has it. Unlike NH-321's `zip`, an entry can carry a
 * compression method and a declared uncompressed size of its own.
 */
import { deflateRawSync } from 'node:zlib';

export type Part = { name: string; data?: Buffer; method?: number; declared?: number };
export type End = { comment?: Buffer; commentLength?: number; disk?: number; startDisk?: number; onThisDisk?: number };

const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
export const MB = 1024 * 1024;
export const KB = 1024;

/** The parts every ordinary Word file has (six). */
const PARTS = ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels', 'word/styles.xml', 'docProps/core.xml'];
const endRecord = (disk: number, startDisk: number, here: number, total: number, cdSize: number, cdAt: number, commentLength: number) =>
  Buffer.concat([u32(0x06054b50), u16(disk), u16(startDisk), u16(here), u16(total), u32(cdSize), u32(cdAt), u16(commentLength)]);

/** An ordinary .docx (six parts and a 100 KB picture, so it is bigger than the two ranges together) plus `extra`, with the end record as asked. */
export function word(extra: Part[] = [], end: End | ((cdSize: number, cdAt: number, total: number) => End) = {}): Buffer {
  const parts: Part[] = [{ name: PARTS[0]! }, { name: 'word/media/image1.png', data: Buffer.alloc(100 * KB, 7) }, ...PARTS.slice(1).map((name) => ({ name })), ...extra];
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const p of parts) {
    const name = Buffer.from(p.name, 'utf8');
    const data = p.data ?? Buffer.from(`<x>${p.name.slice(0, 20)}</x>`);
    const full = p.declared ?? data.length;
    const same = [u16(20), u16(0), u16(p.method ?? 0), u16(0), u16(0x21), u32(0), u32(data.length), u32(full), u16(name.length), u16(0)];
    const local = Buffer.concat([u32(0x04034b50), ...same, name, data]);
    directory.push(Buffer.concat([u32(0x02014b50), u16(20), ...same, u16(0), u16(0), u16(0), u32(0), u32(at), name]));
    locals.push(local);
    at += local.length;
  }
  const cd = Buffer.concat(directory);
  const e = typeof end === 'function' ? end(cd.length, at, parts.length) : end;
  const comment = e.comment ?? Buffer.alloc(0);
  return Buffer.concat([...locals, cd, endRecord(e.disk ?? 0, e.startDisk ?? 0, e.onThisDisk ?? parts.length, parts.length, cd.length, at, e.commentLength ?? comment.length), comment]);
}
/** How many parts `word()` has with nothing added. */
export const ORDINARY = PARTS.length + 1;
/** `n` small parts with short names, so 501 entries still fit the 64 KB window at the end of the file. */
export const small = (n: number): Part[] => Array.from({ length: n }, (_x, i) => ({ name: `word/p${i}.xml`, data: Buffer.from('<p/>') }));
/** One deflate part that declares `declared` bytes unpacked and really holds `packed` bytes. */
export const packed = (name: string, declared: number, size: number): Part => ({ name, method: 8, declared, data: Buffer.alloc(Math.round(size), 9) });
/**
 * NH-446 (child lock nh-442.1): one real deflate XML part of exactly `declared` bytes that packs to about `declared / times` bytes (within
 * 2%). From NH-446 every .xml part is unpacked, so a part named .xml must hold real deflate data; the ratio the old test meant is kept.
 */
export function deflated(name: string, declared: number, times: number): Part {
  const target = declared / times;
  const open = '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>'; const close = '</w:t></w:r></w:p></w:ftr>';
  let x = 2463534242;
  const mixed = Array.from({ length: declared }, () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]; }).join('');
  const make = (r: number) => Buffer.from(open + mixed.slice(0, r) + 'a'.repeat(declared - open.length - close.length - r) + close, 'utf8');
  let lo = 0; let hi = declared - open.length - close.length;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (deflateRawSync(make(mid)).length < target) lo = mid; else hi = mid; }
  const plain = make(lo);
  return { name, method: 8, declared, data: deflateRawSync(plain) };
}

const comments = (what: string) => Buffer.from(what, 'latin1');
/** AC-4: every .docx that must be refused. */
export const BAD_WORD: [string, () => Buffer][] = [
  ['a comment length that stops short of the end of the file', () => word([], { comment: comments('ten bytes!'), commentLength: 5 })],
  ['bytes after the end record, comment length 0', () => word([], { comment: comments('ten bytes!'), commentLength: 0 })],
  ['a comment length that runs past the end of the file', () => word([], { comment: comments('ten bytes!'), commentLength: 20 })],
  ['a second, fake end record inside the comment that does not end at the end of the file', () => word([], (size, at, n) => ({ comment: Buffer.concat([endRecord(0, 0, n, n, size, at, 0), comments('tail')]) }))],
  ['disk number 1', () => word([], { disk: 1 })],
  ['a directory that starts on disk 1', () => word([], { startDisk: 1 })],
  ['fewer entries on this disk than in total', () => word([], { onThisDisk: ORDINARY - 1 })],
  ['501 entries', () => word(small(501 - ORDINARY))],
  ['a 256-byte part name', () => word([{ name: `word/${'n'.repeat(247)}.xml` }])],
  ['a part name with a .. segment', () => word([{ name: 'word/../../evil.xml' }])],
  ['a part name with a leading /', () => word([{ name: '/word/evil.xml' }])],
  ['a part name with a \\', () => word([{ name: 'word\\evil.xml' }])],
  ['a part packed with method 9', () => word([{ name: 'word/media/image2.png', method: 9 }])],
  ['parts that unpack to 102 MB together (none over 50 MB, none over 100 times)', () => word([1, 2, 3].map((i) => packed(`word/media/big${i}.bmp`, 34 * MB, 400 * KB)))],
  ['one part that unpacks to 51 MB (under 100 times)', () => word([packed('word/media/big.bmp', 51 * MB, 600 * KB)])],
  ['a 2 MB part declared 300 times its packed size', () => word([packed('word/media/bomb.bmp', 2 * MB, (2 * MB) / 300)])],
];
/** AC-4: every .docx that must save. */
export const GOOD_WORD: [string, () => Buffer][] = [
  ['an ordinary .docx with word/printerSettings/printerSettings1.bin', () => word([{ name: 'word/printerSettings/printerSettings1.bin', data: Buffer.alloc(500, 5) }])],
  ['a 2-byte comment with the right length', () => word([], { comment: comments('ok') })],
  ['499 entries', () => word(small(499 - ORDINARY))],
  ['exactly 500 entries', () => word(small(500 - ORDINARY))],
  ['a 255-byte part name', () => word([{ name: `word/${'n'.repeat(246)}.xml` }])],
  ['a part name with two dots that are not a segment', () => word([{ name: 'word/media/image..2.png' }])],
  ['a 1.5 MB part at 50 times', () => word([packed('word/media/chart.bmp', 1.5 * MB, (1.5 * MB) / 50)])],
  ['a 20 KB text part at 150 times (under the 1 MB gate)', () => word([deflated('word/footnotes.xml', 20 * KB, 150)])],
  ['a 900 KB part at 200 times (under the 1 MB gate)', () => word([deflated('word/numbering.xml', 900 * KB, 200)])],
  ['two 47 MB parts at 80 times (94 MB together)', () => word([1, 2].map((i) => packed(`word/media/scan${i}.bmp`, 47 * MB, (47 * MB) / 80)))],
];

const body = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
/** A PDF: `head`, a catalog, `early` (in the first 8 KB), padding to `size`, `late` (in the last 64 KB), `end`. */
export function cvPdf(o: { head?: string; early?: string; late?: string; end?: string; size?: number } = {}): Buffer {
  const { head = '%PDF-1.7\n', early = '', late = '', end = 'trailer\n<< /Root 1 0 R >>\nstartxref\n9\n%%EOF\n', size = 1500 } = o;
  const start = `${head}${body}${early}\n`;
  const stop = `\n${late}\n${end}`;
  return Buffer.from(`${start}%${'c'.repeat(Math.max(1, size - start.length - stop.length - 1))}${stop}`, 'latin1');
}
/** Bigger than the first 8 KB and the last 64 KB together. */
export const LONG = 100 * KB;
/** The seven names, each written once, with a different character after each. */
export const NAMES_REFUSED: [string, string][] = [
  ['/JavaScript', '2 0 obj\n<< /S /JavaScript >>\nendobj'],
  ['/JS', '2 0 obj\n<< /JS(app.alert) >>\nendobj'],
  ['/Launch', '2 0 obj\n<< /S/Launch/F 3 0 R >>\nendobj'],
  ['/EmbeddedFile', '2 0 obj\n<< /Type /EmbeddedFile>>\nendobj'],
  ['/EmbeddedFiles', '2 0 obj\n<< /EmbeddedFiles<< /Names 3 0 R >> >>\nendobj'],
  ['/RichMedia', '2 0 obj\n<< /Subtype /RichMedia\n>>\nendobj'],
  ['/XFA', '2 0 obj\n<< /XFA[3 0 R] >>\nendobj'],
];
/** AC-5: every PDF that must be refused. */
export const BAD_PDF: [string, () => Buffer][] = [
  ['%PDF- with no version', () => cvPdf({ head: '%PDF-\n' })],
  ['%PDF- with letters for a version', () => cvPdf({ head: '%PDF-a.b\n' })],
  ['%PDF-1 with no second digit', () => cvPdf({ head: '%PDF-1\n' })],
  ['no %%EOF at all (a cut-off file)', () => cvPdf({ end: '3 0 obj\n<< /Length 90' })],
  ['no %%EOF at all in a file over 72 KB', () => cvPdf({ end: '3 0 obj\n<< /Length 90', size: LONG })],
  ['%%EOF only 2,000 bytes from the end', () => cvPdf({ end: `%%EOF\n${'x'.repeat(1994)}`, size: 6000 })],
  ['%%EOF only 2,000 bytes from the end of a file over 72 KB', () => cvPdf({ end: `%%EOF\n${'x'.repeat(1994)}`, size: LONG })],
  ...NAMES_REFUSED.map(([n, text]): [string, () => Buffer] => [`${n} in a small file`, () => cvPdf({ early: text })]),
  ...NAMES_REFUSED.map(([n, text]): [string, () => Buffer] => [`${n} near the end of a file over 72 KB`, () => cvPdf({ late: text, size: LONG })]),
  ['/JavaScript near the start of a file over 72 KB', () => cvPdf({ early: NAMES_REFUSED[0]![1], size: LONG })],
  ['/JavaScript about 4 KB into a file over 72 KB (inside the first 8 KB, outside the first 1 KB)', () => cvPdf({ early: `${'x'.repeat(3000)}\n${NAMES_REFUSED[0]![1]}`, size: LONG })],
  ['/JavaScript about 30 KB before the end of a file over 72 KB (inside the last 64 KB, outside the last 1 KB)', () => cvPdf({ late: `${NAMES_REFUSED[0]![1]}\n%${'c'.repeat(30000)}`, size: LONG })],
];
/** AC-5: every PDF that must save. */
export const GOOD_PDF: [string, () => Buffer][] = [
  ['/OpenAction [3 0 R /Fit]', () => cvPdf({ early: '2 0 obj\n<< /Type /Catalog /OpenAction [3 0 R /Fit] >>\nendobj' })],
  ['/AA', () => cvPdf({ early: '2 0 obj\n<< /AA << /O 3 0 R >> >>\nendobj' })],
  ['/JSON and /Javascripty (not the names)', () => cvPdf({ early: '2 0 obj\n<< /JSON 1 /Javascripty 2 /JavaScripts 3 /XFA1 4 >>\nendobj' })],
  ['a newline and a few spaces after %%EOF', () => cvPdf({ end: 'startxref\n9\n%%EOF\r\n   \n' })],
  ['%%EOF 900 bytes from the end', () => cvPdf({ end: `%%EOF\n${' '.repeat(894)}`, size: 6000 })],
  ['an ordinary PDF over 72 KB with /OpenAction near its end', () => cvPdf({ late: '2 0 obj\n<< /OpenAction [3 0 R /Fit] >>\nendobj', size: LONG })],
];
