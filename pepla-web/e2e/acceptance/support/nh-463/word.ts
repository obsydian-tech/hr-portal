import { crc32, deflateRawSync } from 'node:zlib';
import { noise } from './pdf';

/**
 * NH-463: Word files made byte by byte: an ordinary sick leave policy (every name and line is invented) as a real zip whose parts are squeezed.
 * A case swaps, adds or leaves out a part, or writes one thing in the zip differently. Data only: the rules live in nh-463-check.spec.ts.
 */
export type Part = {
  name: string; body: string | Buffer; method?: number; /** The bytes as stored, instead of the squeezed body. */ stored?: Buffer;
  /** The unpacked size both headers state. */ size?: number; flags?: number;
  /** The part's own header, where it differs from the directory. */ own?: { name?: string; method?: number; size?: number; packed?: number; flags?: number };
  /** Sizes only after the data, as a program writes that sends the file while making it. */ after?: boolean; /** Extra fields in both headers. */ extra?: Buffer;
};
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
export function zip(parts: Part[], o: { /** Also a Zip64 ending: the ordinary one points to it, or (`beside`) says everything itself. */ zip64?: boolean | 'beside'; tail?: Buffer; before?: Buffer } = {}): Buffer {
  const local: Buffer[] = [o.before ?? Buffer.alloc(0)]; const dir: Buffer[] = []; let at = local[0]!.length;
  for (const p of parts) {
    const plain = Buffer.isBuffer(p.body) ? p.body : Buffer.from(p.body, 'utf8');
    const method = p.method ?? 8; const data = p.stored ?? (method === 0 ? plain : deflateRawSync(plain));
    const size = p.size ?? plain.length; const crc = crc32(plain); const extra = p.extra ?? Buffer.alloc(0);
    const flags = (p.flags ?? 0) | (p.after ? 8 : 0);
    const name = Buffer.from(p.name, 'utf8'); const own = Buffer.from(p.own?.name ?? p.name, 'utf8');
    const mine = Buffer.concat([u32(0x04034b50), u16(20), u16(p.own?.flags ?? flags), u16(p.own?.method ?? method), u16(0), u16(0x21), u32(p.after ? 0 : crc), u32(p.after ? 0 : p.own?.packed ?? data.length), u32(p.after ? 0 : p.own?.size ?? size), u16(own.length), u16(extra.length), own, extra, data,
      ...(p.after ? [u32(0x08074b50), u32(crc), u32(data.length), u32(size)] : [])]);
    dir.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(flags), u16(method), u16(0), u16(0x21), u32(crc), u32(data.length), u32(size), u16(name.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0), u32(at), name, extra]));
    local.push(mine); at += mine.length;
  }
  const cd = Buffer.concat(dir); const n = parts.length;
  const big = o.zip64 ? Buffer.concat([u32(0x06064b50), u32(44), u32(0), u16(45), u16(45), u32(0), u32(0), u32(n), u32(0), u32(n), u32(0), u32(cd.length), u32(0), u32(at), u32(0), u32(0x07064b50), u32(0), u32(at + cd.length), u32(0), u32(1)]) : Buffer.alloc(0);
  return Buffer.concat([...local, cd, big, u32(0x06054b50), u16(0), u16(0), u16(o.zip64 === true ? 0xffff : n), u16(o.zip64 === true ? 0xffff : n), u32(cd.length), u32(o.zip64 === true ? 0xffffffff : at), u16(0), o.tail ?? Buffer.alloc(0)]);
}

// ================================================================================================ the parts

export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', `xmlns:r="${R}"`, 'xmlns:v="urn:schemas-microsoft-com:vml"', 'xmlns:o="urn:schemas-microsoft-com:office:office"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"', 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"', 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"',
].join(' ');
const W = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
export const MAIN = `${W}document.main+xml`;
export const typeOf = (kind: string) => `${W}${kind}+xml`;
export const p = (inner: string) => `<w:p>${inner}</w:p>`;
export const t = (words: string) => `<w:r><w:t xml:space="preserve">${words}</w:t></w:r>`;
export const line = (words: string) => p(t(words));
export const mark = (k: string) => `<w:r><w:fldChar w:fldCharType="${k}"/></w:r>`;
export const code = (c: string, el = 'instrText') => `<w:r><w:${el} xml:space="preserve">${c}</w:${el}></w:r>`;
/** A field as Word writes it, its code in one or more pieces. */
export const field = (codes: string | string[], shown = 'x') => `${mark('begin')}${[codes].flat().map((c) => code(c)).join('')}${mark('separate')}${t(shown)}${mark('end')}`;
export const simple = (c: string) => `<w:fldSimple w:instr="${c}">${t('x')}</w:fldSimple>`;
export const root = (kind: string, inner: string) => `${HEAD}<w:${kind} ${NS}>${inner}</w:${kind}>`;
export const body = (inner: string) => root('document', `<w:body>${inner}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body>`);
export const rel = (id: string, type: string, target: string, mode?: string) => `<Relationship Id="${id}" Type="${/^https?:/.test(type) ? type : `${R}/${type}`}" Target="${target}"${mode === undefined ? '' : ` TargetMode="${mode}"`}/>`;
export const out = (id: string, target: string, type = 'hyperlink') => rel(id, type, target, 'External');
export const rels = (...list: string[]) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join('')}</Relationships>`;
export const SICK_LINES = ['Sick leave policy of Marigold Bakery', 'Call the shop before seven in the morning when you are ill.', 'Send a note from the clinic after two days.'];
export const TEXT = SICK_LINES.map(line).join('');

export type Word = {
  /** After the ordinary lines of the document. */ more?: string; /** The whole document part instead. */ main?: string | Buffer; mainName?: string;
  /** More links of the document. */ links?: string[]; /** More parts, each with its content type (null: none is given; undefined: by its ending). */ parts?: (Part & { type?: string | null })[];
  /** More `Default` lines: ending, type. */ defaults?: [string, string][];
  /** Whole parts written differently, or left out (null). */ swap?: Record<string, string | Buffer | null>; /** The zip headers of a part written differently. */ how?: Record<string, Partial<Part>>;
  zip?: Parameters<typeof zip>[1];
};
/** The policy as a .docx, with one thing changed. */
export function word(o: Word = {}): Buffer {
  const main = o.mainName ?? 'word/document.xml';
  const dir = main.slice(0, main.lastIndexOf('/') + 1); const file = main.slice(dir.length);
  const own: [string, string | null | undefined][] = [[main, MAIN], ['word/styles.xml', typeOf('styles')], ['word/settings.xml', typeOf('settings')], ...(o.parts ?? []).map((x): [string, string | null | undefined] => [x.name, x.type])];
  const defaults: [string, string][] = [['rels', 'application/vnd.openxmlformats-package.relationships+xml'], ['png', 'image/png'], ...(own.some(([, type]) => type === null) ? [] : [['xml', 'application/xml'] as [string, string]]), ...(o.defaults ?? [])];
  const seen = new Set<string>();
  const types = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaults.map(([e, y]) => `<Default Extension="${e}" ContentType="${y}"/>`).join('')}${own.filter(([n, y]) => y && !seen.has(n) && seen.add(n)).map(([n, y]) => `<Override PartName="/${n}" ContentType="${y}"/>`).join('')}</Types>`;
  const up = dir === 'word/' ? '' : '../word/';
  const list: Part[] = [
    { name: '[Content_Types].xml', body: types }, { name: '_rels/.rels', body: rels(rel('rId1', 'officeDocument', main)) }, { name: main, body: o.main ?? body(TEXT + (o.more ?? '')) },
    { name: `${dir}_rels/${file}.rels`, body: rels(rel('rId1', 'styles', `${up}styles.xml`), rel('rId2', 'settings', `${up}settings.xml`), rel('rId3', 'image', `${up}media/image1.png`), ...(o.links ?? [])) },
    { name: 'word/styles.xml', body: root('styles', '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>') },
    { name: 'word/settings.xml', body: root('settings', '<w:zoom w:percent="100"/>') }, { name: 'word/media/image1.png', body: noise(3000, 3), method: 0 },
    ...(o.parts ?? []),
  ];
  const parts = list.filter((x) => o.swap?.[x.name] !== null).map((x) => ({ ...x, body: o.swap?.[x.name] ?? x.body, ...o.how?.[x.name] }));
  return zip(parts, o.zip);
}
