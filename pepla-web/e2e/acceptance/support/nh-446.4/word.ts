import { deflateSync } from 'node:zlib';
import { L, type PObj } from '../nh-446.3/plain';

/**
 * NH-446.4 (child lock on nh-446.6): a maker of PDFs in the exact shape Word and Excel give them (spec section 4, "Byte layout"), copied from
 * 13 real files: CR LF everywhere; ordinary objects; the accessibility labels packed in blocks (`/Type/ObjStm`) among them; the packed table
 * (`/Type/XRef`) as the last object; the first table, whose rows for the blocks and what is in them are free; the first trailer and ending;
 * then a second, empty table with its trailer and ending. Each option changes one named thing and leaves every place right. Data only: this
 * file judges nothing. All content is invented.
 */
const NL = '\r\n';
export type Packed = { n: number; text: string };
export type Block = {
  n: number; objs: Packed[];
  /** Rewrites the list of numbers and places in front of the values. */ list?: (pairs: [number, number][]) => [number | string, number | string][];
  /** Rewrites everything after the list, once the places are worked out. */ values?: (v: string) => string;
  /** Added right after the list; `/First` counts it. */ afterList?: string;
  /** Rewrites the dictionary. */ dict?: (d: string) => string;
  /** Turns the plain content into the stream data. */ pack?: (plain: Buffer) => Buffer;
};
/** A row of the packed table: its kind, then two numbers. 0 = free, 1 = an object at a place, 2 = an object in a block at a position. */
export type XRow = [kind: number, a: number, b: number];
export type Places = { /** The packed table. */ A: number; /** The first table. */ B: number; /** The second table. */ C: number; /** Where what `end` writes starts. */ E: number; at: Map<number, number> };
export type FirstRow = { at: number; use: 'n' | 'f' };
export type WordOptions = {
  head?: string;
  /** Ordinary objects before the blocks, instead of the usual ones. */ objs?: PObj[];
  blocks?: Block[];
  /** Ordinary objects after the blocks, instead of the usual ones. */ after?: PObj[];
  /** More ordinary objects, just before the packed table. */ add?: PObj[];
  /** No packed table object at all when false. */ table?: false | {
    rows?: (rows: XRow[], at: Map<number, number>) => XRow[];
    dict?: (d: string, p: { A: number; B: number }) => string;
    pack?: (plain: Buffer) => Buffer;
  };
  /** Changes the rows of the first table (index = object number). */ first?: (rows: FirstRow[], at: Map<number, number>) => FirstRow[];
  trailer1?: (d: string, p: Places) => string;
  start1?: (p: Places) => number;
  /** Between the first startxref's number and the second table. Default: a line break, %%EOF, a line break. */ between?: string | ((p: Places) => string);
  /** The second table, and what comes after it up to its trailer. */ second?: string | ((p: Places) => string);
  /** Only the first ending: the file stops after the first %%EOF. */ one?: boolean;
  trailer2?: (d: string, p: Places) => string;
  start2?: (p: Places) => number | string;
  /** After the last startxref's number. Default: a line break and %%EOF, and nothing more, as in the real files. */ end?: string | ((p: Places) => string);
};
/** Replaces `from`, which must be there exactly once, so that no change can be a change of nothing. */
export const swap = (from: string, to: string) => (s: string) => {
  if (s.split(from).length !== 2) throw new Error(`"${from}" is there ${s.split(from).length - 1} times in: ${s.slice(0, 300)}`);
  return s.replace(from, () => to);
};
export const addKey = (more: string) => (d: string) => d.replace(/>>\s*$/, () => `${more}>>`);

const ID = '/ID[<4E483434365F574F52445F4944303031><4E483434365F574F52445F4944303031>] ';
/** UTF-16, as Word writes a picture's description. */
const utf16 = (s: string) => `\xfe\xff${[...s].map((c) => `\0${c}`).join('')}`;
export const PAGE_TEXT = 'BT /F1 18 Tf 72 770 Td (Ayanda Zulu) Tj ET\nBT /F1 11 Tf 72 740 Td (Shift baker, Sunbird Bakery, Durban) Tj ET\n';
export const CATALOG = '<</Type/Catalog/Pages 2 0 R/Lang(en-ZA) /StructTreeRoot 8 0 R/MarkInfo<</Marked true>>/Metadata 23 0 R/ViewerPreferences 24 0 R>>';
export const OBJECTS: PObj[] = [
  { n: 1, text: CATALOG },
  { n: 2, text: '<</Type/Pages/Count 1/Kids[ 3 0 R] >>' },
  { n: 3, text: '<</Type/Page/Parent 2 0 R/Resources<</Font<</F1 5 0 R>>/XObject<</Image6 6 0 R>>/ProcSet[/PDF/Text/ImageB/ImageC/ImageI] >>/Annots[ 22 0 R] /MediaBox[ 0 0 595.32 841.92] /Contents 4 0 R/Group<</Type/Group/S/Transparency/CS/DeviceRGB>>/Tabs/S/StructParents 0>>' },
  { n: 4, dict: '<</Filter/FlateDecode>>', data: deflateSync(L(PAGE_TEXT)) },
  { n: 5, text: '<</Type/Font/Subtype/TrueType/Name/F1/BaseFont/Helvetica/Encoding/WinAnsiEncoding/FirstChar 32/LastChar 32/Widths 21 0 R>>' },
  { n: 6, dict: '<</Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceRGB/BitsPerComponent 8/Interpolate false>>', data: Buffer.from([200, 120, 40]) },
  { n: 7, text: `<</Title(Curriculum vitae) /Author(Ayanda Zulu) /Creator(${utf16('Invented Writer 2019')}) /CreationDate(D:20261201090000+02'00') >>` },
];
export const AFTER: PObj[] = [
  { n: 21, text: '[ 226] ' },
  { n: 22, text: '<</Subtype/Link/Rect[ 72 700 200 712] /BS<</W 0>>/F 4/A<</Type/Action/S/URI/URI(https://example.com/ayanda) >>/StructParent 1>>' },
  { n: 23, dict: '<</Type/Metadata/Subtype/XML>>', data: L('<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"></x:xmpmeta><?xpacket end="w"?>') },
  { n: 24, text: '<</DisplayDocTitle true>>' },
];
/** What Word packs: the label tree of the page above (objects 8 to 19), in the order Word writes it. */
export const LABELS: Packed[] = [
  { n: 13, text: '<</P 12 0 R/S/H1/Type/StructElem/K[ 0] /Pg 3 0 R>>' },
  { n: 15, text: '<</P 12 0 R/S/P/Type/StructElem/K[ 1] /Pg 3 0 R>>' },
  { n: 17, text: '<</P 15 0 R/S/Link/Type/StructElem/K[ 16 0 R 2] /Pg 3 0 R>>' },
  { n: 16, text: '<</Type/OBJR/Obj 22 0 R/Pg 3 0 R>>' },
  { n: 18, text: `<</P 12 0 R/S/Figure/Alt(${utf16('Photo of a bakery')}) /Type/StructElem/K[ 3] /Pg 3 0 R>>` },
  { n: 19, text: '<</P 12 0 R/S/Span/Type/StructElem/Pg 3 0 R/K 4>>' },
  { n: 12, text: '<</P 8 0 R/S/Document/Type/StructElem/K[ 13 0 R 15 0 R 18 0 R 19 0 R] >>' },
  { n: 8, text: '<</Type/StructTreeRoot/RoleMap 9 0 R/ParentTree 10 0 R/K[ 12 0 R] /IDTree 11 0 R/ParentTreeNextKey 2>>' },
  { n: 9, text: '<</Footnote/Note/Endnote/Note/Textbox/Sect/Header/Sect/Footer/Sect/InlineShape/Sect/Annotation/Sect/Heading#201/H1/Chart/Sect/Diagram/Figure>>' },
  { n: 10, text: '<</Nums[ 0 14 0 R 1 17 0 R] >>' },
  { n: 11, text: '<</Names[] >>' },
  { n: 14, text: '[ 13 0 R 15 0 R 17 0 R 18 0 R 19 0 R] ' },
];
export const BLOCK: Block = { n: 20, objs: LABELS };

const row = (at: number, use: string) => `${String(at).padStart(10, '0')} ${use === 'n' ? '00000' : '65535'} ${use}${NL}`;
/** Rows of the packed table as bytes, `/W [1 4 2]`. */
export function rowBytes(rows: XRow[], w: [number, number, number] = [1, 4, 2]): Buffer {
  const size = w[0] + w[1] + w[2]; const b = Buffer.alloc(rows.length * size);
  rows.forEach((r, i) => { b.writeUIntBE(r[0], i * size, w[0]); b.writeUIntBE(r[1], i * size + w[0], w[1]); if (w[2]) b.writeUIntBE(r[2], i * size + w[0] + w[1], w[2]); });
  return b;
}
/** The plain content of a block (the list, then the values) and its `/First`. */
export function blockContent(b: Block): { plain: Buffer; first: number } {
  let at = 0; const pairs: [number, number][] = []; const values: string[] = [];
  for (const o of b.objs) { pairs.push([o.n, at]); const v = `${o.text}${NL}`; values.push(v); at += v.length; }
  const head = `${(b.list ? b.list(pairs) : pairs).map(([n, p]) => `${n} ${p} `).join('')}${b.afterList ?? ''}`;
  const body = values.join('');
  return { plain: L(head + (b.values ? b.values(body) : body)), first: head.length };
}

export function wordPdf(o: WordOptions = {}): Buffer {
  const parts: Buffer[] = []; let size = 0; const at = new Map<number, number>(); const packed = new Map<number, XRow>();
  const put = (x: Buffer | string) => { const b = typeof x === 'string' ? L(x) : x; parts.push(b); size += b.length; };
  const object = (x: PObj) => {
    if ('raw' in x) return put(x.raw);
    put(x.before ?? ''); at.set(x.n, size); put(`${x.header ?? `${x.n} 0 obj`}${x.gap ?? NL}`);
    if ('data' in x) { put(`${/\/Length(?![A-Za-z0-9])/.test(x.dict) ? x.dict : addKey(`/Length ${x.data.length}`)(x.dict)}${x.word ?? `${NL}stream${NL}`}`); put(x.data); put(x.endData ?? `${NL}endstream`); } else put(x.text);
    put(x.close ?? `${NL}endobj${NL}`);
  };
  put(o.head ?? `%PDF-1.7${NL}%\xb5\xb5\xb5\xb5${NL}`);
  for (const x of o.objs ?? OBJECTS) object(x);
  const blocks = o.blocks ?? [BLOCK];
  for (const b of blocks) {
    const { plain, first } = blockContent(b); const data = (b.pack ?? deflateSync)(plain);
    b.objs.forEach((x, i) => packed.set(x.n, [2, b.n, i]));
    const dict = `<</Type/ObjStm/N ${b.objs.length}/First ${first}/Filter/FlateDecode/Length ${data.length}>>`;
    object({ n: b.n, dict: b.dict ? b.dict(dict) : dict, data });
  }
  for (const x of [...(o.after ?? AFTER), ...(o.add ?? [])]) object(x);
  const A = size; const own = [...at.keys(), ...packed.keys()].reduce((a, n) => Math.max(a, n), 0) + 1; let B = size;
  if (o.table !== false) {
    const t = o.table ?? {};
    let rows: XRow[] = Array.from({ length: own }, (_x, n) => (n === 0 ? [0, 0, 65535] : at.has(n) ? [1, at.get(n)!, 0] : packed.get(n) ?? [0, 0, 65535]));
    if (t.rows) rows = t.rows(rows, at);
    const data = (t.pack ?? deflateSync)(rowBytes(rows));
    const dict = `<</Type/XRef/Size ${own}/W[ 1 4 2] /Root 1 0 R/Info 7 0 R${ID}/Filter/FlateDecode/Length ${data.length}>>`;
    // The dictionary may name the place of the first table, which comes after it: worked out until it stays the same.
    const around = `${own} 0 obj${NL}${NL}stream${NL}${NL}endstream${NL}endobj${NL}`.length;
    let now = dict;
    for (let i = 0; i < 4; i++) { now = t.dict ? t.dict(dict, { A, B }) : dict; B = A + around + now.length + data.length; }
    object({ n: own, dict: now, data });
    if (size !== B) throw new Error('the place of the first table did not settle');
  }
  let rows1: FirstRow[] = Array.from({ length: own + (o.table === false ? 0 : 1) }, (_x, n) => (at.has(n) && !blocks.some((b) => b.n === n) ? { at: at.get(n)!, use: 'n' } : { at: 0, use: 'f' }));
  // A free row holds the number of the next free one, as Word writes it.
  for (let n = rows1.length - 1, next = 0; n >= 0; n--) if (rows1[n]!.use === 'f') { rows1[n]!.at = next; next = n; }
  if (o.first) rows1 = o.first(rows1, at);
  put(`xref${NL}0 ${rows1.length}${NL}${rows1.map((r) => row(r.at, r.use)).join('')}`);
  const p: Places = { A, B, C: 0, E: 0, at };
  const say = (x: string | ((p: Places) => string) | undefined, usual: string) => (x === undefined ? usual : typeof x === 'string' ? x : x(p));
  const four = `/Size ${rows1.length}/Root 1 0 R/Info 7 0 R${ID}`;
  put(`trailer${NL}${(o.trailer1 ?? ((d) => d))(`<<${four}>>`, p)}${NL}startxref${NL}${(o.start1 ?? (() => B))(p)}`);
  put(say(o.between, `${NL}%%EOF${NL}`));
  if (o.one) return Buffer.concat(parts);
  p.C = size;
  put(say(o.second, `xref${NL}0 0${NL}`));
  put(`trailer${NL}${(o.trailer2 ?? ((d) => d))(`<<${four}/Prev ${B}/XRefStm ${A}>>`, p)}${NL}startxref${NL}${(o.start2 ?? (() => p.C))(p)}`);
  p.E = size;
  put(say(o.end, `${NL}%%EOF`));
  return Buffer.concat(parts);
}
