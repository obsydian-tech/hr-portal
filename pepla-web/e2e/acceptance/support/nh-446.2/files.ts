import { deflateSync } from 'node:zlib';
import { cvDoc, packedDoc } from '../nh-446/files';
import { viaTable } from '../nh-446.1/files';

/**
 * NH-446.2 (child lock on nh-446.1): the test files for the NH-446 security recheck and build recheck of PR 894 at 68a2806
 * (onboarding-cards/nh-446/NH-446-security-review.md and NH-446-build-review.md, both "Recheck"). Made byte by byte here from the
 * recheck's recipes, not copied from its proof files. Every name and line of text is invented. support/nh-446/ and support/nh-446.1/ are
 * imported. Data and plumbing only; the rules live in nh-446.2.spec.ts. NH-446.3 moved one file from the good list to the refused one
 * (/Firstname packed in an object stream).
 */
const L = (s: string) => Buffer.from(s, 'latin1');
/** A script action, as a PDF writes one. */
const SCRIPT = '<< /S /JavaScript /JS (app.alert\\(1\\)) >>';
/** The largest CV the function takes (5 MB, as in candidateCv). */
export const MAX_CV = 5 * 1024 * 1024;

/**
 * The hidden-object file with any header: catalog (/OpenAction `num` 0 R), pages and page; plain stream 4, whose data holds `header`, a
 * script action and endobj; a classic table that gives object `num` the offset of `header` inside stream 4's data. A reader that jumps
 * to that offset (pdf.js does) reads the header with its own number rules and runs the script. `num` is the number pdf.js reads from the
 * header (`5-0 0 obj` is read as 50).
 */
export function hiddenAs(header: string, num = 5): Buffer {
  const data = `XXXXXXXXXX\n${header}\n${SCRIPT}\nendobj\nYYYYYYYYYY`;
  let s = '%PDF-1.7\n'; const off: Record<number, number> = {};
  const add = (n: number, body: string) => { off[n] = s.length; s += `${n} 0 obj\n${body}\nendobj\n`; };
  add(1, `<< /Type /Catalog /Pages 2 0 R /OpenAction ${num} 0 R >>`);
  add(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>');
  off[4] = s.length; s += `4 0 obj\n<< /Length ${data.length} >>\nstream\n`;
  off[num] = s.length + data.indexOf(header); s += `${data}\nendstream\nendobj\n`;
  const x = s.length;
  s += `xref\n0 ${num + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= num; i++) s += off[i] === undefined ? '0000000000 65535 f \n' : `${String(off[i]).padStart(10, '0')} 00000 n \n`;
  s += `trailer\n<< /Size ${num + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return L(s);
}

/** How the object streams packed inside object stream 4 are written. */
export type Nest = {
  /** How many object streams sit inside object stream 4, one inside the next. Default 1. */ depth?: number;
  /** The innermost one's filter: Flate (default), ASCIIHex, or none. */ filter?: 'flate' | 'hex' | 'none';
  /** How the innermost one's /First key is spelled. Default `/First`. */ first?: string;
  /** Write /Type /ObjStm in the inner ones. Default true. */ type?: boolean;
};
/**
 * K1 of the security recheck: the script action (object 5) packed in an object stream that is itself packed in Flate object stream 4.
 * pdf.js reads the objects of an object stream with streams allowed, so it reaches object 5 through the table. Catalog, pages and page
 * at the top level; a cross-reference stream (object 6).
 */
export function nested(o: Nest = {}): Buffer {
  const depth = o.depth ?? 1;
  const nums = Array.from({ length: depth }, (_, i) => 7 + i); // 7 is inside 4, 8 inside 7, ...
  let child = { n: 5, text: L(SCRIPT) };
  for (let lvl = depth - 1; lvl >= 0; lvl--) {
    const inner = lvl === depth - 1;
    const pairs = `${child.n} 0 `;
    const plain = Buffer.concat([L(pairs), child.text]);
    const f = inner ? o.filter ?? 'flate' : 'flate';
    const data = f === 'flate' ? deflateSync(plain) : f === 'hex' ? L(`${plain.toString('hex')}>`) : plain;
    const filter = f === 'flate' ? ' /Filter /FlateDecode' : f === 'hex' ? ' /Filter /ASCIIHexDecode' : '';
    const dict = `<< ${o.type === false ? '' : '/Type /ObjStm '}/N 1 ${inner ? o.first ?? '/First' : '/First'} ${pairs.length}${filter} /Length ${data.length} >>`;
    child = { n: nums[lvl]!, text: Buffer.concat([L(`${dict}\nstream\n`), data, L('\nendstream')]) };
  }
  const pairs4 = `${child.n} 0 `;
  const packed4 = deflateSync(Buffer.concat([L(pairs4), child.text]));
  const parts: Buffer[] = []; let at = 0; const off: Record<number, number> = {};
  const put = (b: Buffer | string) => { const x = typeof b === 'string' ? L(b) : b; parts.push(x); at += x.length; };
  const obj = (n: number, text: string) => { off[n] = at; put(`${n} 0 obj\n${text}\nendobj\n`); };
  put('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>');
  off[4] = at;
  put(`4 0 obj\n<< /Type /ObjStm /N 1 /First ${pairs4.length} /Filter /FlateDecode /Length ${packed4.length} >>\nstream\n`); put(packed4); put('\nendstream\nendobj\n');
  off[6] = at;
  const size = 7 + depth;
  const rows = Buffer.alloc(size * 7);
  const row = (i: number, t: number, x: number, g: number) => { rows.writeUInt8(t, i * 7); rows.writeUInt32BE(x, i * 7 + 1); rows.writeUInt16BE(g, i * 7 + 5); };
  row(0, 0, 0, 65535); for (const n of [1, 2, 3, 4]) row(n, 1, off[n]!, 0); row(6, 1, off[6]!, 0);
  row(5, 2, nums[depth - 1]!, 0); nums.forEach((n, i) => row(n, 2, i === 0 ? 4 : nums[i - 1]!, 0));
  put(`6 0 obj\n<< /Type /XRef /Size ${size} /W [1 4 2] /Root 1 0 R /Length ${rows.length} >>\nstream\n`); put(rows); put('\nendstream\nendobj\n');
  put(`startxref\n${off[6]}\n%%EOF\n`);
  return Buffer.concat(parts);
}

/**
 * K1 hidden from a reader that skips strings or comments: object stream 4's unpacked text is `7 0 (` (or `7 0 %`) and then object 7, an
 * ASCIIHex object stream holding the script action. /First points past the `(` or `%`, so pdf.js reads object 7 there; read from the
 * start, the `(` opens a string that never closes, so object 7, its /First and its word stream all look like string text. With `%`, the
 * dictionary and the word stream sit on the comment's line, so they look like comment text.
 */
export function nestedInString(lead: '(' | '%' = '('): Buffer {
  const p7 = '5 0 '; const hex = `${L(p7 + SCRIPT).toString('hex')}>`;
  const obj7 = `<< /N 1 /First ${p7.length} /Filter /ASCIIHexDecode /Length ${hex.length} >>${lead === '%' ? ' ' : '\n'}stream\n${hex}\nendstream`;
  const pairs = `7 0 ${lead}`;
  const packed = deflateSync(L(pairs + obj7));
  const parts: Buffer[] = []; let at = 0; const off: Record<number, number> = {};
  const put = (b: Buffer | string) => { const x = typeof b === 'string' ? L(b) : b; parts.push(x); at += x.length; };
  const obj = (n: number, text: string) => { off[n] = at; put(`${n} 0 obj\n${text}\nendobj\n`); };
  put('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>');
  off[4] = at;
  put(`4 0 obj\n<< /Type /ObjStm /N 1 /First ${pairs.length} /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`); put(packed); put('\nendstream\nendobj\n');
  off[6] = at;
  const rows = Buffer.alloc(8 * 7);
  const row = (i: number, t: number, x: number, g: number) => { rows.writeUInt8(t, i * 7); rows.writeUInt32BE(x, i * 7 + 1); rows.writeUInt16BE(g, i * 7 + 5); };
  row(0, 0, 0, 65535); for (const n of [1, 2, 3, 4]) row(n, 1, off[n]!, 0); row(5, 2, 7, 0); row(6, 1, off[6]!, 0); row(7, 2, 4, 0);
  put(`6 0 obj\n<< /Type /XRef /Size 8 /W [1 4 2] /Root 1 0 R /Length ${rows.length} >>\nstream\n`); put(rows); put('\nendstream\nendobj\n');
  put(`startxref\n${off[6]}\n%%EOF\n`);
  return Buffer.concat(parts);
}

/** Each must be refused. All but the last are read by pdf.js 5.4.530, which runs their script (writer's check, not a test). */
export const BAD_PDF_2: [string, () => Buffer][] = [
  // The recheck's five (R-1 of the build recheck, J1 to J5 of the security recheck).
  ['J1: hidden header 5 - obj (a bare minus is read as 0) inside stream 4\'s data', () => hiddenAs('5 - obj')],
  ['J2: hidden header 5 + obj (a bare plus) inside stream 4\'s data', () => hiddenAs('5 + obj')],
  ['J3: hidden header 5 0obj (no space before obj) inside stream 4\'s data', () => hiddenAs('5 0obj')],
  ['J4: hidden header 5-0 0 obj (pdf.js reads object 50) inside stream 4\'s data', () => hiddenAs('5-0 0 obj', 50)],
  ['J5: hidden header 5 0- obj (a minus after the generation) inside stream 4\'s data', () => hiddenAs('5 0- obj')],
  // Fresh spellings of the same family, found by running pdf.js.
  ['hidden header 5 -- obj (two minus signs) inside stream 4\'s data', () => hiddenAs('5 -- obj')],
  ['hidden header 5 -0- obj inside stream 4\'s data', () => hiddenAs('5 -0- obj')],
  ['hidden header 5 -0.- obj inside stream 4\'s data', () => hiddenAs('5 -0.- obj')],
  ['hidden header 5 0.obj (a dot, then obj with no space) inside stream 4\'s data', () => hiddenAs('5 0.obj')],
  ['hidden header 5 . obj (a bare dot as the generation) inside stream 4\'s data', () => hiddenAs('5 . obj')],
  ['hidden header 5--0 0 obj (pdf.js reads object 50) inside stream 4\'s data', () => hiddenAs('5--0 0 obj', 50)],
  ['hidden header 5-0 0obj (pdf.js reads object 50, no space before obj) inside stream 4\'s data', () => hiddenAs('5-0 0obj', 50)],
  ['hidden header 05 0obj (a leading zero, no space before obj) inside stream 4\'s data', () => hiddenAs('05 0obj')],
  ['hidden header 5 0obj<< (no space before obj or after it) inside stream 4\'s data', () => hiddenAs('5 0obj<<')],
  ['hidden header 5 - , a comment to the end of the line, then obj on the next line, inside stream 4\'s data', () => hiddenAs('5 - % made by Invented Writer\nobj')],
  ['hidden header 5 - , two comment lines, then obj, inside stream 4\'s data', () => hiddenAs('5 - % page 1\n% page 2\nobj')],
  ['hidden header 5 0- , a comment, a carriage return and line feed, then obj, inside stream 4\'s data', () => hiddenAs('5 0- % x\r\nobj')],
  ['hidden header 5 - , a tab, a comment, a line break, a space, then obj, inside stream 4\'s data', () => hiddenAs('5 -\t% x\n obj')],
  ['(lock check round 1) hidden header 5 - , a comment, a blank line, then obj, inside stream 4\'s data', () => hiddenAs('5 - % made by Invented Writer\n\nobj')],
  ['(lock check round 1) hidden header 5 - , a comment ended by a carriage return alone, then obj, inside stream 4\'s data', () => hiddenAs('5 - % x\robj')],
  ['(lock check round 1) hidden header 5 0, a NUL character, then obj, inside stream 4\'s data', () => hiddenAs('5 0\x00obj')],
  // The same spellings for object stream 4's own header, in object text (pdf.js reads it through the table).
  ['object stream 4\'s header written 4 - obj', () => viaTable({ header: '4 - obj' })],
  ['object stream 4\'s header written 4 0obj', () => viaTable({ header: '4 0obj' })],
  ['object stream 4\'s header written 4 . obj', () => viaTable({ header: '4 . obj' })],
  // K1 of the security recheck, and fresh forms of it.
  ['K1: an object stream (Flate) packed inside object stream 4, holding the script action', () => nested()],
  ['K1 with the inner object stream\'s /First spelled /Fir#73t', () => nested({ first: '/Fir#73t' })],
  ['K1 with the inner object stream written with no /Type and packed with ASCIIHex', () => nested({ type: false, filter: 'hex' })],
  ['K1 three deep: an object stream inside an object stream inside object stream 4', () => nested({ depth: 3 })],
  ['K1 behind a ( that never closes: object 7, an ASCIIHex object stream, sits where /First points, after 7 0 ( in object stream 4', () => nestedInString()],
  ['(lock check round 1) K1 behind a comment: object 7\'s dictionary and the word stream on the line of a % after 7 0, where /First points', () => nestedInString('%')],
  // Fix 2's other half: the PDF rules forbid any stream inside an object stream (this one holds no script).
  ['an ordinary CV whose object stream also packs a plain stream (object 11, no /First, nothing refused in it)', () =>
    packedDoc({ inStm: [{ n: 11, text: '<< /Length 24 >>\nstream\nAyanda Zulu, shift baker\nendstream' }] })],
  ['names that only start with First (/Firstname, /First1) packed in an object stream (saved before NH-446.3: nothing may be packed)', () =>
    packedDoc({ inStm: [{ n: 11, text: '<< /Firstname (Ayanda) /First1 (Zulu) >>' }] })],
];

/** PDFs that must still save under the new rules. */
export const GOOD_PDF_2: [string, () => Buffer][] = [
  ['the word obj inside ordinary words in an unpacked stream (subject, Project objectives, objects of 2026)', () =>
    cvDoc({ top: [{ n: 11, dict: '<< /Type /Metadata /Subtype /XML >>', data: L('<x:xmpmeta><dc:subject>Baking</dc:subject>\n<pdf:Keywords>Project objectives; objects of 2026</pdf:Keywords></x:xmpmeta>') }] })],
  ['a line that starts with % in stream data, just before a line that starts with a word', () =>
    cvDoc({ top: [{ n: 11, dict: '<< >>', data: L('% notes\nAyanda Zulu, shift baker\n') }] })],
];

/** `unit` repeated to fill `room` bytes. */
const fill = (unit: string, room: number) => unit.repeat(Math.floor(room / unit.length));
/** An ordinary CV with one more plain stream (object 11) whose data is `unit` repeated, the whole file just under 5 MB. */
function inStream(unit: string): Buffer {
  const room = MAX_CV - cvDoc({ top: [{ n: 11, dict: '<< >>', data: L('') }] }).length - 64;
  return cvDoc({ top: [{ n: 11, dict: '<< >>', data: L(fill(unit, room)) }] });
}
/** An ordinary CV with `lead` and `unit` repeated written between two objects, the whole file just under 5 MB. */
function inText(lead: string, unit: string): Buffer {
  const room = MAX_CV - cvDoc({ top: [{ raw: '' }] }).length - 64 - lead.length;
  return cvDoc({ top: [{ raw: `${lead}${fill(unit, room)}\n` }] });
}
/** The recheck's hang shapes and more, each near the 5 MB limit: each must be answered, saved or refused, quickly. */
export const SLOW_PDF_2: [string, () => Buffer][] = [
  ['L1: 1 % repeated on one line, inside stream data, 5 MB', () => inStream('1 %')],
  ['L2: 1 % repeated on one line, in a comment between objects, 5 MB', () => inText('%x', '1 %')],
  ['L5: 1, a space, a line break and % repeated, inside stream data, 5 MB', () => inStream('1 \n%')],
  ['L5 in object text: 1, a space, a line break and % repeated, between objects, 5 MB', () => inText('', '1 \n%')],
  ['1 1 repeated, inside stream data, 5 MB', () => inStream('1 1 ')],
  ['a word, a line break and obj repeated, inside stream data, with no % anywhere in it, 5 MB', () => inStream('x\nobj ')],
  ['a stream of digits, 5 MB', () => inStream('7')],
];
