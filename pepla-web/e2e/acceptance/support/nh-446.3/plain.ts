import { crc32, deflateRawSync } from 'node:zlib';

/**
 * NH-446.3 (child lock on nh-446.2): makers of plain files, byte by byte. `plainPdf` writes a PDF the way the ordinary exporters do: objects
 * one after another, one cross-reference table that gives each object's real place, one trailer, one ending. `zipOf` writes a ZIP the way Word
 * does: parts back to back, then the directory. Each option breaks one named thing and leaves the rest right. `partType`, `contentTypes` and
 * `linksTo` write the content types and links that go with a list of part names. Data only: this file judges nothing, and it imports no other
 * support file, so nh-321, nh-442 and nh-446 can use it too. All content is invented.
 */
export const L = (s: string) => Buffer.from(s, 'latin1');
export const KB = 1024;
export const MB = 1024 * 1024;

// ================================================================================================ PDF

/** How one object is written around its value. Everything left out is ordinary. */
type Around = {
  /** The header. Default `<n> 0 obj`. */ header?: string;
  /** Between the header and the value. Default a line break. */ gap?: string;
  /** Bytes just before the header (after the object before it). */ before?: string;
  /** What closes the object. Default a line break, `endobj`, a line break. */ close?: string;
};
export type PObj =
  | ({ n: number; text: string } & Around)
  | ({ n: number; dict: string; data: Buffer; /** Between the dictionary and the data. Default a line break, `stream`, a line break. */ word?: string; /** After the data. Default a line break and `endstream`. */ endData?: string } & Around)
  /** Bytes written exactly as given. A line in them that is an object header (`12 0 obj`) gets a row in the table. */
  | { raw: string | Buffer };
export type Row = { n: number; at: number; use: 'n' | 'f' };
export type PdfOptions = {
  /** The version line and the comment line. */ head?: string;
  objs: PObj[];
  /** The line break used everywhere. */ eol?: string;
  /** Changes the rows of the table; the row for object 0 is not among them. */ rows?: (rows: Row[]) => Row[];
  /** Writes the table itself from its rows. */ table?: (rows: Row[], eol: string) => string;
  /** The whole trailer dictionary, given /Size. */ trailer?: (size: number) => string;
  /** The number after startxref, given the table's real place. */ startxref?: (at: number) => number | string;
  /** Everything after that number. Default a line break, %%EOF, a line break. */ end?: string | ((tableAt: number) => string);
};
export const HEAD = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n';
export const row = (r: Row, eol = '\n') => `${String(r.at).padStart(10, '0')} ${r.use === 'n' ? '00000' : '65535'} ${r.use}${eol === '\r\n' ? eol : ` ${eol}`}`;
export const TABLE = (rows: Row[], eol = '\n') => `xref${eol}0 ${rows.length + 1}${eol}${row({ n: 0, at: 0, use: 'f' }, eol)}${rows.map((r) => row(r, eol)).join('')}`;
/** `/Length` of the data is added to a stream dictionary unless the case writes its own. */
const withLength = (dict: string, n: number) => (/\/Length(?![A-Za-z0-9])/.test(dict) ? dict : dict.replace(/>>\s*$/, `/Length ${n} >>`));

/** A PDF with one table that gives every object's real place, one trailer (`/Root 1 0 R`) and one ending. */
export function plainPdf(o: PdfOptions): Buffer {
  const nl = o.eol ?? '\n';
  const parts: Buffer[] = []; let at = 0;
  const put = (b: Buffer | string) => { const x = typeof b === 'string' ? L(b) : b; parts.push(x); at += x.length; };
  const place = new Map<number, number>();
  put(o.head ?? HEAD);
  for (const x of o.objs) {
    if ('raw' in x) {
      if (typeof x.raw === 'string' && x.raw.length < 100 * KB) for (const m of x.raw.matchAll(/(?<=^|\n)(\d+) 0 obj(?=\n)/g)) if (!place.has(Number(m[1]))) place.set(Number(m[1]), at + m.index);
      put(x.raw);
      continue;
    }
    put(x.before ?? '');
    place.set(x.n, at);
    put(`${x.header ?? `${x.n} 0 obj`}${x.gap ?? nl}`);
    if ('data' in x) { put(`${withLength(x.dict, x.data.length)}${x.word ?? `${nl}stream${nl}`}`); put(x.data); put(x.endData ?? `${nl}endstream`); } else put(x.text);
    put(x.close ?? `${nl}endobj${nl}`);
  }
  const last = Math.max(0, ...place.keys());
  let rows: Row[] = Array.from({ length: last }, (_x, i) => (place.has(i + 1) ? { n: i + 1, at: place.get(i + 1)!, use: 'n' } : { n: i + 1, at: 0, use: 'f' }));
  if (o.rows) rows = o.rows(rows);
  const tableAt = at;
  put((o.table ?? TABLE)(rows, nl));
  put(`trailer${nl}${(o.trailer ?? ((size) => `<< /Size ${size} /Root 1 0 R >>`))(rows.length + 1)}${nl}startxref${nl}${(o.startxref ?? ((n) => n))(tableAt)}`);
  put(typeof o.end === 'function' ? o.end(tableAt) : o.end ?? `${nl}%%EOF${nl}`);
  return Buffer.concat(parts);
}

/**
 * A small plain CV of exactly `size` bytes (at least about 800): catalog, pages, page, page text, font, and `objs` after them. A plain stream
 * (object `padAt`) is filled to reach the size, a last line break or two evens out the count. `fill` is the padding letter, so two files of the
 * same size can hold different bytes.
 */
export function sizedPdf(size: number, o: { objs?: PObj[]; /** Objects after the padding. */ last?: PObj[]; fill?: string; padAt?: number } & Omit<PdfOptions, 'objs'> = {}): Buffer {
  const { objs = [], last = [], fill = 'c', padAt = 90, ...rest } = o;
  const make = (n: number) => plainPdf({ ...rest, objs: [...basic(`BT /F1 12 Tf 72 770 Td (Ayanda Zulu ${fill}) Tj ET`), ...objs, { n: padAt, dict: '<< >>', data: L(fill.repeat(Math.max(0, n))) }, ...last] });
  let n = size - make(0).length;
  if (n < 0) throw new Error(`a plain PDF of ${size} bytes is too small; the least is ${make(0).length}`);
  while (n > 0 && make(n).length > size) n--;
  const b = make(n);
  return b.length < size ? Buffer.concat([b, L('\n'.repeat(size - b.length))]) : b;
}
/** Objects 1 to 5 of a one-page CV: catalog, pages, page, page text (no filter), font. */
export const basic = (text: string, o: { catalog?: string; page?: string } = {}): PObj[] => [
  { n: 1, text: `<< /Type /Catalog /Pages 2 0 R${o.catalog ? ` ${o.catalog}` : ''} >>` },
  { n: 2, text: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
  { n: 3, text: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R${o.page ? ` ${o.page}` : ''} >>` },
  { n: 4, dict: '<< >>', data: L(text) },
  { n: 5, text: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
];

// ================================================================================================ Word

const OD = 'application/vnd.openxmlformats-officedocument.';
const OP = 'application/vnd.openxmlformats-package.';
export const RELS_TYPE = `${OP}relationships+xml`;
export const wordType = (name: string) => `${OD}wordprocessingml.${name}+xml`;
/** The endings that get their type from a `Default` here. Every other part gets an `Override`. */
export const DEFAULT_TYPES: Record<string, string> = { rels: RELS_TYPE, xml: 'application/xml', png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', odttf: `${OD}obfuscatedFont`, bin: `${OD}wordprocessingml.printerSettings` };
/** The type a file from Word gives a part (the ones this card's test files use). A name Word does not write gets none. */
export function partType(name: string): string | undefined {
  const m = /^word\/(document|styles|settings|webSettings|fontTable|numbering|footnotes|endnotes|comments|commentsExtended|commentsIds|header|footer)\d*\.xml$/.exec(name);
  if (m) return wordType(m[1] === 'document' ? 'document.main' : m[1]!);
  if (name === 'word/stylesWithEffects.xml') return 'application/vnd.ms-word.stylesWithEffects+xml';
  if (name === 'docProps/core.xml') return `${OP}core-properties+xml`;
  if (name === 'docProps/app.xml') return `${OD}extended-properties+xml`;
  if (name === 'docProps/custom.xml') return `${OD}custom-properties+xml`;
  if (/^word\/theme\/theme\d+\.xml$/.test(name)) return `${OD}theme+xml`;
  if (/^customXml\/itemProps\d+\.xml$/.test(name)) return `${OD}customXmlProperties+xml`;
  return undefined;
}
export const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
export const override = (name: string, type: string) => `<Override PartName="/${name}" ContentType="${type}"/>`;
export const byDefault = (ending: string, type: string) => `<Default Extension="${ending}" ContentType="${type}"/>`;
/** `[Content_Types].xml` for these parts: a `Default` for each ending used, an `Override` for each part with a type of its own. */
export function contentTypes(names: string[], more: string[] = []): string {
  const endings = [...new Set(['rels', 'xml', ...names.map((n) => n.slice(n.lastIndexOf('.') + 1))])].filter((e) => DEFAULT_TYPES[e]);
  const own = names.filter((n) => partType(n));
  return `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${endings.map((e) => byDefault(e, DEFAULT_TYPES[e]!)).join('')}${own.map((n) => override(n, partType(n)!)).join('')}${more.join('')}</Types>`;
}
export const REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const link = (id: string, type: string, target: string, mode?: string) => `<Relationship Id="${id}" Type="${type.includes(':') ? type : `${REL_TYPE}/${type}`}" Target="${target}"${mode !== undefined ? ` TargetMode="${mode}"` : ''}/>`;
export const links = (items: string[]) => `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`;
/** The links `word/document.xml` has to the parts in this list. */
export function linksTo(names: string[]): string[] {
  return names.flatMap((n, i) => {
    const m = /^word\/(styles|stylesWithEffects|settings|webSettings|fontTable|numbering|footnotes|endnotes|comments|commentsExtended|commentsIds|header|footer)\d*\.xml$/.exec(n);
    const id = `rIdA${i}`;
    if (m) return [link(id, m[1] === 'stylesWithEffects' ? 'http://schemas.microsoft.com/office/2007/relationships/stylesWithEffects' : m[1]!, n.slice(5))];
    if (/^word\/theme\/theme\d+\.xml$/.test(n)) return [link(id, 'theme', n.slice(5))];
    if (/^word\/media\/image\d+\.\w+$/.test(n)) return [link(id, 'image', n.slice(5))];
    if (/^word\/printerSettings\//.test(n)) return [link(id, 'printerSettings', n.slice(5))];
    if (/^customXml\/item\d+\.xml$/.test(n)) return [link(id, 'customXml', `../${n}`)];
    return [];
  });
}
/** `_rels/.rels` for these parts: the main document and the document properties. */
export const mainLinks = (names: string[]) => links([
  link('rId1', 'officeDocument', 'word/document.xml'),
  ...(names.includes('docProps/core.xml') ? [link('rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')] : []),
  ...(names.includes('docProps/app.xml') ? [link('rId3', 'extended-properties', 'docProps/app.xml')] : []),
  ...(names.includes('docProps/custom.xml') ? [link('rId4', 'custom-properties', 'docProps/custom.xml')] : []),
  ...names.filter((n) => n.startsWith('docProps/thumbnail.')).map((n) => link('rId5', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail', n)),
]);
export const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
/** An ordinary, short text for a part by its name (used where a test only needs the part to be there). */
export function partText(name: string): string {
  const root: Record<string, string> = { header: 'hdr', footer: 'ftr', stylesWithEffects: 'styles', fontTable: 'fonts', commentsExtended: 'commentsEx' };
  if (name === 'docProps/core.xml') return `${DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Curriculum vitae</dc:title></cp:coreProperties>`;
  if (name === 'docProps/app.xml') return `${DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Pages>1</Pages></Properties>`;
  if (name === 'docProps/custom.xml') return `${DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"/>`;
  if (/^customXml\/itemProps/.test(name)) return `${DECL}<ds:datastoreItem ds:itemID="{4E483434-3663-4001-8001-000000000001}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"/>`;
  if (/^customXml\//.test(name)) return '<b:Sources SelectedStyle="/APA.XSL" xmlns:b="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"/>';
  if (/^word\/theme\//.test(name)) return `${DECL}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"/>`;
  const m = /^word\/([A-Za-z]+)\d*\.xml$/.exec(name);
  if (!m) return `${DECL}<x/>`;
  const p = '<w:p><w:r><w:t>Ayanda Zulu, shift baker, Sunbird Bakery</w:t></w:r></w:p>';
  const inner = m[1] === 'document' ? `<w:body>${p}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body>` : m[1] === 'header' || m[1] === 'footer' ? p : '';
  return `${DECL}<w:${root[m[1]!] ?? m[1]} ${NS}>${inner}</w:${root[m[1]!] ?? m[1]}>`;
}

export const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
export const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
/** An extra field: its id, its length and its data. */
export const extra = (id: number, data: Buffer, says = data.length) => Buffer.concat([u16(id), u16(says), data]);
export type ZPart = {
  name: string; text?: string; data?: Buffer;
  /** The packed bytes as they are, instead of packing `data`. */ raw?: Buffer;
  /** 8 (deflate) for text, 0 (stored) for `data`, unless given. */ method?: number;
  /** The unpacked size the headers say. */ declared?: number;
  /** General purpose flags, in the directory and the local header. */ flags?: number;
  localFlags?: number; localName?: string; localMethod?: number;
  /** Extra fields. */ localExtra?: Buffer; dirExtra?: Buffer;
  /** Flag bit 3: sizes 0 in the local header and a data descriptor after the data, with or without its mark. */ descriptor?: 'marked' | 'unmarked';
  /** Bytes between the part before and this one. */ before?: Buffer;
};
export type ZipOptions = { /** Bytes between the last part and the directory. */ beforeDirectory?: Buffer; /** Between the directory and the end record, given the directory's place and size and the number of parts. */ beforeEnd?: (at: number, size: number, n: number) => Buffer; /** Reorders the directory. */ order?: (d: Buffer[]) => Buffer[] };
/** A ZIP: the parts back to back from byte 0, the directory in the same order, the end record. */
export function zipOf(parts: ZPart[], o: ZipOptions = {}): Buffer {
  const out: Buffer[] = []; let dir: Buffer[] = []; let at = 0;
  const put = (...b: Buffer[]) => { for (const x of b) { out.push(x); at += x.length; } };
  for (const x of parts) {
    if (x.before) put(x.before);
    const plain = x.data ?? Buffer.from(x.text ?? '', 'utf8');
    const method = x.method ?? (x.data ? 0 : 8);
    const packed = x.raw ?? (method === 8 ? deflateRawSync(plain) : plain);
    const full = x.declared ?? plain.length; const crc = crc32(plain);
    const flags = (x.flags ?? 0) | (x.descriptor ? 8 : 0);
    const name = Buffer.from(x.name, 'utf8'); const local = Buffer.from(x.localName ?? x.name, 'utf8');
    const le = x.localExtra ?? Buffer.alloc(0); const de = x.dirExtra ?? Buffer.alloc(0);
    const start = at; const hide = !!x.descriptor;
    put(u32(0x04034b50), u16(20), u16(x.localFlags ?? flags), u16(x.localMethod ?? method), u16(0), u16(0x21), u32(hide ? 0 : crc), u32(hide ? 0 : packed.length), u32(hide ? 0 : full), u16(local.length), u16(le.length), local, le, packed);
    if (x.descriptor) put(...(x.descriptor === 'marked' ? [u32(0x08074b50)] : []), u32(crc), u32(packed.length), u32(full));
    dir.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(flags), u16(method), u16(0), u16(0x21), u32(crc), u32(packed.length), u32(full), u16(name.length), u16(de.length), u16(0), u16(0), u16(0), u32(0), u32(start), name, de]));
  }
  if (o.beforeDirectory) put(o.beforeDirectory);
  if (o.order) dir = o.order(dir);
  const cd = Buffer.concat(dir); const cdAt = at;
  put(cd);
  if (o.beforeEnd) put(o.beforeEnd(cdAt, cd.length, parts.length));
  put(u32(0x06054b50), u16(0), u16(0), u16(parts.length), u16(parts.length), u32(cd.length), u32(cdAt), u16(0));
  return Buffer.concat(out);
}
