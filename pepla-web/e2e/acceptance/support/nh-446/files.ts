import { createHash } from 'node:crypto';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';
import { KB, MB, cvPdf } from '../nh-442/files';
import { contentTypes, linksTo, plainPdf, type PObj } from '../nh-446.3/plain';

/**
 * NH-446: test files made byte by byte (nothing is read from disk; every name, address and line of text is invented). From NH-446.3 only
 * plain, simple files are accepted: `cvDoc` is a plain CV (every object at the top level, one table with their places), used for every good
 * PDF and for every bad one that hides nothing in a packed block. `packedDoc` is the same CV as a generator writes it since PDF 1.5
 * (objects packed in an object stream, a cross-reference stream that names them), for the bad files that need one. A .docx is a real ZIP whose XML parts are packed with deflate. Data and plumbing only;
 * the rules live in nh-446.spec.ts.
 */
export { KB, MB };
const L = (s: string) => Buffer.from(s, 'latin1');

/** Bytes that look random but are the same on every run (xorshift32). */
export function noise(n: number, seed = 446): Buffer {
  const b = Buffer.alloc(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; b[i] = x & 255; }
  return b;
}

// ================================================================================================ PDF

/** A top-level object: a stream (dict and data), plain object text, or bytes written exactly as given. */
export type Top = { n: number; dict: string; data: Buffer } | { n: number; text: string } | { raw: string | Buffer };
/** An object stream: the objects packed in it, and how it is written. `pack` turns the plain content into the stream data. */
export type Stm = { n: number; objs: { n: number; text: string }[]; filter?: string | null; extra?: string; type?: boolean; pack?: (plain: Buffer) => Buffer };

/** `/Length` of the data is added to a stream dictionary unless it already has one (a case that lies about it). */
const withLength = (dict: string, n: number) => (/\/Length[\s\d/]/.test(dict) ? dict : dict.replace(/>>\s*$/, ` /Length ${n} >>`));
/** The plain content of an object stream and its /First: "n offset" pairs, then the objects. */
export function stmContent(objs: { n: number; text: string }[]): { plain: Buffer; first: number } {
  let body = ''; const pairs: string[] = [];
  for (const o of objs) { pairs.push(`${o.n} ${body.length}`); body += `${o.text}\n`; }
  const head = `${pairs.join(' ')}\n`;
  return { plain: L(head + body), first: head.length };
}

/** A PDF: header, the top-level objects, the object streams, a cross-reference stream (offsets right), startxref, %%EOF, `after`. */
export function pdfOf(o: { top?: Top[]; stms?: Stm[]; trailer?: string; after?: string; version?: string }): Buffer {
  const parts: Buffer[] = []; let at = 0;
  const put = (b: Buffer | string) => { const x = typeof b === 'string' ? L(b) : b; parts.push(x); at += x.length; };
  const where: Record<number, [number, number, number]> = {};
  put(`%PDF-${o.version ?? '1.7'}\n%\xe2\xe3\xcf\xd3\n`);
  for (const t of o.top ?? []) {
    if ('raw' in t) { put(t.raw); continue; }
    where[t.n] = [1, at, 0];
    if ('data' in t) { put(`${t.n} 0 obj\n${withLength(t.dict, t.data.length)}\nstream\n`); put(t.data); put('\nendstream\nendobj\n'); } else put(`${t.n} 0 obj\n${t.text}\nendobj\n`);
  }
  for (const s of o.stms ?? []) {
    const { plain, first } = stmContent(s.objs);
    const filter = s.filter === undefined ? '/FlateDecode' : s.filter;
    const data = s.pack ? s.pack(plain) : filter === '/FlateDecode' ? deflateSync(plain) : plain;
    s.objs.forEach((x, i) => { where[x.n] = [2, s.n, i]; });
    where[s.n] = [1, at, 0];
    const dict = `<< ${s.type === false ? '' : '/Type /ObjStm '}/N ${s.objs.length} /First ${first}${filter ? ` /Filter ${filter}` : ''}${s.extra ? ` ${s.extra}` : ''} >>`;
    put(`${s.n} 0 obj\n${withLength(dict, data.length)}\nstream\n`); put(data); put('\nendstream\nendobj\n');
  }
  const xn = Math.max(0, ...Object.keys(where).map(Number)) + 1;
  where[xn] = [1, at, 0];
  const rows = Buffer.alloc((xn + 1) * 7);
  for (let i = 0; i <= xn; i++) {
    const [t, a, b] = i === 0 ? [0, 0, 65535] : where[i] ?? [0, 0, 0];
    rows.writeUInt8(t, i * 7); rows.writeUInt32BE(a, i * 7 + 1); rows.writeUInt16BE(b, i * 7 + 5);
  }
  const xs = deflateSync(rows);
  const xat = at;
  put(`${xn} 0 obj\n<< /Type /XRef /Size ${xn + 1} /W [1 4 2] /Root 1 0 R${o.trailer ? ` ${o.trailer}` : ''} /Filter /FlateDecode /Length ${xs.length} >>\nstream\n`); put(xs); put('\nendstream\nendobj\n');
  put(`startxref\n${xat}\n%%EOF\n${o.after ?? ''}`);
  return Buffer.concat(parts);
}

/** What an ordinary CV PDF holds (an invented person). */
const PAGE_TEXT = [
  'BT /F1 18 Tf 72 770 Td (Ayanda Zulu) Tj ET', 'BT /F1 11 Tf 72 748 Td (Curriculum vitae) Tj ET',
  'BT /F1 10 Tf 72 720 Td (2019 - 2026  Shift baker, Sunbird Bakery, Durban) Tj ET', 'BT /F1 10 Tf 72 706 Td (2016 - 2019  Assistant baker, Harbour Breads) Tj ET',
  'BT /F1 10 Tf 72 680 Td (Food safety certificate, 2018) Tj ET', 'q 120 0 0 90 400 680 cm /Im1 Do Q',
].join('\n');

export type DocOptions = {
  /** Added to the catalog dictionary. */ catalog?: string;
  /** Added to the page dictionary. */ page?: string;
  /** More top-level objects or bytes. */ top?: Top[];
  /** The photo's bytes (unfiltered RGB, 256 wide). Default: 120 KB of noise, so the file is over 100 KB. */ image?: Buffer;
  /** The font file's bytes before they are packed with Flate. */ font?: Buffer;
  /** Added after %%EOF and its line break. */ after?: string;
};
export type PackedOptions = DocOptions & {
  /** More objects packed in the main object stream. */ inStm?: { n: number; text: string }[];
  /** More object streams after the main one. */ stms?: Stm[];
  /** How the main object stream is written. */ stm?: Partial<Pick<Stm, 'filter' | 'extra' | 'type' | 'pack'>>;
};
/** The objects of an ordinary CV: `texts` (catalog, pages, page, font, font descriptor, info) and `streams` (page text, font file, photo, and the case's own). */
function cvObjects(o: DocOptions): { texts: { n: number; text: string }[]; streams: Top[] } {
  const image = o.image ?? noise(120 * KB, 7);
  const h = Math.ceil(image.length / 768);
  const photo = image.length === h * 768 ? image : Buffer.concat([image, Buffer.alloc(h * 768 - image.length)]);
  const font = o.font ?? Buffer.concat([L('\x00\x01\x00\x00\x00\x0c'), noise(6 * KB, 21)]);
  return {
    streams: [
      { n: 4, dict: '<< /Filter /FlateDecode >>', data: deflateSync(L(PAGE_TEXT)) },
      { n: 6, dict: `<< /Length1 ${font.length} /Filter /FlateDecode >>`, data: deflateSync(font) },
      { n: 7, dict: `<< /Type /XObject /Subtype /Image /Width 256 /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 >>`, data: photo },
      ...(o.top ?? []),
    ],
    texts: [
      { n: 1, text: `<< /Type /Catalog /Pages 2 0 R /Lang (en-ZA)${o.catalog ? ` ${o.catalog}` : ''} >>` },
      { n: 2, text: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { n: 3, text: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> /XObject << /Im1 7 0 R >> >> /Contents 4 0 R${o.page ? ` ${o.page}` : ''} >>` },
      { n: 5, text: '<< /Type /Font /Subtype /TrueType /BaseFont /AAAAAA+Carlito /FirstChar 32 /LastChar 126 /FontDescriptor 8 0 R >>' },
      { n: 8, text: '<< /Type /FontDescriptor /FontName /AAAAAA+Carlito /Flags 32 /FontBBox [-500 -300 1300 1000] /ItalicAngle 0 /Ascent 952 /Descent -269 /CapHeight 644 /StemV 80 /FontFile2 6 0 R >>' },
      { n: 9, text: '<< /Producer (Invented Writer 7.6) /Title (Curriculum vitae) /CreationDate (D:20261201090000+02\'00\') >>' },
    ],
  };
}
const ID = '/Info 9 0 R /ID [<4e483434365f63765f69645f30303031> <4e483434365f63765f69645f30303031>]';
/**
 * An ordinary, plain CV of over 100 KB: every object at the top level, the page text and an embedded font file (Flate), a photo (raw RGB), one
 * table that gives every object's place. Objects 11 and up are free for a case.
 */
export function cvDoc(o: DocOptions = {}): Buffer {
  const { texts, streams } = cvObjects(o);
  const own = (x: Top) => ('raw' in x || 'data' in x ? x : { n: x.n, text: x.text });
  return plainPdf({ objs: [...texts, ...streams.map(own)] as PObj[], trailer: (size) => `<< /Size ${size} /Root 1 0 R ${ID} >>`, end: `\n%%EOF\n${o.after ?? ''}` });
}
/**
 * The same CV as a word processor writes it since PDF 1.5: catalog, pages, page, font, font descriptor and info packed in object stream 10; the page
 * text (Flate), an embedded font file (Flate) and a photo (raw RGB) at the top level; a cross-reference stream. Objects 11 and up are free
 * for a case. No file made here may be saved (NH-446.3): it is for the bad files that hide something in a packed block.
 */
export function packedDoc(o: PackedOptions = {}): Buffer {
  const { texts, streams } = cvObjects(o);
  return pdfOf({ top: streams, stms: [{ n: 10, objs: [...texts, ...(o.inStm ?? [])], ...o.stm }, ...(o.stms ?? [])], trailer: ID, after: o.after });
}
/** A script action, as a PDF writes one. */
export const SCRIPT = '<< /Type /Action /S /JavaScript /JS (app.alert\\(1\\)) >>';
/** The six names this card adds, each in an object written as a PDF would write it, each ended by a different character. */
export const NEW_NAMES: [string, string][] = [
  ['/EF', '<< /Type /Filespec /UF (notes.txt) /EF<< /UF 20 0 R >> >>'],
  ['/FileAttachment', '<< /Type /Annot /Subtype /FileAttachment/Rect [0 0 10 10] >>'],
  ['/GoToE', '<< /S /GoToE /T << /R /C /N (a) >> >>'],
  ['/SubmitForm', '<< /S /SubmitForm\n/F << /FS /URL /F (https://forms.example/a) >> >>'],
  ['/ImportData', '<< /S /ImportData /F (data.fdf) >>'],
  ['/Encrypt', '<< /Encrypt[21 0 R] >>'],
];
const hexOf = (b: Buffer) => L(`${b.toString('hex')}>`);
/** Flate, written `n` times over. */
const flate = (n: number) => (b: Buffer) => Array.from({ length: n }).reduce<Buffer>((x) => deflateSync(x), b);
/** A packed object of `bytes` bytes that holds nothing refused (a long string). */
export const filler = (n: number, bytes: number) => ({ n, text: `<< /Padding (${'c'.repeat(bytes)}) >>` });

/** Classic table and trailer, for the hand-made files below. `off` maps object numbers to offsets. */
function table(off: Record<number, number>, size: number): string {
  let t = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i++) t += off[i] === undefined ? '0000000000 65535 f \n' : `${String(off[i]).padStart(10, '0')} 00000 n \n`;
  return t;
}
/**
 * F-1 (the spec check's hidden-object proof file): object 5, a script action, is written inside the data of stream 4; the table names its
 * offset and the catalog opens it. `header` is how object 5's header is written.
 */
export function hiddenObject(header = '5 0 obj'): Buffer {
  const hidden = `${header}\n${SCRIPT}\nendobj\n`;
  const data = `XXXXXXXXXX\n${hidden}YYYYYYYYYY`;
  let s = '%PDF-1.7\n'; const off: Record<number, number> = {};
  const add = (n: number, body: string) => { off[n] = s.length; s += `${n} 0 obj\n${body}\nendobj\n`; };
  add(1, '<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>');
  add(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>');
  off[4] = s.length; s += `4 0 obj\n<< /Length ${data.length} >>\nstream\n`;
  off[5] = s.length + data.indexOf(header); s += `${data}\nendstream\nendobj\n`;
  const x = s.length;
  s += `${table(off, 6)}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return L(s);
}
/**
 * R2-1 (the spec check's round 2 hidden-encrypt proof file, made again here): the classic table and a trailer with a direct /Encrypt are
 * written inside stream 6's data; they turn on RC4 for object stream 4, whose raw (encrypted, unfiltered) bytes hold a script action.
 */
export function hiddenEncrypt(): Buffer {
  const md5 = (...b: Buffer[]) => createHash('md5').update(Buffer.concat(b)).digest();
  const rc4 = (key: Buffer, data: Buffer) => {
    const S = [...Array(256).keys()]; let j = 0;
    for (let i = 0; i < 256; i++) { j = (j + S[i]! + key[i % key.length]!) & 255; [S[i], S[j]] = [S[j]!, S[i]!]; }
    const out = Buffer.alloc(data.length); let i = 0; j = 0;
    for (let k = 0; k < data.length; k++) { i = (i + 1) & 255; j = (j + S[i]!) & 255; [S[i], S[j]] = [S[j]!, S[i]!]; out[k] = data[k]! ^ S[(S[i]! + S[j]!) & 255]!; }
    return out;
  };
  const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
  const O = Buffer.alloc(32, 0x41); const P = Buffer.from([0xfc, 0xff, 0xff, 0xff]); const ID = Buffer.alloc(16, 0x11);
  const key = md5(PAD, O, P, ID).subarray(0, 5);
  const U = rc4(key, PAD);
  const objKey = (n: number) => md5(key, Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, 0, 0])).subarray(0, 10);
  const inner = '5 0 ';
  const enc4 = rc4(objKey(4), L(inner + SCRIPT));
  const parts: Buffer[] = []; let len = 0; const off: Record<number, number> = {};
  const put = (b: Buffer | string) => { const x = typeof b === 'string' ? L(b) : b; parts.push(x); len += x.length; };
  put('%PDF-1.7\n');
  const obj = (n: number, s: string) => { off[n] = len; put(`${n} 0 obj\n${s}\nendobj\n`); };
  obj(1, '<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>');
  off[4] = len; put(`4 0 obj\n<< /Type /ObjStm /N 1 /First ${inner.length} /Length ${enc4.length} >>\nstream\n`); put(enc4); put('\nendstream\nendobj\n');
  const xs = Buffer.from([2, 0, 0, 0, 4, 0, 0]);
  off[7] = len; put(`7 0 obj\n<< /Type /XRef /Size 8 /Index [5 1] /W [1 4 2] /Length ${xs.length} >>\nstream\n`); put(xs); put('\nendstream\nendobj\n');
  const hex = (b: Buffer) => `<${b.toString('hex')}>`;
  off[6] = len; const head6 = '6 0 obj\n<< /Length LLLL >>\nstream\n';
  const xrefAt = len + head6.length;
  const e = (n: number) => `${String(off[n]).padStart(10, '0')} 00000 n \n`;
  let tbl = `xref\n0 5\n0000000000 65535 f \n${e(1)}${e(2)}${e(3)}${e(4)}6 2\n${e(6)}${e(7)}`;
  tbl += `trailer\n<< /Size 8 /Root 1 0 R /ID [${hex(ID)} ${hex(ID)}] /XRefStm ${off[7]} /Encrypt << /Filter /Standard /V 1 /R 2 /O ${hex(O)} /U ${hex(U)} /P -4 >> >>\n`;
  put(head6.replace('LLLL', String(tbl.length).padStart(4, '0'))); put(tbl); put('endstream\nendobj\n');
  put(`startxref\n${xrefAt}\n%%EOF\n`);
  return Buffer.concat(parts);
}

/** An ordinary web link, an ordinary form field and a link to another file, as objects. */
const URI_LINK = { n: 11, text: '<< /Type /Annot /Subtype /Link /Rect [72 650 300 664] /Border [0 0 0] /F 4 /A << /S /URI /URI (https://portfolio.example/ayanda) >> >>' };
const FORM_FIELD = { n: 12, text: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (phone) /Rect [72 620 300 634] /P 3 0 R >>' };
const GO_TO_R = { n: 11, text: '<< /S /GoToR /F (references.pdf) /D [0 /Fit] >>' };
/** AC-3: every PDF that must be refused. */
export const BAD_PDF: [string, () => Buffer][] = [
  ['B: a script action inside a Flate object stream, opened by /OpenAction', () => packedDoc({ catalog: '/OpenAction 11 0 R', inStm: [{ n: 11, text: SCRIPT }] })],
  ['C: /JavaScript in plain object text 500 KB into a 1 MB file', () => cvPdf({ lead: 500 * KB, early: '<< /S /JavaScript >>', size: MB })],
  ['D: a /FileAttachment annotation whose file spec carries /EF and no /Type /EmbeddedFile', () => cvDoc({ page: '/Annots [12 0 R]', top: [{ n: 12, text: '<< /Type /Annot /Subtype /FileAttachment /Rect [72 600 90 618] /FS << /Type /Filespec /F (notes.txt) /EF << /F 13 0 R >> >> >>' }, { n: 13, dict: '<< >>', data: L('Invented notes, nothing more.\n') }] })],
  ['E: /J#61vaScript inside an object stream', () => packedDoc({ catalog: '/OpenAction 11 0 R', inStm: [{ n: 11, text: '<< /S /J#61vaScript /J#53 (app.alert\\(1\\)) >>' }] })],
  ...NEW_NAMES.map(([n, text]): [string, () => Buffer] => [`${n} in object text`, () => cvDoc({ top: [{ n: 11, text }] })]),
  ...NEW_NAMES.map(([n, text]): [string, () => Buffer] => [`${n} inside an object stream`, () => packedDoc({ inStm: [{ n: 11, text }] })]),
  ['a script action inside an object stream filtered [/FlateDecode /FlateDecode]', () => packedDoc({ catalog: '/OpenAction 11 0 R', inStm: [{ n: 11, text: SCRIPT }], stm: { filter: '[/FlateDecode /FlateDecode]', pack: flate(2) } })],
  ['an object stream filtered /ASCIIHexDecode (nothing refused inside)', () => packedDoc({ stm: { filter: '/ASCIIHexDecode', pack: hexOf } })],
  ['an object stream whose /Filter is 9 0 R (nothing refused inside)', () => packedDoc({ stm: { filter: '99 0 R', pack: flate(1) }, top: [{ n: 99, text: '/FlateDecode' }] })],
  ['an object stream with /DecodeParms << /Predictor 12 >> (nothing refused inside)', () => packedDoc({ stm: { extra: '/DecodeParms << /Predictor 12 /Columns 5 >>' } })],
  ['an object stream with /DecodeParms written as 98 0 R', () => packedDoc({ stm: { extra: '/DecodeParms 98 0 R' }, top: [{ n: 98, text: '<< /Predictor 12 /Columns 5 >>' }] })],
  ['an object stream that will not unpack', () => packedDoc({ stm: { pack: () => noise(600, 99) } })],
  ['an object stream that unpacks past 16 MB', () => packedDoc({ inStm: [filler(11, 17_500_000)] })],
  ['two object streams of 9,000,000 bytes each (18 MB together)', () => packedDoc({ stms: [{ n: 30, objs: [filler(31, 9_000_000)] }, { n: 32, objs: [filler(33, 9_000_000)] }] })],
  ['an object stream found by /First alone (no /Type) holding /JS', () => packedDoc({ stms: [{ n: 30, objs: [{ n: 31, text: '<< /S /JavaScript /JS (app.alert\\(1\\)) >>' }], type: false }] })],
  ['a stream with a direct /Length too short: the script sits between the reader\'s endstream and a later one', () => cvDoc({ top: [{ raw: `11 0 obj\n<< /Length 5 >>\nstream\nabcde\nendstream\n${SCRIPT}\nendstream\nendobj\n` }] })],
  ['a stream whose /Length runs past its endstream into the next object, a script action', () => cvDoc({ top: [{ raw: `11 0 obj\n<< /Length 90 >>\nstream\nabcde\nendstream\nendobj\n12 0 obj\n${SCRIPT}\nendobj\n` }] })],
  ['a stream whose /Length runs past its endstream over a bare /JavaScript name (the data ends at the first endstream)', () => cvDoc({ top: [{ raw: `11 0 obj\n<< /Length 60 >>\nstream\nabcde\nendstream\nendobj\n% /JavaScript /OpenAction\n${'%'.repeat(40)}\n` }] })],
  // Saved before NH-446.3, refused since: nothing in a PDF may be packed, whatever it holds.
  ['an ordinary PDF with an object stream holding the catalog and /OpenAction [3 0 R /Fit]', () => packedDoc({ catalog: '/OpenAction [3 0 R /Fit]' })],
  ['an ordinary object stream with /Filter [/FlateDecode] and /DecodeParms << /Predictor 1 >>', () => packedDoc({ stm: { filter: '[/FlateDecode]', extra: '/DecodeParms << /Predictor 1 >>', pack: flate(1) } })],
  ['an ordinary object stream written with no filter at all', () => packedDoc({ stm: { filter: null } })],
  ['ordinary object streams that unpack to 15,000,000 bytes together', () => packedDoc({ stms: [{ n: 30, objs: [filler(31, 7_500_000)] }, { n: 32, objs: [filler(33, 7_500_000)] }] })],
  ['/URI links and an /AcroForm with no scripts, packed in an object stream', () => packedDoc({ catalog: '/AcroForm << /Fields [12 0 R] >>', page: '/Annots [11 0 R 12 0 R]', inStm: [URI_LINK, FORM_FIELD] })],
  ['/GoToR and /AA, packed in an object stream', () => packedDoc({ catalog: '/AA << /WC 11 0 R >>', inStm: [GO_TO_R] })],
  ['F-1: object 5, a script action, written inside stream 4\'s data and named by the table and /OpenAction 5 0 R', () => hiddenObject()],
  ['F-1: the same, with the header written 5 0 %c, a newline, obj', () => hiddenObject('5 0 %c\nobj')],
  ['F-1: the same, with the header written 5\\0 0 obj (NUL and a form feed for white space)', () => hiddenObject('5\x000\x0cobj')],
  ['F-2: /Title (x >> stream, a newline) then /OpenAction << /S /JavaScript >> and a later (endstream) in the same dictionary', () => cvDoc({ top: [{ raw: `11 0 obj\n<< /Title (x >> stream\n) /OpenAction << /S /JavaScript /JS (app.alert\\(1\\)) >> /Subject (endstream) >>\nendobj\n` }] })],
  ['F-2: an escaped bracket: /Title (a \\) >> stream, a newline) then the script and a later (endstream) in the same dictionary', () => cvDoc({ top: [{ raw: `11 0 obj\n<< /Title (a \\) >> stream\n) /OpenAction << /S /JavaScript /JS (a) >> /Subject (endstream) >>\nendobj\n` }] })],
  ['F-2: nested brackets: /Title (a (b) >> stream, a newline) then the script and a later (endstream) in the same dictionary', () => cvDoc({ top: [{ raw: `11 0 obj\n<< /Title (a (b) >> stream\n) /OpenAction << /S /JavaScript /JS (a) >> /Subject (endstream) >>\nendobj\n` }] })],
  ['F-2: a comment holding >> stream before the real end of the dictionary', () => cvDoc({ top: [{ raw: `11 0 obj\n<< /Title (x) % >> stream\n/OpenAction << /S /JavaScript /JS (a) >> /Subject (endstream) >>\nendobj\n` }] })],
  ['F-3: an object stream with /F /ASCIIHexDecode and no /Filter, /JS written as hex inside', () => packedDoc({ catalog: '/OpenAction 11 0 R', inStm: [{ n: 11, text: SCRIPT }], stm: { filter: null, extra: '/F /ASCIIHexDecode', pack: hexOf } })],
  ['F-3: an object stream with /DP << /Predictor 12 >> (nothing refused inside)', () => packedDoc({ stm: { extra: '/DP << /Predictor 12 /Columns 5 >>' } })],
  ['F-3: an object stream filtered /Fl (nothing refused inside)', () => packedDoc({ stm: { filter: '/Fl', pack: flate(1) } })],
  ['R2-1: the round 2 hidden-encrypt proof file', () => hiddenEncrypt()],
  ['R2-2: an object stream with /DecodeParms << /Predictor 1 >> then /DecodeParms << /Predictor 12 >>', () => packedDoc({ stm: { extra: '/DecodeParms << /Predictor 1 >> /DecodeParms << /Predictor 12 /Columns 5 >>' } })],
  ['R2-1: the hidden-encrypt proof file with /Encrypt written /#45ncrypt in the hidden trailer', () => Buffer.from(hiddenEncrypt().toString('latin1').replace('/Encrypt <<', '/#45ncrypt <<'), 'latin1')],
  ['R2-2: an object stream with /DecodeParms << /Predictor 1 >> then /Decode#50arms << /Predictor 12 >> (the same key once #xx is decoded)', () => packedDoc({ stm: { extra: '/DecodeParms << /Predictor 1 >> /Decode#50arms << /Predictor 12 /Columns 5 >>' } })],
  ['F-3: an object stream with /D#50 << /Predictor 12 >> (/DP once #xx is decoded)', () => packedDoc({ stm: { extra: '/D#50 << /Predictor 12 /Columns 5 >>' } })],
  ['F-3: an object stream with /Fil#74er /ASCIIHexDecode and no /Filter, /JS written as hex inside', () => packedDoc({ catalog: '/OpenAction 11 0 R', inStm: [{ n: 11, text: SCRIPT }], stm: { filter: null, extra: '/Fil#74er /ASCIIHexDecode', pack: hexOf } })],
  ['F-2: a bare stream word inside an array (not after an object header and a dictionary), then a link whose action is /JavaScript', () => cvDoc({ page: '/Annots 11 0 R', top: [{ n: 11, text: `[ 1 stream\n<< /Type /Annot /Subtype /Link /Rect [0 0 9 9] /A ${SCRIPT} >>\nendstream ]` }] })],
];

/** The 4 MB photo whose raw bytes hold /JS) and /EF  (F-new: stream data is not read for names). */
function photoWithNames(): Buffer {
  const b = noise(4 * MB, 31);
  L('/JS)').copy(b, 1_000_003); L('/EF ').copy(b, 3_000_017); L('/JavaScript ').copy(b, 2_000_011);
  return b;
}
/** AC-3: every PDF that must save. */
export const GOOD_PDF: [string, () => Buffer][] = [
  ['an ordinary plain PDF with /OpenAction [3 0 R /Fit]', () => cvDoc({ catalog: '/OpenAction [3 0 R /Fit]' })],
  ['a 4 MB PDF whose photo holds the bytes /JS), /EF  and /JavaScript in its data', () => cvDoc({ image: photoWithNames() })],
  ['a font stream (Flate) whose unpacked bytes hold /JavaScript and /EF', () => cvDoc({ font: L(`${'\x00\x01'.repeat(3000)} /JavaScript /EF << /S /JavaScript >> ${'\x02\x03'.repeat(3000)}`) })],
  ['/URI links and an /AcroForm with no scripts', () => cvDoc({ catalog: '/AcroForm << /Fields [12 0 R] /NeedAppearances true >>', page: '/Annots [11 0 R 12 0 R]', top: [URI_LINK, FORM_FIELD] })],
  ['%%EOF followed by spaces and newlines', () => cvDoc({ after: '   \r\n  \n' })],
  ['/GoToR and /AA, still allowed', () => cvDoc({ catalog: '/AA << /WC 11 0 R >>', top: [GO_TO_R] })],
  ['the word stream inside a string', () => cvDoc({ top: [{ n: 11, text: '<< /Subject (a stream of work) >>' }, { n: 12, text: '<< /Keywords (stream endstream) >>' }] })],
];

// ================================================================================================ Word

const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
/** One ZIP entry. Text parts are packed with deflate unless `method` is 0. `declared` lies about the unpacked size; `localName` and `localMethod` make the local header say something else than the directory. */
export type WPart = { name: string; text?: string; data?: Buffer; raw?: Buffer; method?: number; declared?: number; localName?: string; localMethod?: number };

export const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const T = {
  main: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  rels: 'application/vnd.openxmlformats-package.relationships+xml',
  rel: (end: string) => `${REL}/${end}`,
};
/** A paragraph of plain text. */
export const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
/** A field as Word writes it: begin, the code in `instr` runs (one per piece), separate, the shown result, end. */
export const fld = (pieces: string[], result = 'x', o: { separate?: boolean; end?: boolean; instr?: string } = {}) =>
  `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r>${pieces.map((x) => `<w:r><w:${o.instr ?? 'instrText'} xml:space="preserve">${x}</w:${o.instr ?? 'instrText'}></w:r>`).join('')}${o.separate === false ? '' : `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${result}</w:t></w:r>`}${o.end === false ? '' : '<w:r><w:fldChar w:fldCharType="end"/></w:r>'}</w:p>`;
/** Field runs without the paragraph, to build nested fields: b = begin, c(code), s = separate, e = end. */
export const F = {
  b: '<w:r><w:fldChar w:fldCharType="begin"/></w:r>', s: '<w:r><w:fldChar w:fldCharType="separate"/></w:r>', e: '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  c: (x: string) => `<w:r><w:instrText xml:space="preserve">${x}</w:instrText></w:r>`, t: (x: string) => `<w:r><w:t>${x}</w:t></w:r>`,
};
export const simple = (instr: string, shown = 'x') => `<w:p><w:fldSimple w:instr="${instr}"><w:r><w:t>${shown}</w:t></w:r></w:fldSimple></w:p>`;
/** A whole document.xml (or header, footer, note) around `body`. */
export const doc = (body: string, root = 'document') => {
  const inside = root === 'document' ? `<w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body>` : root === 'footnotes' ? `<w:footnote w:id="1">${body}</w:footnote>` : body;
  return `${DECL}<w:${root} ${NS}>${inside}</w:${root}>`;
};
export const rels = (items: string[]) => `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`;
export const rel = (id: string, type: string, target: string, mode?: string) => `<Relationship Id="${id}" Type="${T.rel(type)}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`;
export const types = (more: string[] = [], defaults: string[] = []) =>
  `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="${T.rels}"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${defaults.join('')}<Override PartName="/word/document.xml" ContentType="${T.main}"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${more.join('')}</Types>`;

const BODY = [
  p('Ayanda Zulu'), p('Curriculum vitae'), p('Shift baker, Sunbird Bakery, Durban, 2019 to 2026. Ran the early bread line for a team of six.'),
  p('Assistant baker, Harbour Breads, 2016 to 2019.'), p('Food safety certificate, 2018. Forklift licence, 2020.'),
  p('References on request.'),
].join('');
/** The parts of an ordinary .docx, by name. Change one with `change` in `docxOf`. */
export const ORDINARY: Record<string, string> = {
  '[Content_Types].xml': types(),
  '_rels/.rels': rels([rel('rId1', 'officeDocument', 'word/document.xml'), `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`]),
  'word/document.xml': doc(BODY),
  'word/_rels/document.xml.rels': rels([rel('rId1', 'styles', 'styles.xml'), rel('rId2', 'settings', 'settings.xml'), rel('rId3', 'image', 'media/image1.png')]),
  'word/styles.xml': `${DECL}<w:styles ${NS}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
  'word/settings.xml': `${DECL}<w:settings ${NS}><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/></w:settings>`,
  'docProps/core.xml': `${DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Curriculum vitae</dc:title></cp:coreProperties>`,
};
/**
 * A .docx: the ordinary parts (with `change` swapped in by name; an empty string leaves that part out), a 120 KB photo (stored), and
 * `extra`. XML parts are packed with real deflate. The directory and every local header agree unless a part says otherwise. The content types
 * and the document's links go with the parts in the file, unless `change` writes them.
 */
export function docxOf(extra: WPart[] = [], change: Record<string, string> = {}): Buffer {
  const names = Object.keys(ORDINARY);
  const all = [...names.filter((n) => change[n] !== ''), 'word/media/image1.png', ...extra.map((x) => x.name)];
  const own: Record<string, string> = extra.length === 0 ? ORDINARY : { ...ORDINARY, '[Content_Types].xml': contentTypes(all), 'word/_rels/document.xml.rels': rels(linksTo(all)) };
  const parts: WPart[] = [
    ...names.filter((n) => change[n] !== '').map((n) => ({ name: n, text: change[n] ?? own[n]! })),
    { name: 'word/media/image1.png', data: noise(120 * KB, 3), method: 0 },
    ...extra,
  ];
  const locals: Buffer[] = []; const directory: Buffer[] = []; let at = 0;
  for (const x of parts) {
    const plain = x.data ?? Buffer.from(x.text ?? '', 'utf8');
    const method = x.method ?? 8;
    const packedData = x.raw ?? (method === 8 ? deflateRawSync(plain) : plain);
    const full = x.declared ?? plain.length;
    const fields = (m: number) => [u16(20), u16(0), u16(m), u16(0), u16(0x21), u32(crc32(plain)), u32(packedData.length), u32(full)];
    const name = Buffer.from(x.name, 'utf8'); const lname = Buffer.from(x.localName ?? x.name, 'utf8');
    const local = Buffer.concat([u32(0x04034b50), ...fields(x.localMethod ?? method), u16(lname.length), u16(0), lname, packedData]);
    directory.push(Buffer.concat([u32(0x02014b50), u16(20), ...fields(method), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(at), name]));
    locals.push(local); at += local.length;
  }
  const cd = Buffer.concat(directory);
  return Buffer.concat([...locals, cd, u32(0x06054b50), u16(0), u16(0), u16(parts.length), u16(parts.length), u32(cd.length), u32(at), u16(0)]);
}
/** document.xml with `body` after the ordinary text. */
const withBody = (body: string) => ({ 'word/document.xml': doc(BODY + body) });
const docRels = (...more: string[]) => ({ 'word/_rels/document.xml.rels': rels([rel('rId1', 'styles', 'styles.xml'), rel('rId2', 'settings', 'settings.xml'), rel('rId3', 'image', 'media/image1.png'), ...more]) });
const DDEAUTO = ' DDEAUTO c:\\\\windows\\\\system32\\\\cmd.exe "/k calc" ';
const utf16 = (text: string, bom: 'le' | 'be' = 'le') => {
  const le = Buffer.from(text, 'utf16le');
  if (bom === 'le') return Buffer.concat([Buffer.from([0xff, 0xfe]), le]);
  const be = Buffer.from(le); be.swap16(); return Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
};
/** `n` extra XML parts of `each` bytes (under 1 MiB, so the old 100-times gate does not decide), with no field. */
const bulk = (n: number, each: number): WPart[] => Array.from({ length: n }, (_x, i) => {
  const open = `${DECL}<w:ftr ${NS}><w:p><w:r><w:t>`; const close = '</w:t></w:r></w:p></w:ftr>';
  return { name: `word/footer${i + 1}.xml`, text: open + 'b'.repeat(each - open.length - close.length) + close };
});
const mainAt = (name: string, typesMore: string[], defaults: string[] = []): Record<string, string> => ({
  '_rels/.rels': rels([rel('rId1', 'officeDocument', name)]),
  '[Content_Types].xml': types(typesMore, defaults),
});

/** AC-4: every .docx that must be refused. */
export const BAD_WORD: [string, () => Buffer][] = [
  // Saved before NH-446.3, refused since: only the plain field codes are accepted, and only UTF-8.
  ['an INCLUDEPICTURE "https://..." field', () => docxOf([], withBody(fld([' INCLUDEPICTURE "https://img.example/photo.png" '], 'photo')))],
  ['an INCLUDEPICTURE "https://..." \\* MERGEFORMATINET field', () => docxOf([], withBody(fld([' INCLUDEPICTURE "https://img.example/logo.png" \\* MERGEFORMATINET '], 'logo')))],
  ['a table of contents (TOC in a w:fldSimple)', () => docxOf([], withBody(simple(' TOC \\o &quot;1-3&quot; ')))],
  ['a REF field in the footnotes', () => docxOf([{ name: 'word/footnotes.xml', text: doc(fld([' REF _Ref1 \\h '], 'a'), 'footnotes') }])],
  ['a nested field: { IF { PAGE } = 1 "first" "next" }', () => docxOf([], withBody(`<w:p>${F.b}${F.c(' IF ')}${F.b}${F.c(' PAGE ')}${F.s}${F.t('1')}${F.e}${F.c(' = 1 "first" "next" ')}${F.s}${F.t('first')}${F.e}</w:p>`))],
  ['a UTF-16 customXml/item1.xml with no fields', () => docxOf([{ name: 'customXml/item1.xml', data: utf16('<?xml version="1.0" encoding="UTF-16" standalone="no"?><b:Sources xmlns:b="http://schemas.openxmlformats.org/officeDocument/2006/bibliography" SelectedStyle="/APA.XSL"></b:Sources>') }])],
  ['word/_rels/settings.xml.rels with an attachedTemplate relationship, TargetMode External', () => docxOf([{ name: 'word/_rels/settings.xml.rels', text: rels([rel('rId1', 'attachedTemplate', 'https://templates.example/cv.dotm', 'External')]) }])],
  ['an external image relationship', () => docxOf([], docRels(rel('rId9', 'image', 'https://img.example/a.png', 'External')))],
  ['an external frame relationship, TargetMode " External " with spaces', () => docxOf([], docRels(rel('rId9', 'frame', 'https://frame.example/a.html', ' External ')))],
  ['an external image, TargetMode external in lower case, written in single quotes before Type', () => docxOf([], docRels(`<Relationship TargetMode='external' Id='rId9' Target='https://x.example/a.png' Type='${T.rel('image')}'/>`))],
  ...['aFChunk', 'attachedTemplate', 'oleObject', 'package', 'control', 'subDocument', 'vbaProject'].map((t): [string, () => Buffer] => [`an internal ${t} relationship`, () => docxOf([], docRels(rel('rId9', t, `parts/${t}1.bin`)))]),
  ['an internal OLEOBJECT relationship (Type in another case)', () => docxOf([], docRels(rel('rId9', 'OLEOBJECT', 'parts/x.bin')))],
  ['a DDEAUTO field in document.xml split over three w:instrText runs', () => docxOf([], withBody(fld([' DD', 'EAU', 'TO c:\\\\windows\\\\system32\\\\cmd.exe "/k calc" '])))],
  ['&#68;DE in a w:fldSimple instr', () => docxOf([], withBody(simple('&#68;DE excel &quot;a&quot; &quot;b&quot;')))],
  ['INCLUDETEXT in word/header1.xml', () => docxOf([{ name: 'word/header1.xml', text: doc(fld([' INCLUDETEXT "https://x.example/a.docx" ']), 'hdr') }])],
  ['[Content_Types].xml naming macroEnabled', () => docxOf([], { '[Content_Types].xml': types().replace(T.main, 'application/vnd.ms-word.document.macroEnabled.main+xml') })],
  ['[Content_Types].xml naming vbaProject', () => docxOf([], { '[Content_Types].xml': types(['<Override PartName="/word/vbaproject.bin" ContentType="application/vnd.ms-office.vbaProject"/>']) })],
  ['document.xml deflate that will not unpack', () => docxOf([{ name: 'word/document.xml', raw: noise(900, 41), declared: 4000 }], { 'word/document.xml': '' })],
  ['a part that unpacks past its declared size', () => docxOf([{ name: 'word/document.xml', text: doc(BODY), declared: doc(BODY).length - 10 }], { 'word/document.xml': '' })],
  ['two word/document.xml entries, one in upper case', () => docxOf([{ name: 'WORD/DOCUMENT.XML', text: doc(BODY) }])],
  ['a local header that names another part', () => docxOf([{ name: 'word/document.xml', text: doc(BODY), localName: 'word/documenx.xml' }], { 'word/document.xml': '' })],
  ['a local header with another method than the directory', () => docxOf([{ name: 'word/styles.xml', text: ORDINARY['word/styles.xml'], localMethod: 0 }], { 'word/styles.xml': '' })],
  ['field parts over 16 MB together (17 parts of 1,040,000 bytes)', () => docxOf(bulk(17, 1_040_000))],
  ['F-4: a harmless word/document.xml, the real main part at x/main.xml (named in _rels/.rels, main content type) with a DDEAUTO field', () => docxOf([{ name: 'x/main.xml', text: doc(fld([DDEAUTO])) }], mainAt('x/main.xml', [`<Override PartName="/x/main.xml" ContentType="${T.main}"/>`]))],
  ['F-4: the main part at x/main.dat, given the main type by an Override', () => docxOf([{ name: 'x/main.dat', text: doc(fld([DDEAUTO])) }], mainAt('x/main.dat', [`<Override PartName="/X/MAIN.DAT" ContentType="${T.main}"/>`]))],
  ['F-4: the main part at x/main.dat, given the main type by a Default for .dat', () => docxOf([{ name: 'x/main.dat', text: doc(fld([DDEAUTO])) }], mainAt('x/main.dat', [], [`<Default Extension="DAT" ContentType="${T.main}"/>`]))],
  ['F-5 (a): x:instrText (another prefix) with DDEAUTO', () => docxOf([], { 'word/document.xml': `${DECL}<x:document xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><x:body><x:p><x:r><x:fldChar x:fldCharType="begin"/></x:r><x:r><x:instrText>${DDEAUTO}</x:instrText></x:r><x:r><x:fldChar x:fldCharType="end"/></x:r></x:p></x:body></x:document>` })],
  ['F-5 (a): instrText with no prefix and a default namespace', () => docxOf([], { 'word/document.xml': `${DECL}<document xmlns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><body><p><r><fldChar fldCharType="begin"/></r><r><instrText>${DDEAUTO}</instrText></r><r><fldChar fldCharType="end"/></r></p></body></document>` })],
  ['F-5 (b): TargetMode="&#69;xternal" on an r:Relationship of type attachedTemplate', () => docxOf([{ name: 'word/_rels/settings.xml.rels', text: `${DECL}<r:Relationships xmlns:r="http://schemas.openxmlformats.org/package/2006/relationships"><r:Relationship Id="rId1" Type="${T.rel('attachedTemplate')}" Target="https://t.example/a.dotm" TargetMode="&#69;xternal"/></r:Relationships>` }])],
  ['F-5 (b): an external image whose Type ends in &#x69;mage', () => docxOf([], docRels(`<Relationship Id="rId9" Type="${REL}/&#x69;mage" Target="https://img.example/a.png" TargetMode="External"/>`))],
  ['F-5 (c): DD<!-- -->EAUTO in one instrText', () => docxOf([], withBody(fld([' DD<!-- -->EAUTO c:\\\\a.exe '])))],
  ['F-5 (c): DD<!-- a > b -->EAUTO (a > inside the comment)', () => docxOf([], withBody(fld([' DD<!-- a > b -->EAUTO c:\\\\a.exe '])))],
  ['F-5 (d): a part holding <!DOCTYPE', () => docxOf([], { 'word/document.xml': doc(BODY).replace('?>\r\n', '?>\r\n<!DOCTYPE w:document>') })],
  ['F-5 (d): a part holding <!ENTITY', () => docxOf([], { 'word/styles.xml': ORDINARY['word/styles.xml']!.replace('?>\r\n', '?>\r\n<!DOCTYPE s [<!ENTITY a "DDE">]>') })],
  ['F-5 (d): a part holding <![CDATA[', () => docxOf([], withBody(`<w:p><w:r><w:t><![CDATA[x]]></w:t></w:r></w:p>`))],
  ['F-5 (e): a part declaring encoding ISO-8859-1', () => docxOf([], { 'word/styles.xml': ORDINARY['word/styles.xml']!.replace('encoding="UTF-8"', 'encoding="ISO-8859-1"') })],
  ['F-5 (e): a UTF-16 mark with a UTF-8 declaration', () => docxOf([{ name: 'customXml/item1.xml', data: utf16('<?xml version="1.0" encoding="UTF-8"?><b:Sources xmlns:b="urn:x"/>') }])],
  ['F-5 (e): a UTF-16 document.xml holding DDEAUTO', () => docxOf([{ name: 'word/document.xml', data: utf16(doc(BODY + fld([DDEAUTO])).replace('UTF-8', 'UTF-16')) }], { 'word/document.xml': '' })],
  ['F-5 (e): a UTF-16 (big-endian) document.xml holding DDEAUTO, no encoding declared', () => docxOf([{ name: 'word/document.xml', data: utf16(doc(BODY + fld([DDEAUTO])).replace(' encoding="UTF-8"', ''), 'be') }], { 'word/document.xml': '' })],
  ['F-6: DDEAUTO nested inside an IF field', () => docxOf([], withBody(`<w:p>${F.b}${F.c(' IF 1 = 1 "')}${F.b}${F.c(DDEAUTO)}${F.s}${F.t('x')}${F.e}${F.c('" "" ')}${F.s}${F.t('x')}${F.e}</w:p>`))],
  ['F-6: a DDEAUTO field with no separate', () => docxOf([], withBody(fld([DDEAUTO], 'x', { separate: false })))],
  ['F-6: a field whose code starts with a nested field', () => docxOf([], withBody(`<w:p>${F.b}${F.b}${F.c(' QUOTE "DDEAUTO" ')}${F.s}${F.t('DDEAUTO')}${F.e}${F.c(' c:\\\\a.exe ')}${F.s}${F.t('x')}${F.e}</w:p>`))],
  ['R2-3: an Override PartName /x/m%61in.dat giving the main type', () => docxOf([{ name: 'x/main.dat', text: doc(fld([DDEAUTO])) }], mainAt('/x/main.dat', ['<Override PartName="/x/m%61in.dat" ContentType="' + T.main + '"/>']))],
  ['R2-3: a part name holding % in the zip directory', () => docxOf([{ name: 'word/foot%6Eotes.xml', text: doc(p('Note.'), 'footnotes') }])],
  ['R2-3: DD<?x?>EAUTO', () => docxOf([], withBody(fld([' DD<?x?>EAUTO c:\\\\a.exe '])))],
  ['R2-3: DD<?x a>b?>EAUTO (a > inside the processing instruction)', () => docxOf([], withBody(fld([' DD<?x a>b?>EAUTO c:\\\\a.exe '])))],
  ['R2-4: { D{ QUOTE "DE" }AUTO } (a nested field inside the first word)', () => docxOf([], withBody(`<w:p>${F.b}${F.c(' D')}${F.b}${F.c(' QUOTE "DE" ')}${F.s}${F.t('DE')}${F.e}${F.c('AUTO c:\\\\a.exe ')}${F.s}${F.t('x')}${F.e}</w:p>`))],
  ['R2-4: an INCLUDEPICTURE whose target is a nested field', () => docxOf([], withBody(`<w:p>${F.b}${F.c(' INCLUDEPICTURE "')}${F.b}${F.c(' QUOTE "https://img.example/a.png" ')}${F.s}${F.t('https://img.example/a.png')}${F.e}${F.c('" \\d ')}${F.s}${F.t('x')}${F.e}</w:p>`))],
  ['R2-4: an INCLUDE field', () => docxOf([], withBody(fld([' INCLUDE "c:\\\\a.docx" '])))],
  ['R2-4: a begin with no end in the part', () => docxOf([], withBody(fld([' PAGE '], '1', { end: false })))],
  ['R2-4: a separate with no open field', () => docxOf([], withBody(`<w:p>${F.s}${F.t('x')}</w:p>`))],
  ['R2-4: an end with no open field', () => docxOf([], withBody(`<w:p>${F.t('x')}${F.e}</w:p>`))],
  ['S-5: INCLUDEPICTURE "\\\\server\\share\\a.png"', () => docxOf([], withBody(fld([' INCLUDEPICTURE "\\\\server\\share\\a.png" \\d '])))],
  ['S-5: INCLUDEPICTURE "//server/share/a.png"', () => docxOf([], withBody(fld([' INCLUDEPICTURE "//server/share/a.png" '])))],
  ['S-5: INCLUDEPICTURE "FILE:///c:/a.png"', () => docxOf([], withBody(fld([' INCLUDEPICTURE "FILE:///c:/a.png" '])))],
  ['S-5: INCLUDEPICTURE \\\\server\\a.png with no quotes', () => docxOf([], withBody(fld([' INCLUDEPICTURE \\\\server\\a.png '])))],
  ...['DDE', 'LINK', 'DATABASE', 'IMPORT', 'includetext'].map((w): [string, () => Buffer] => [`a ${w} field`, () => docxOf([], withBody(fld([` ${w} Excel.Sheet.8 "c:\\\\a.xls" "Sheet1!R1C1" `])))]),
];
/** AC-4: every .docx that must save. */
export const GOOD_WORD: [string, () => Buffer][] = [
  ['an ordinary .docx with two external hyperlinks, HYPERLINK and PAGE fields, real deflate parts', () => docxOf([], {
    ...docRels(rel('rId10', 'hyperlink', 'https://portfolio.example/ayanda', 'External'), rel('rId11', 'hyperlink', 'mailto:ayanda.zulu@mail.example', 'External')),
    ...withBody(fld([' HYPERLINK "https://portfolio.example/ayanda" '], 'portfolio') + fld([' PAGE '], '1') + simple(' NUMPAGES ')),
  })],
  ['the word DDE and DDEAUTO in body text, not in a field', () => docxOf([], withBody(p('Skills: DDE links, DDEAUTO, INCLUDETEXT and LINK in old Excel sheets.')))],
  ['entities in ordinary text and a UTF-8 byte order mark', () => docxOf([{ name: 'word/document.xml', data: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(doc(BODY + p('Salt &amp; pepper &lt;bread&gt; &#8211; &#x2014; &quot;fresh&quot;')), 'utf8')]) }], { 'word/document.xml': '' })],
  ['an internal image relationship with TargetMode="Internal"', () => docxOf([], docRels(rel('rId9', 'image', 'media/image1.png', 'Internal')))],
  ['parts of 15,000,000 bytes together (15 footers of 1,000,000 bytes)', () => docxOf(bulk(15, 1_000_000))],
  ['a header with no XML declaration and footnotes, both with ordinary fields', () => docxOf([{ name: 'word/header1.xml', text: doc(fld([' PAGE '], '1') + fld([' NUMPAGES '], '2'), 'hdr').replace(DECL, '') }, { name: 'word/footnotes.xml', text: doc(fld([' PAGE '], '1'), 'footnotes') }])],
];
