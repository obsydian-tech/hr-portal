/**
 * NH-442: test files made byte by byte (nothing is read from disk; all content is invented). `word` writes a .docx whose directory can lie
 * in one named way; everything a case does not name is as an ordinary Word file has it. Unlike NH-321's `zip`, an entry can carry a
 * compression method and a declared uncompressed size of its own.
 *
 * NH-446.3 (child lock nh-442.2): only plain, simple files are accepted, so the ordinary .docx now has real content types, links and parts,
 * and `cvPdf` is a real plain PDF (objects, one table with their places, one trailer, one ending). Every file that must be refused breaks
 * only the rule it is for, as far as the rule allows.
 */
import { crc32, deflateRawSync } from 'node:zlib';
import { NS, contentTypes, links, linksTo, mainLinks, partText, sizedPdf, type PObj } from '../nh-446.3/plain';

export type Part = { name: string; data?: Buffer; method?: number; declared?: number; crc?: number };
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
  const names = parts.map((p) => p.name);
  const text = (name: string) => (name === '[Content_Types].xml' ? contentTypes(names) : name === '_rels/.rels' ? mainLinks(names) : name === 'word/_rels/document.xml.rels' ? links(linksTo(names)) : partText(name));
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const p of parts) {
    const name = Buffer.from(p.name, 'utf8');
    const data = p.data ?? Buffer.from(text(p.name), 'utf8');
    const full = p.declared ?? data.length;
    const same = [u16(20), u16(0), u16(p.method ?? 0), u16(0), u16(0x21), u32(p.crc ?? crc32(data)), u32(data.length), u32(full), u16(name.length), u16(0)];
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
/** `n` small pictures with short names, so 501 entries still fit the 64 KB window at the end of the file. */
export const small = (n: number): Part[] => Array.from({ length: n }, (_x, i) => ({ name: `word/media/image${i + 2}.png`, data: Buffer.from('tiny') }));
/** One deflate part that declares `declared` bytes unpacked and really holds `packed` bytes. For a picture: only XML parts are unpacked. */
export const packed = (name: string, declared: number, size: number): Part => ({ name, method: 8, declared, data: Buffer.alloc(Math.round(size), 9) });
/**
 * NH-446 (child lock nh-442.1): one real deflate XML part of exactly `declared` bytes that packs to about `declared / times` bytes (within
 * 2%). From NH-446 every .xml part is unpacked, so a part named .xml must hold real deflate data; the ratio the old test meant is kept.
 */
export function deflated(name: string, declared: number, times: number): Part {
  const target = declared / times;
  const [root, item] = name === 'word/footnotes.xml' ? ['footnotes', 'footnote'] : ['numbering', 'abstractNum'];
  const open = `<w:${root} ${NS}><w:${item}><w:p><w:r><w:t>`; const close = `</w:t></w:r></w:p></w:${item}></w:${root}>`;
  let x = 2463534242;
  const mixed = Array.from({ length: declared }, () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]; }).join('');
  const make = (r: number) => Buffer.from(open + mixed.slice(0, r) + 'a'.repeat(declared - open.length - close.length - r) + close, 'utf8');
  let lo = 0; let hi = declared - open.length - close.length;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (deflateRawSync(make(mid)).length < target) lo = mid; else hi = mid; }
  const plain = make(lo);
  return { name, method: 8, declared, data: deflateRawSync(plain), crc: crc32(plain) };
}

/** An embedded font whose part name is exactly `length` bytes: the only kind of name on the list that can be this long. */
const font = (length: number): Part => ({ name: `word/fonts/${'n'.repeat(length - 17)}.odttf`, data: Buffer.alloc(200, 6) });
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
  ['a 256-byte part name (a font, so the name is otherwise on the list)', () => word([font(256)])],
  ['a part name that is not on the list, 255 bytes long (word/nnn...xml; saved before NH-446.3)', () => word([{ name: `word/${'n'.repeat(246)}.xml` }])],
  ['a picture named image..2.png (not on the list of names; saved before NH-446.3)', () => word([{ name: 'word/media/image..2.png', data: Buffer.from('tiny') }])],
  ['a part name with a .. segment', () => word([{ name: 'word/../../evil.xml' }])],
  ['a part name with a leading /', () => word([{ name: '/word/evil.xml' }])],
  ['a part name with a \\', () => word([{ name: 'word\\evil.xml' }])],
  ['a part packed with method 9', () => word([{ name: 'word/media/image2.png', method: 9 }])],
  ['parts that unpack to 102 MB together (none over 50 MB, none over 100 times)', () => word([1, 2, 3].map((i) => packed(`word/media/image${i + 1}.bmp`, 34 * MB, 400 * KB)))],
  ['one part that unpacks to 51 MB (under 100 times)', () => word([packed('word/media/image2.bmp', 51 * MB, 600 * KB)])],
  ['a 2 MB part declared 300 times its packed size', () => word([packed('word/media/image2.bmp', 2 * MB, (2 * MB) / 300)])],
];
/** AC-4: every .docx that must save. */
export const GOOD_WORD: [string, () => Buffer][] = [
  ['an ordinary .docx with word/printerSettings/printerSettings1.bin', () => word([{ name: 'word/printerSettings/printerSettings1.bin', data: Buffer.alloc(500, 5) }])],
  ['a 2-byte comment with the right length', () => word([], { comment: comments('ok') })],
  ['499 entries', () => word(small(499 - ORDINARY))],
  ['exactly 500 entries', () => word(small(500 - ORDINARY))],
  ['a 255-byte part name (a font)', () => word([font(255)])],
  ['a 1.5 MB part at 50 times', () => word([packed('word/media/image2.bmp', 1.5 * MB, (1.5 * MB) / 50)])],
  ['a 20 KB text part at 150 times (under the 1 MB gate)', () => word([deflated('word/footnotes.xml', 20 * KB, 150)])],
  ['a 900 KB part at 200 times (under the 1 MB gate)', () => word([deflated('word/numbering.xml', 900 * KB, 200)])],
  ['two 47 MB parts at 80 times (94 MB together)', () => word([1, 2].map((i) => packed(`word/media/image${i + 1}.bmp`, 47 * MB, (47 * MB) / 80)))],
];

/**
 * A plain PDF of `size` bytes: a one-page CV (objects 1 to 5), `early` (object 6, in the first 8 KB unless `lead` bytes of stream data come
 * before it), stream padding to `size`, `late` (object 9, in the last 64 KB, with `trail` bytes of stream data after it). `head` replaces
 * the version line and `end` everything after the number that follows startxref.
 */
export function cvPdf(o: { head?: string; early?: string; late?: string; end?: string; size?: number; lead?: number; trail?: number } = {}): Buffer {
  const { head = '%PDF-1.7\n', early, late, end, size = 1500, lead, trail } = o;
  const plain = (n: number, length: number): PObj => ({ n, dict: '<< >>', data: Buffer.alloc(length, 'x') });
  return sizedPdf(size, {
    head: `${head}%\xe2\xe3\xcf\xd3\n`, padAt: 8, end,
    objs: [...(lead ? [plain(7, lead)] : []), ...(early ? [{ n: 6, text: early }] : [])],
    last: [...(late ? [{ n: 9, text: late }] : []), ...(trail ? [plain(10, trail)] : [])],
  });
}
/** Bigger than the first 8 KB and the last 64 KB together. */
export const LONG = 100 * KB;
/** The seven names, each written once in an object, with a different character after each. */
export const NAMES_REFUSED: [string, string][] = [
  ['/JavaScript', '<< /S /JavaScript >>'],
  ['/JS', '<< /JS(app.alert) >>'],
  ['/Launch', '<< /S/Launch/F 3 0 R >>'],
  ['/EmbeddedFile', '<< /Type /EmbeddedFile>>'],
  ['/EmbeddedFiles', '<< /EmbeddedFiles<< /Names 3 0 R >> >>'],
  ['/RichMedia', '<< /Subtype /RichMedia\n>>'],
  ['/XFA', '<< /XFA[3 0 R] >>'],
];
/** AC-5: every PDF that must be refused. */
export const BAD_PDF: [string, () => Buffer][] = [
  ['%PDF- with no version', () => cvPdf({ head: '%PDF-\n' })],
  ['%PDF- with letters for a version', () => cvPdf({ head: '%PDF-a.b\n' })],
  ['%PDF-1 with no second digit', () => cvPdf({ head: '%PDF-1\n' })],
  ['no %%EOF at all (everything else is there)', () => cvPdf({ end: '\n' })],
  ['no %%EOF at all (a file cut off in the middle of an object)', () => cvPdf().subarray(0, 1000)],
  ['no %%EOF at all in a file over 72 KB', () => cvPdf({ end: '\n', size: LONG })],
  ['%%EOF only 2,000 bytes from the end', () => cvPdf({ end: `\n%%EOF\n${'x'.repeat(1994)}`, size: 6000 })],
  ['%%EOF only 2,000 bytes from the end of a file over 72 KB', () => cvPdf({ end: `\n%%EOF\n${'x'.repeat(1994)}`, size: LONG })],
  ...NAMES_REFUSED.map(([n, text]): [string, () => Buffer] => [`${n} in a small file`, () => cvPdf({ early: text })]),
  ...NAMES_REFUSED.map(([n, text]): [string, () => Buffer] => [`${n} near the end of a file over 72 KB`, () => cvPdf({ late: text, size: LONG })]),
  ['/JavaScript near the start of a file over 72 KB', () => cvPdf({ early: NAMES_REFUSED[0]![1], size: LONG })],
  ['/JavaScript about 4 KB into a file over 72 KB (inside the first 8 KB, outside the first 1 KB)', () => cvPdf({ lead: 3000, early: NAMES_REFUSED[0]![1], size: LONG })],
  ['/JavaScript about 30 KB before the end of a file over 72 KB (inside the last 64 KB, outside the last 1 KB)', () => cvPdf({ late: NAMES_REFUSED[0]![1], trail: 30000, size: LONG })],
];
/** AC-5: every PDF that must save. */
export const GOOD_PDF: [string, () => Buffer][] = [
  ['/OpenAction [3 0 R /Fit]', () => cvPdf({ early: '<< /Type /Catalog /OpenAction [3 0 R /Fit] >>' })],
  ['/AA', () => cvPdf({ early: '<< /AA << /O 3 0 R >> >>' })],
  ['/JSON and /Javascripty (not the names)', () => cvPdf({ early: '<< /JSON 1 /Javascripty 2 /JavaScripts 3 /XFA1 4 >>' })],
  ['a newline and a few spaces after %%EOF', () => cvPdf({ end: '\n%%EOF\r\n   \n' })],
  ['%%EOF 900 bytes from the end', () => cvPdf({ end: `\n%%EOF\n${' '.repeat(894)}`, size: 6000 })],
  ['an ordinary PDF over 72 KB with /OpenAction near its end', () => cvPdf({ late: '<< /OpenAction [3 0 R /Fit] >>', size: LONG })],
];
