import { deflateSync } from 'node:zlib';
import { MB, T, cvDoc, packedDoc, doc, docxOf, fld, hiddenObject, noise, p, rel, rels, types } from '../nh-446/files';

/**
 * NH-446.1 (child lock on nh-446): the test files for the NH-446 security review's findings on PR 894 (onboarding-cards/nh-446/
 * NH-446-security-review.md). Made byte by byte here, not copied from the review's proofs. Every name, address and line of text is invented.
 * support/nh-446/files.ts is imported. Data and plumbing only; the rules live in nh-446.1.spec.ts. NH-446.3 moved three files from the good
 * lists to the refused ones (a comment line between objects, a formula field, HYPERLINK with no space before the quote).
 */
const L = (s: string) => Buffer.from(s, 'latin1');
/** A script action, as a PDF writes one. */
const SCRIPT = '<< /S /JavaScript /JS (app.alert\\(1\\)) >>';

/** How object stream 4 is written, and what sits around it. */
export type Around = {
  /** Bytes written between object 3 and object stream 4, outside any object. */ before?: string;
  /** Object 4's header. Default `4 0 obj`. */ header?: string;
  /** Written at the start of object 4's dictionary, before /Type. */ lead?: string;
  /** How the /First key is spelled. Default `/First`. */ first?: string;
  /** Between the dictionary's `>>` and the word `stream`. Default a newline. */ gap?: string;
  /** The word `stream` and what ends its line. Default `stream` and a newline. */ word?: string;
  /** Bytes written right after object 4's endobj. */ after?: string;
  /** Also an ordinary object stream (object 8, holding the document information, object 9) right after object 3, that any reader finds. */ visible?: boolean;
};
/**
 * A PDF as a reader that follows the cross-reference table sees it: catalog (/OpenAction 5 0 R), pages and page at the top level, object 5
 * (a script action) packed alone in Flate object stream 4, and a cross-reference stream (object 6) that gives every object's place. A
 * reader that jumps to the offset the table gives reads object stream 4 however the bytes around it are written, and runs the script.
 */
export function viaTable(a: Around = {}): Buffer {
  const head = '5 0 ';
  const packed = deflateSync(L(head + SCRIPT));
  const parts: Buffer[] = []; let at = 0; const off: Record<number, number> = {};
  const put = (b: Buffer | string) => { const x = typeof b === 'string' ? L(b) : b; parts.push(x); at += x.length; };
  const obj = (n: number, text: string) => { off[n] = at; put(`${n} 0 obj\n${text}\nendobj\n`); };
  put('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>');
  const info = '9 0 '; const infoData = deflateSync(L(`${info}<< /Producer (Invented Writer 7.6) /Title (Curriculum vitae) >>`));
  if (a.visible) { off[8] = at; put(`8 0 obj\n<< /Type /ObjStm /N 1 /First ${info.length} /Filter /FlateDecode /Length ${infoData.length} >>\nstream\n`); put(infoData); put('\nendstream\nendobj\n'); }
  put(a.before ?? '');
  off[4] = at;
  put(`${a.header ?? '4 0 obj'}\n<< ${a.lead ?? ''}/Type /ObjStm /N 1 ${a.first ?? '/First'} ${head.length} /Filter /FlateDecode /Length ${packed.length} >>${a.gap ?? '\n'}${a.word ?? 'stream\n'}`);
  put(packed); put('\nendstream\nendobj\n'); put(a.after ?? '');
  off[6] = at;
  const size = a.visible ? 10 : 7;
  const rows = Buffer.alloc(size * 7);
  const row = (i: number, t: number, x: number, g: number) => { rows.writeUInt8(t, i * 7); rows.writeUInt32BE(x, i * 7 + 1); rows.writeUInt16BE(g, i * 7 + 5); };
  row(0, 0, 0, 65535); for (const n of [1, 2, 3, 4]) row(n, 1, off[n]!, 0); row(5, 2, 4, 0); row(6, 1, off[6]!, 0);
  if (a.visible) { row(7, 0, 0, 0); row(8, 1, off[8]!, 0); row(9, 2, 8, 0); }
  put(`6 0 obj\n<< /Type /XRef /Size ${size} /W [1 4 2] /Root 1 0 R${a.visible ? ' /Info 9 0 R' : ''} /Length ${rows.length} >>\nstream\n`); put(rows); put('\nendstream\nendobj\n');
  put(`startxref\n${off[6]}\n%%EOF\n`);
  return Buffer.concat(parts);
}

/**
 * The hidden-object file (as nh-446's hiddenObject makes it), with `fill` written in stream 4's data before object 5's header, so the
 * header sits deep in the data. A check that reads only the start of each stream's data does not reach it.
 */
export function hiddenDeep(fill: string, header = '5 0 obj'): Buffer {
  const data = `${fill}\n${header}\n${SCRIPT}\nendobj\nYYYYYYYYYY`;
  let s = '%PDF-1.7\n'; const off: Record<number, number> = {};
  const add = (n: number, body: string) => { off[n] = s.length; s += `${n} 0 obj\n${body}\nendobj\n`; };
  add(1, '<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>');
  add(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>');
  off[4] = s.length; s += `4 0 obj\n<< /Length ${data.length} >>\nstream\n`;
  off[5] = s.length + fill.length + 1; s += `${data}\nendstream\nendobj\n`;
  const x = s.length;
  let t = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i < 6; i++) t += `${String(off[i]).padStart(10, '0')} 00000 n \n`;
  s += `${t}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return L(s);
}

/** The security review's PDFs (and two more spellings): each is read by pdf.js, which runs its script; each must be refused. */
export const BAD_PDF_1: [string, () => Buffer][] = [
  ['B: a stray ( between two objects, outside any object', () => viaTable({ before: '(\n' })],
  ['C: a stray < between two objects, outside any object', () => viaTable({ before: '<\n' })],
  ['D: the word stream followed by a space, then the end of the line', () => viaTable({ word: 'stream \n' })],
  ['E: a comment line between the dictionary\'s >> and the word stream', () => viaTable({ gap: '\n% made by Invented Writer\n' })],
  ['F: object stream 4\'s header written 4 0.0 obj', () => viaTable({ header: '4 0.0 obj' })],
  ['F: object stream 4\'s header written +4 -0 obj', () => viaTable({ header: '+4 -0 obj' })],
  ['G (lock check L-1): object stream 4 written inside a literal string of object 7', () => viaTable({ before: '7 0 obj\n<< /Title (', after: ') >>\nendobj\n' })],
  ['H: a number where a key should be, at the start of object stream 4\'s dictionary', () => viaTable({ lead: '1 ' })],
  ['M-1 (build review): << and a new line written just before object stream 4\'s header, outside any object', () => viaTable({ before: '<<\n' })],
  ['M-1 (build review): object stream 4\'s header at the end of a comment line (a % just before it)', () => viaTable({ before: '%' })],
  ['B in a file that also has an ordinary object stream (the document information), which the check unpacks', () => viaTable({ before: '(\n', visible: true })],
  ['B with /First spelled /Fir#73t (the same key once #xx is decoded)', () => viaTable({ before: '(\n', first: '/Fir#73t' })],
  ['I: the hidden-object file with the header written 5 0.0 obj inside stream 4\'s data', () => hiddenObject('5 0.0 obj')],
  ['I: the hidden-object file with the header written +5 0 obj inside stream 4\'s data', () => hiddenObject('+5 0 obj')],
  ['I: the hidden-object file with the header written 5 -0 obj inside stream 4\'s data', () => hiddenObject('5 -0 obj')],
  ['I (lock check F-2): the hidden-object file with the header written 5. 0 obj inside stream 4\'s data', () => hiddenObject('5. 0 obj')],
  ['I (lock check F-2): the hidden-object file with the header written 5 0. obj inside stream 4\'s data', () => hiddenObject('5 0. obj')],
  ['I (lock check F-1): the hidden-object file with 1,000,000 digits, a new line, then the header 5 0 obj in stream 4\'s data', () => hiddenDeep('7'.repeat(1_000_000))],
  ['an ordinary comment line between two objects (saved before NH-446.3)', () => cvDoc({ top: [{ raw: '% Invented Writer 7.6, page 1 of 1\n' }] })],
];

/** A run of `n` % signs after `lead`, written between two objects of an ordinary CV (nothing refused in it). */
export const percents = (lead: string, n: number) => cvDoc({ top: [{ raw: `${lead}${'%'.repeat(n)}\n` }] });
/** The hang: files that a check that reads a run of % in many ways takes minutes on. Each must be answered, saved or refused, quickly. */
export const SLOW_PDF: [string, () => Buffer][] = [
  ['the number 1, a space and 40 % signs between two objects', () => percents('1 ', 40)],
  ['the numbers 1 0, a space and 40 % signs between two objects', () => percents('1 0 ', 40)],
  ['the number 1, a space and 4,000 % signs between two objects', () => percents('1 ', 4000)],
  ['the number 1, a space and 40 % signs inside the data of an ordinary stream', () => cvDoc({ top: [{ n: 11, dict: '<< >>', data: L(`1 ${'%'.repeat(40)}x`) }] })],
  ['an ordinary stream whose data is one run of 1,000,000 digits', () => cvDoc({ top: [{ n: 11, dict: '<< >>', data: L('7'.repeat(1_000_000)) }] })],
];

/** About 15.5 MB of object text with a #xx code every 21 bytes, packed in one object stream: nothing refused in it. */
const hashes = (n: number) => ({ n, text: `<< /Padding (${'1 0 << /A (#41 x) >> '.repeat(Math.floor(15_500_000 / 21))}) >>` });
/** The build review's memory files (M-4): each must be answered without the function running out of memory. */
export const HEAVY_PDF: [string, () => Buffer][] = [
  ['an object stream that unpacks to 15.5 MB with a #xx code every 21 bytes', () => packedDoc({ inStm: [hashes(11)] })],
  ['an object stream filtered [/FlateDecode /FlateDecode] that unpacks to 15.5 MB twice', () => packedDoc({ inStm: [hashes(11)], stm: { filter: '[/FlateDecode /FlateDecode]', pack: (b) => deflateSync(deflateSync(b, { level: 0 }), { level: 9 }) } })],
];

/** PDFs that must still save under the new rules. */
export const GOOD_PDF_1: [string, () => Buffer][] = [
  ['names that start with First but are longer (/Firstname, /First1) in the document information', () => cvDoc({ top: [{ n: 11, text: '<< /Firstname (Ayanda) /First1 (Zulu) >>' }] })],
];

// ================================================================================================ Word

const DDEAUTO_NO_SPACE = 'DDEAUTO"c:\\\\windows\\\\system32\\\\cmd.exe" "/k calc"';
/** document.xml: an ordinary line of CV text, then `body`. */
const main = (body: string) => ({ 'word/document.xml': doc(p('Ayanda Zulu, shift baker') + body) });
/** `_rels/.rels` names `name` as the main part, and [Content_Types].xml carries `more`. */
const mainAt = (name: string, more: string[]) => ({ '_rels/.rels': rels([rel('rId1', 'officeDocument', name)]), '[Content_Types].xml': types(more) });
const docRels = (...more: string[]) => ({ 'word/_rels/document.xml.rels': rels([rel('rId1', 'styles', 'styles.xml'), rel('rId2', 'settings', 'settings.xml'), rel('rId3', 'image', 'media/image1.png'), ...more]) });
const HEADER = 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml';

/** The security review's Word gaps: each .docx must be refused. */
export const BAD_WORD_1: [string, () => Buffer][] = [
  ['a formula field (= 2 * 3), whose code starts with no letters (saved before NH-446.3)', () => docxOf([], main(fld([' = 2 * 3 '], '6')))],
  ['HYPERLINK"https://portfolio.example/ayanda" (no space after the word; saved before NH-446.3)', () => docxOf([], main(fld([' HYPERLINK"https://portfolio.example/ayanda" '], 'portfolio')))],
  ['W1: DDEAUTO with the quote right after the word (DDEAUTO"c:\\...")', () => docxOf([], main(fld([` ${DDEAUTO_NO_SPACE} `])))],
  ['W1: ddeauto in lower case, the quote right after the word', () => docxOf([], main(fld([` ${DDEAUTO_NO_SPACE.toLowerCase()} `])))],
  ['W1: INCLUDETEXT with the quote right after the word', () => docxOf([], main(fld([' INCLUDETEXT"https://x.example/a.docx" '])))],
  ['W1: DDE with a backslash right after the word', () => docxOf([], main(fld([' DDE\\\\a "b" "c" '])))],
  ['W2: INCLUDEPICTURE"\\\\server\\share\\a.png" (no space after the word)', () => docxOf([], main(fld([' INCLUDEPICTURE"\\\\server\\share\\a.png" '])))],
  ['W3: the main part stored as a piece, x/main.xml/[0].last.piece, holding DDEAUTO', () => docxOf([{ name: 'x/main.xml/[0].last.piece', text: doc(fld([` ${DDEAUTO_NO_SPACE.replace('"', ' "')} `])) }], mainAt('x/main.xml', [`<Override PartName="/x/main.xml" ContentType="${T.main}"/>`]))],
  ['W3: any part whose name ends .piece, even a harmless one', () => docxOf([{ name: 'docProps/app.xml/[0].last.piece', text: '<x>nothing</x>' }])],
  ['W4: the main part x/main.bin, its type given with a parameter (main+xml; v=1), holding DDEAUTO', () => docxOf([{ name: 'x/main.bin', text: doc(fld([' DDEAUTO "c:\\\\a.exe" "a" '])) }], mainAt('x/main.bin', [`<Override PartName="/x/main.bin" ContentType="${T.main}; v=1"/>`]))],
  ['W4: a header part x/h.bin, its type given with a parameter (header+xml;charset=utf-8), holding DDEAUTO', () => docxOf([{ name: 'x/h.bin', text: doc(fld([' DDEAUTO "c:\\\\a.exe" "a" ']), 'hdr') }], { ...docRels(rel('rId9', 'header', '../x/h.bin')), '[Content_Types].xml': types([`<Override PartName="/x/h.bin" ContentType="${HEADER};charset=utf-8"/>`]) })],
  ['W5: a part name that is not plain ASCII (word/résumé.xml)', () => docxOf([{ name: 'word/r\u00e9sum\u00e9.xml', text: doc(p('Nothing here.')) }])],
  ['S-1 (build review): DDEAUTO with a switch right after the word (DDEAUTO\\h)', () => docxOf([], main(fld([' DDEAUTO\\h "c:\\\\a.exe" "a" '])))],
  ['S-1 (build review): INCLUDEPICTURE with a switch first, then "\\\\server\\a.png"', () => docxOf([], main(fld([' INCLUDEPICTURE \\d "\\\\server\\a.png" '])))],
  ['S-1 (build review): INCLUDEPICTURE " \\\\server\\a.png" (a space inside the quote)', () => docxOf([], main(fld([' INCLUDEPICTURE " \\\\server\\a.png" '])))],
  ['S-2 (build review): a UTF-16 document.xml with no byte order mark, declared UTF-16, holding DDEAUTO', () => docxOf([{ name: 'word/document.xml', data: Buffer.from(doc(p('Ayanda Zulu') + fld([' DDEAUTO "c:\\\\a.exe" "a" '])).replace('UTF-8', 'UTF-16'), 'utf16le') }], { 'word/document.xml': '' })],
  ['S-2 (build review): a big-endian UTF-16 document.xml with no byte order mark and no encoding declared, holding DDEAUTO', () => docxOf([{ name: 'word/document.xml', data: Buffer.from(Buffer.from(doc(p('Ayanda Zulu') + fld([' DDEAUTO "c:\\\\a.exe" "a" '])).replace(' encoding="UTF-8"', ''), 'utf16le')).swap16() }], { 'word/document.xml': '' })],
];

const word = 'a'.repeat(300_000);
/** The build review's slow Word files (M-3): each must be answered, saved or refused, quickly. */
export const SLOW_WORD: [string, () => Buffer][] = [
  ['one 300,000-letter word and no = inside a tag of document.xml', () => docxOf([], main(`<w:p><w:r><w:t ${word}>x</w:t></w:r></w:p>`))],
  ['one 300,000-letter word and no = inside a Relationship tag', () => docxOf([], docRels(`<Relationship ${word}/>`))],
];
/** The build review's memory file (M-4): 15.5 MB of empty tags in document.xml (150 KB of noise keeps it under the 100-times rule). */
export const HEAVY_WORD: [string, () => Buffer][] = [
  ['document.xml with 15.5 MB of empty tags', () => docxOf([], main(p(noise(150 * 1024, 46).toString('base64')) + '<a/>'.repeat(Math.floor(15_500_000 / 4))))],
];
export { MB };
/** .docx files that must still save under the new rules. */
export const GOOD_WORD_1: [string, () => Buffer][] = [
  ['a PAGE field with its switch right after the word (PAGE\\* Arabic)', () => docxOf([], main(fld([' PAGE\\* Arabic '], '1')))],
];
