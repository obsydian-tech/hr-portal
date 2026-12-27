import { constants, deflateRawSync, deflateSync } from 'node:zlib';
import { L, MB, type PObj } from '../nh-446.3/plain';
import { AFTER, BLOCK, CATALOG, LABELS, OBJECTS, addKey, swap, wordPdf, type Block, type Packed, type WordOptions, type XRow } from './word';

/**
 * NH-446.4 (child lock on nh-446.6), step 2 of "refuse risky files": the one exact exception for PDFs saved from Word (spec section 4, AC-7).
 * WORD_SAVED are files in Word's shape that must save. Every refused file is that same file with one thing changed, one list per rule. No
 * file here is a real CV; every name, address and line of text is invented. Data only: the rules live in nh-446.4.spec.ts.
 */
export type File = [what: string, make: () => Buffer];
const NL = '\r\n';
const w = (what: string, o: WordOptions): File => [what, () => wordPdf(o)];

// ------------------------------------------------------------------------------------------------ small tools
/** The usual ordinary objects, with one of them (by number) rewritten. */
const change = (n: number, f: (t: string) => string): WordOptions => {
  const on = (xs: PObj[]) => xs.map((x) => ('n' in x && x.n === n ? ('text' in x ? { ...x, text: f(x.text) } : { ...x, dict: f((x as { dict: string }).dict) }) : x)) as PObj[];
  return { objs: on(OBJECTS), after: on(AFTER) };
};
/** The usual labels, with one of them (by number) rewritten. */
const label = (n: number, f: (t: string) => string): WordOptions => ({ blocks: [{ ...BLOCK, objs: LABELS.map((x) => (x.n === n ? { n, text: f(x.text) } : x)) }] });
const block = (b: Partial<Block>): WordOptions => ({ blocks: [{ ...BLOCK, ...b }] });
/** One more object packed after the usual ones (object 25; the packed table is then 26). */
const packed = (text: string, n = 25): WordOptions => block({ objs: [...LABELS, { n, text }] });
/** The same, as the first one of the block. */
const packedFirst = (text: string, n = 25): WordOptions => block({ objs: [{ n, text }, ...LABELS] });
/** A label with this text as the description of a picture. */
const alt = (t: string) => label(18, () => `<</P 12 0 R/S/Figure/Alt(${t}) /Type/StructElem/K[ 3] /Pg 3 0 R>>`);
const dict = (d: (d: string) => string): WordOptions => ({ table: { dict: d } });
const rows = (f: (rows: XRow[], at: Map<number, number>) => void): WordOptions => ({ table: { rows: (r, at) => { f(r, at); return r; } } });
const put = (n: number, r: XRow | ((r: XRow, at: Map<number, number>) => XRow)) => rows((all, at) => { all[n] = typeof r === 'function' ? r(all[n]!, at) : r; });
const plus = (b: string | Buffer) => (plain: Buffer) => Buffer.concat([deflateSync(plain), typeof b === 'string' ? L(b) : b]);
/** Another catalog and another document information, ordinary objects that no trailer names (25 and 26). */
const TWO: PObj[] = [{ n: 25, text: '<</Type/Catalog/Pages 2 0 R>>' }, { n: 26, text: '<</Title(Another title) >>' }];
/** Two blocks: the usual labels cut after the sixth. */
const HALVES: Block[] = [{ n: 20, objs: LABELS.slice(0, 6) }, { n: 25, objs: LABELS.slice(6) }];
const SCRIPT = '<</S/JavaScript/JS(app.alert\\(1\\)) >>';

// ------------------------------------------------------------------------------------------------ must save
/** `n` labels as Excel writes a sheet: 500 to a block, each block its own number. Objects from 25 up. */
function sheet(n: number, per = 500): Block[] {
  const out: Block[] = [BLOCK]; let next = 25;
  for (let left = n; left > 0; left -= per) {
    const objs: Packed[] = Array.from({ length: Math.min(per, left) }, () => ({ n: next++, text: '<</P 12 0 R/S/TD/Type/StructElem/K[] /Pg 3 0 R>>' }));
    out.push({ n: next++, objs });
  }
  return out;
}
/** Blocks of labels that unpack to exactly `size` bytes in all: the first is the usual one, the last holds a long description. */
function blocksOf(size: number, more: number[] = []): Block[] {
  const lengthOf = (b: Block) => { let at = 0; let head = ''; for (const o of b.objs) { head += `${o.n} ${at} `; at += o.text.length + 2; } return head.length + at; };
  const long = (n: number, letters: number): Block => ({ n: n + 1, objs: [{ n, text: `<</P 12 0 R/S/P/Alt(${'c'.repeat(letters)}) /Type/StructElem/K[] /Pg 3 0 R>>` }] });
  const out = [BLOCK, ...more.map((letters, i) => long(25 + 2 * i, letters))];
  const n = 25 + 2 * more.length; const left = size - out.reduce((a, b) => a + lengthOf(b), 0) - lengthOf(long(n, 0));
  out.push(long(n, left));
  if (out.reduce((a, b) => a + lengthOf(b), 0) !== size) throw new Error('the blocks do not add up');
  return out;
}
const nested = (depth: number) => `${'['.repeat(depth)}${']'.repeat(depth)}`;

export const WORD_SAVED: File[] = [
  w('Word\'s shape: one block of labels, nothing after the last %%EOF', {}),
  w('version 1.5, as Word 2010 and 2016 write it, with no /IDTree', { head: `%PDF-1.5${NL}%\xb5\xb5\xb5\xb5${NL}`, blocks: [{ ...BLOCK, objs: LABELS.filter((x) => x.n !== 11).map((x) => (x.n === 8 ? { n: 8, text: swap('/IDTree 11 0 R', '')(x.text) } : x)) }] }),
  w('a line break after the last %%EOF', { end: `${NL}%%EOF${NL}` }),
  w('spaces, tabs and line breaks after the last %%EOF', { end: `${NL}%%EOF${NL} \t\n\r${' '.repeat(3000)}${NL}` }),
  w('two blocks', { blocks: HALVES }),
  w('Excel\'s shape: 1,415 more labels in three more blocks', { blocks: sheet(1415) }),
  w('the packed table names the place of the first table in /Prev', { table: { dict: (d, p) => addKey(`/Prev ${p.B}`)(d) } }),
  w('an extra catalog and an extra document information that no trailer names', { add: TWO }),
  w('everyday words in a description: 2026 objectives, 10 objects, Trailer driver', alt('2026 objectives, 10 objects packed. Trailer driver \\(code 14\\); trailer')),
  w('a letter outside the ordinary ones, a bracket pair and a line break in a description', alt('Caf\xe9 (Durban)\r\nphoto')),
  w('no description', alt('')),
  w('lists 50 levels deep', packed(nested(50))),
  w('a paragraph style with a # in its name, written as a code', label(9, swap('/Heading#201/H1', '/Heading#201/H1/CV#23Line/Body#20Text'))),
  w('blocks that unpack to exactly 4 MB in all: the labels and one large one', { blocks: blocksOf(4 * MB) }),
  w('blocks that unpack to exactly 4 MB in all: four', { blocks: blocksOf(4 * MB, [1.5 * MB, 1.5 * MB]) }),
  w('a photo of 1 MB whose data holds /JS), /EF and the letters ObjStm', { objs: OBJECTS.map((x) => ('n' in x && x.n === 6 ? { n: 6, dict: '<</Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode>>', data: Buffer.concat([L('\xff\xd8\xff/JS) ObjStm /EF '), Buffer.alloc(MB, 0xa5)]) } : x)) as PObj[] }),
];

// ------------------------------------------------------------------------------------------------ rule 1: the ending
const trailer2 = (f: (d: string, p: { A: number; B: number; C: number; at: Map<number, number> }) => string): WordOptions => ({ trailer2: f });
const key = (k: 'Prev' | 'XRefStm', v: (p: { A: number; B: number; C: number; at: Map<number, number> }) => number | string) => trailer2((d, p) => swap(`/${k} ${k === 'Prev' ? p.B : p.A}`, `/${k} ${v(p)}`)(d));
const without = (k: string) => (d: string) => { const m = new RegExp(`/${k}(?: \\d+(?: 0 R)?|\\[[^\\]]*\\] )`).exec(d); if (!m) throw new Error(`no /${k}`); return swap(m[0], '')(d); };
const otherId = (d: string) => { const i = d.lastIndexOf('303031>'); if (i < 0) throw new Error('no /ID'); return `${d.slice(0, i)}303032>${d.slice(i + 7)}`; };
const freeRow = `0000000000 65535 f${NL}`;
/** A saved change after Word's ending: object 7 written again, a table for it, a trailer that goes back to the one before. */
const laterEdit = (p: { C: number; E: number }) => {
  const start = `${NL}%%EOF${NL}`; const o = `7 0 obj${NL}<</Title(Another title) >>${NL}endobj${NL}`; const at = p.E + start.length; const t = at + o.length;
  return `${start}${o}xref${NL}7 1${NL}${String(at).padStart(10, '0')} 00000 n${NL}trailer${NL}<</Size 26/Root 1 0 R/Info 7 0 R/Prev ${p.C}>>${NL}startxref${NL}${t}${NL}%%EOF`;
};
export const ENDING_KEYS: File[] = [
  ...['/DocChecksum/ABCDEF', '/Lang(en-ZA)', '/Encrypt 7 0 R', '/Extends 20 0 R', '/Prev2 1'].map((k): File => w(`the second trailer with one more key, ${k}`, trailer2(addKey(k)))),
  w('the second trailer with /Prev twice', trailer2((d, p) => addKey(`/Prev ${p.B}`)(d))),
  w('another /Size in the second trailer', trailer2(swap('/Size 26', '/Size 27'))),
  w('another /Root in the second trailer: a catalog that is there', { add: TWO, trailer2: swap('/Root 1 0 R', '/Root 25 0 R') }),
  w('another /Info in the second trailer', { add: TWO, trailer2: swap('/Info 7 0 R', '/Info 26 0 R') }),
  w('another /ID in the second trailer', trailer2(otherId)),
  ...['Size', 'Root', 'Info', 'ID', 'Prev', 'XRefStm'].map((k): File => w(`the second trailer with no /${k}`, trailer2(without(k)))),
  w('the first trailer with /Prev', { trailer1: addKey('/Prev 0') }),
  w('the first trailer with /XRefStm', { trailer1: (d, p) => addKey(`/XRefStm ${p.A}`)(d) }),
  w('the first trailer with /Lang', { trailer1: addKey('/Lang(en-ZA)') }),
];
export const ENDING_PLACES: File[] = [
  w('/Prev one byte early', key('Prev', (p) => p.B - 1)), w('/Prev one byte late', key('Prev', (p) => p.B + 1)), w('/Prev 0', key('Prev', () => 0)),
  w('/Prev at the packed table', key('Prev', (p) => p.A)), w('/Prev at the second table', key('Prev', (p) => p.C)), w('/Prev as a reference', key('Prev', () => '21 0 R')),
  w('/XRefStm one byte early', key('XRefStm', (p) => p.A - 1)), w('/XRefStm one byte late', key('XRefStm', (p) => p.A + 1)), w('/XRefStm 0', key('XRefStm', () => 0)),
  w('/XRefStm at a block of labels', key('XRefStm', (p) => p.at.get(20)!)), w('/XRefStm at an ordinary stream', key('XRefStm', (p) => p.at.get(4)!)), w('/XRefStm at the first table', key('XRefStm', (p) => p.B)),
  w('/XRefStm past the end of the file', key('XRefStm', () => 99_999_999)),
  w('the last startxref at the first table', { start2: (p) => p.B }), w('the last startxref at the packed table', { start2: (p) => p.A }),
  w('the last startxref one byte early', { start2: (p) => p.C - 1 }), w('the last startxref one byte late', { start2: (p) => p.C + 1 }),
  w('the first startxref one byte late', { start1: (p) => p.B + 1 }), w('the first startxref at the packed table', { start1: (p) => p.A }),
];
export const ENDING_SHAPE: File[] = [
  w('the second table with a row for object 0', { second: `xref${NL}0 1${NL}${freeRow}` }),
  w('the second table with a row that moves object 7 to object 5', { second: (p) => `xref${NL}7 1${NL}${String(p.at.get(5)).padStart(10, '0')} 00000 n${NL}` }),
  w('the second table says it is empty and has a row', { second: `xref${NL}0 0${NL}${freeRow}` }),
  w('the second table with two empty parts', { second: `xref${NL}0 0${NL}0 0${NL}` }),
  w('the second table starting at 1', { second: `xref${NL}1 0${NL}` }),
  w('the second table with no 0 0 line', { second: `xref${NL}` }),
  w('no second table, only its trailer', { second: '' }),
  w('no first %%EOF', { between: NL }),
  w('a comment after the first %%EOF', { between: `${NL}%%EOF${NL}% note${NL}` }),
  w('a word after the first %%EOF', { between: `${NL}%%EOF${NL}Zulu${NL}` }),
  w('a form feed after the first %%EOF', { between: `${NL}%%EOF\f${NL}` }),
  w('an object between the two endings', { between: `${NL}%%EOF${NL}25 0 obj${NL}(Zulu)${NL}endobj${NL}` }),
  w('a comment between the second table and its trailer', { second: `xref${NL}0 0${NL}% note${NL}` }),
  w('no last %%EOF', { end: NL }),
  w('a form feed between the second table and its trailer', { second: `xref${NL}0 0${NL}\f${NL}` }),
  w('a comment between the word trailer and its dictionary, second ending', trailer2((d) => `% note${NL}${d}`)),
  w('a form feed between the word trailer and its dictionary, second ending', trailer2((d) => `\f${d}`)),
  w('a comment between the second trailer and its startxref', trailer2((d) => `${d}${NL}% note`)),
  w('a form feed between the second trailer and its startxref', trailer2((d) => `${d}\f`)),
  w('a form feed between the last startxref and %%EOF', { end: `\f${NL}%%EOF` }),
  w('a form feed between the last startxref and its number', { start2: (p) => `\f${p.C}` }),
  w('a form feed after the word xref of the second table', { second: `xref\f${NL}0 0${NL}` }),
  w('one byte after the last %%EOF', { end: `${NL}%%EOFx` }),
  w('one byte on the line after the last %%EOF', { end: `${NL}%%EOF${NL}x` }),
  w('a NUL after the last %%EOF', { end: `${NL}%%EOF${NL}\0` }),
  w('a form feed right after the last %%EOF', { end: `${NL}%%EOF\f` }),
  w('a form feed on the line after the last %%EOF', { end: `${NL}%%EOF${NL}\f${NL}` }),
  w('a vertical tab after the last %%EOF', { end: `${NL}%%EOF\v` }),
  w('a byte 0xA0 after the last %%EOF', { end: `${NL}%%EOF\xa0` }),
  w('a comment after the last %%EOF', { end: `${NL}%%EOF${NL}% saved twice${NL}` }),
  w('a third %%EOF', { end: `${NL}%%EOF${NL}%%EOF` }),
  w('Word\'s ending, then a later edit that is right in itself', { end: laterEdit }),
  w('Word\'s second ending written twice', { end: (p) => `${NL}%%EOF${NL}xref${NL}0 0${NL}trailer${NL}<</Size 26/Root 1 0 R/Info 7 0 R/Prev ${p.C}>>${NL}startxref${NL}${p.E + 9}${NL}%%EOF` }),
  w('blocks and a packed table, but only the first ending', { one: true }),
  w('blocks, but no packed table (the ending names the first table instead)', { table: false, trailer2: (d) => d }),
];

// ------------------------------------------------------------------------------------------------ rule 2: the blocks from outside
const stored = (plain: Buffer) => deflateSync(plain, { level: 0 });
export const BLOCK_OUTSIDE: File[] = [
  ...['/Extends 21 0 R', '/DecodeParms<</Predictor 1>>', '/F(notes.txt)', '/DL 900', '/Length1 900', '/Lang(en-ZA)', '/N 12'].map((k): File => w(`a block with one more key, ${k}`, block({ dict: addKey(k) }))),
  w('a block with no /N', block({ dict: swap('/N 12', '') })), w('a block with no /First', block({ dict: (d) => d.replace(/\/First \d+/, '') })),
  w('a block with no filter, not packed', block({ dict: swap('/Filter/FlateDecode', ''), pack: (b) => b })),
  w('a block with its filter in a list', block({ dict: swap('/Filter/FlateDecode', '/Filter[/FlateDecode]') })),
  w('a block packed twice', block({ dict: swap('/Filter/FlateDecode', '/Filter[/FlateDecode/FlateDecode]'), pack: (b) => deflateSync(deflateSync(b)) })),
  w('a block packed twice that says once', block({ pack: (b) => deflateSync(deflateSync(b)) })),
  w('a block with another filter', block({ dict: swap('/Filter/FlateDecode', '/Filter/ASCIIHexDecode'), pack: (b) => L(`${b.toString('hex')}>`) })),
  w('a block that says /DCTDecode and is packed with Flate', block({ dict: swap('/Filter/FlateDecode', '/Filter/DCTDecode') })),
  w('one byte left over after the packed data', block({ pack: plus('\0') })), w('a line break left over after the packed data', block({ pack: plus(NL) })),
  w('a second packed piece after the first', block({ pack: plus(deflateSync(L(SCRIPT))) })),
  w('the packed data cut short', block({ pack: (b) => { const d = deflateSync(b); return d.subarray(0, d.length - 6); } })),
  w('packed data whose check sum is wrong', block({ pack: (b) => { const d = Buffer.from(deflateSync(b)); d[d.length - 1]! ^= 1; return d; } })),
  w('packed data that is not packed data', block({ pack: () => L('Ayanda Zulu, shift baker') })),
  w('a /Length that is too short', block({ dict: (d) => d.replace(/\/Length (\d+)/, (_m, n) => `/Length ${Number(n) - 5}`) })),
  w('a word that could start a table, readable in the packed data (packed without shrinking)', { blocks: [{ ...BLOCK, objs: LABELS.map((x) => (x.n === 9 ? { n: 9, text: swap('/Chart/Sect', '/Chart/Sect/Myxref/P')(x.text) } : x)), pack: stored }] }),
  w('the labels and one large block that unpack to 4 MB and one byte in all', { blocks: blocksOf(4 * MB + 1) }),
  w('four blocks, each under 4 MB, that unpack to 4 MB and one byte in all', { blocks: blocksOf(4 * MB + 1, [1.5 * MB, 1.5 * MB]) }),
  w('an ordinary object that the first table leaves out', { first: (r) => { r[21] = { at: 0, use: 'f' }; return r; } }),
  w('an ordinary object that the first table leaves out, with a row for the block instead', { first: (r, at) => { r[20] = { at: at.get(20)!, use: 'n' }; r[21] = { at: 0, use: 'f' }; return r; } }),
  w('the packed table left out of the first table', { first: (r) => { r[r.length - 1] = { at: 0, use: 'f' }; return r; } }),
  w('the first table sends a packed object to its block', { first: (r, at) => { r[13] = { at: at.get(20)!, use: 'n' }; return r; } }),
  w('the first table sends a packed object to another object', { first: (r, at) => { r[13] = { at: at.get(5)!, use: 'n' }; return r; } }),
  w('the first table sends a block to another object', { first: (r, at) => { r[20] = { at: at.get(5)!, use: 'n' }; return r; } }),
];

// ------------------------------------------------------------------------------------------------ rule 3: what is inside a block
const list = (f: (p: [number, number][]) => [number | string, number | string][]) => block({ list: f });
const pair = (i: number, f: (p: [number, number]) => [number | string, number | string]) => list((ps) => ps.map((p, k) => (k === i ? f(p) : p)));
export const BLOCK_LIST: File[] = [
  w('/N one less than the list', block({ dict: swap('/N 12', '/N 11') })), w('/N one more than the list', block({ dict: swap('/N 12', '/N 13') })), w('/N 0', block({ dict: swap('/N 12', '/N 0') })),
  w('/First one byte early', block({ dict: (d) => d.replace(/\/First (\d+)/, (_m, n) => `/First ${Number(n) - 1}`)})),
  w('/First one byte late', block({ dict: (d) => d.replace(/\/First (\d+)/, (_m, n) => `/First ${Number(n) + 1}`) })),
  w('a place one byte early', pair(3, ([n, p]) => [n, p - 1])), w('a place one byte late', pair(3, ([n, p]) => [n, p + 1])), w('the first place 2', pair(0, ([n]) => [n, 2])),
  w('two places the wrong way round', list((ps) => ps.map(([n], i) => [n, ps[i === 3 ? 4 : i === 4 ? 3 : i]![1]]))),
  w('two objects at one place', pair(4, ([n]) => [n, LABELS.slice(0, 3).reduce((a, x) => a + x.text.length + 2, 0)])),
  w('a place past the end', pair(11, ([n]) => [n, 99999])),
  w('a script between two objects that the list does not name', { blocks: [{ ...BLOCK, objs: LABELS.map((x) => (x.n === 15 ? { n: 15, text: `${x.text}${NL}<</S/GoTo/D[ 3 0 R/Fit] >>` } : x)) }] }),
  w('a value after the last object that the list does not name', block({ values: (v) => `${v}<</S/GoTo/D[ 3 0 R/Fit] >>${NL}` })),
  w('a word after the last object', block({ values: (v) => `${v}Zulu` })), w('a NUL after the last object', block({ values: (v) => `${v}\0` })),
  w('a comment after the last object', block({ values: (v) => `${v}% note${NL}` })),
  w('a form feed after the last object', block({ values: (v) => `${v}\f` })),
  w('a form feed between two objects', block({ values: (v) => v.replace('>>\r\n<<', '>>\f\n<<') })),
  w('a form feed between two numbers of the list', list((ps) => ps.map(([n, p], i) => [n, i === 0 ? `${p}\f` : p]))),
  w('a form feed in front of the list', pair(0, ([n, p]) => [`\f${n}`, p])),
  w('a form feed between a number and its place', pair(3, ([n, p]) => [`${n}\f`, p])),
  w('a form feed between the list and the first object', block({ afterList: '\f' })),
  w('a value between the list and the first object', block({ afterList: '<</S/GoTo>> ' })), w('a comment between the list and the first object', block({ afterList: `% note${NL}` })),
  w('a number in the list with a zero in front', pair(2, ([n, p]) => [`0${n}`, p])), w('a place in the list with a sign', pair(2, ([n, p]) => [n, `+${p}`])),
  w('object 0 in the list', pair(2, ([, p]) => [0, p])), w('a word in the list', pair(2, ([, p]) => ['Zulu', p])),
  w('one object packed twice in a block', packed('<</P 12 0 R/S/P/Type/StructElem/K[ 1] /Pg 3 0 R>>', 15)),
  w('one object packed in two blocks, the packed table naming the first', { blocks: [BLOCK, { n: 25, objs: [{ n: 15, text: '<</P 12 0 R/S/P/Type/StructElem/K[] /Pg 3 0 R>>' }] }], table: { rows: (r) => { r[15] = [2, 20, 1]; return r; } } }),
  w('one object packed in two blocks, the packed table naming the second', { blocks: [BLOCK, { n: 25, objs: [{ n: 15, text: '<</P 12 0 R/S/P/Type/StructElem/K[] /Pg 3 0 R>>' }] }] }),
  w('one object packed, and an ordinary object too', packed('[ 300] ', 21)),
  w('one object packed, and an ordinary object too, with the packed table naming the packed one', { ...packed('[ 300] ', 21), table: { rows: (r) => { r[21] = [2, 20, 12]; return r; } } }),
  w('the block packed in itself', packed('[ 300] ', 20)),
];
const NAMES = ['JavaScript', 'JS', 'Launch', 'EmbeddedFile', 'EmbeddedFiles', 'RichMedia', 'XFA', 'EF', 'FileAttachment', 'GoToE', 'SubmitForm', 'ImportData', 'Encrypt'];
export const BLOCK_VALUES: File[] = [
  w('a script in the block', packed(SCRIPT)), w('a script in the block, as its first object', packedFirst(SCRIPT)),
  w('a script that a label opens', label(15, addKey(`/A${SCRIPT}`))),
  w('a script in the second of two blocks', { blocks: [BLOCK, { n: 26, objs: [{ n: 25, text: SCRIPT }] }] }),
  ...NAMES.flatMap((n): File[] => [w(`/${n} in the block`, packed(`<</S/${n}>>`)), w(`/${n} as the last thing in a list`, packed(`[/${n}]`))]),
  w('/JS in a description', alt('Ayanda /JS Zulu')),
  w('/JavaScript spelled with a code', packed('<</S/J#61vaScript>>')), w('a digit spelled with a code', packed('<</S/H#31>>')), w('/Typ#65', packed('<</Typ#65/Action>>')),
  w('a comment inside a label', label(15, swap('/S/P', `/S% note${NL}/P`))), w('a NUL inside a label', label(15, swap('/S/P', '/S\0/P'))), w('a form feed inside a label', label(15, swap('/K[', '\f/K['))),
  w('a key twice in one label', label(15, addKey('/K[ 7] '))), w('a key that is not a name', label(15, addKey('7 7'))), w('a bare word as a value', packed('Zulu')), w('a label that never closes', block({ values: (v) => v.replace(/\] \r\n$/, ` ${NL}`) })),
  w('a reference with a zero in front', label(15, swap('12 0 R', '012 0 R'))), w('lists 51 levels deep', packed(nested(51))),
  ...['endobj', 'xref', '/ObjStm', '/XRef', 'trailer <<', 'trailer\f<', 'trailer\0%', '8 0 obj', '8 0 obj <<', '10 objects and 8 0 obj'].map((t): File => w(`${JSON.stringify(t)} in a description`, alt(`Ayanda ${t}`))),
  w('a stream in the block', packed(`<</Length 5>>${NL}stream${NL}Zulu ${NL}endstream`)),
  w('K1: a block inside a block', packed(`<</Type/ObjStm/N 1/First 5/Length 30>>${NL}stream${NL}30 0 <</S/GoTo/D[ 3 0 R/Fit] >>${NL}endstream`)),
  w('an object header in the block', packed(`30 0 obj${NL}[ 1] ${NL}endobj`)),
];
export const BLOCK_TYPES: File[] = [
  ...['Action', 'Catalog', 'Page', 'Pages', 'Annot', 'Font', 'Filespec', 'Metadata', 'ObjStm', 'XRef', 'StructElemX', 'structElem', 'OBJ', 'MCR', 'Struct#45lem'].map((t): File => w(`a /Type /${t} in the block`, packed(`<</Type/${t}/S/GoTo>>`))),
  w('a /Type /Action as the first object of the block', packedFirst('<</Type/Action/S/GoTo/D[ 3 0 R/Fit] >>')),
  w('a /Type /Action inside a label', label(15, addKey('/A<</Type/Action/S/GoTo/D[ 3 0 R/Fit] >>'))),
  w('a /Type /Action in a list in a label', label(15, addKey('/A[ 1<</O<</Type/Action/S/GoTo>>>>] '))),
  w('a /Type /Action in a bare list', packed('[ 1[<</Type/Action/S/GoTo>>] ] ')),
  w('a /Type given by a reference', { ...packed('<</Type 26 0 R/S/GoTo/D[ 3 0 R/Fit] >>'), add: [{ n: 26, text: '/Action' }] }),
  w('a /Type given as text', packed('<</Type(StructElem) /S/GoTo>>')), w('a /Type that is null', packed('<</Type null/S/GoTo>>')),
  w('a /Type /Page in the second of two blocks', { blocks: [BLOCK, { n: 26, objs: [{ n: 25, text: '<</Type/Page>>' }] }] }),
  w('the catalog packed in the block', { objs: OBJECTS.slice(1), blocks: [{ ...BLOCK, objs: [...LABELS, { n: 1, text: CATALOG }] }] }),
];

// ------------------------------------------------------------------------------------------------ rule 4: the packed table
export const TABLE_KEYS: File[] = [
  w('the packed table says /DCTDecode and is packed with Flate', dict(swap('/Filter/FlateDecode', '/Filter/DCTDecode'))),
  ...['/Index[ 0 25] ', '/DecodeParms<</Predictor 1>>', '/Extends 20 0 R', '/XRefStm 17', '/Encrypt 7 0 R', '/Lang(en-ZA)', '/F(notes.txt)', '/N 1', '/First 0'].map((k): File => w(`the packed table with one more key, ${k}`, dict(addKey(k)))),
  w('the packed table with rows from another number on (/Index)', { table: { dict: addKey('/Index[ 7 1] '), rows: (r) => r } }),
  w('the packed table with rows written as differences', { table: { dict: addKey('/DecodeParms<</Columns 7/Predictor 12>>'), pack: (b) => deflateSync(Buffer.concat(Array.from({ length: b.length / 7 }, (_x, i) => Buffer.concat([Buffer.from([0]), b.subarray(i * 7, i * 7 + 7)])))) } }),
  w('another /Root in the packed table: a catalog that is there', { add: TWO, table: { dict: swap('/Root 1 0 R', '/Root 25 0 R') } }),
  w('another /Info in the packed table', { add: TWO, table: { dict: swap('/Info 7 0 R', '/Info 26 0 R') } }),
  w('another /ID in the packed table', dict(otherId)),
  ...['Size', 'Root', 'Info', 'ID'].map((k): File => w(`the packed table with no /${k}`, dict(without(k)))),
  w('the packed table with no /W', dict(swap('/W[ 1 4 2] ', ''))),
  w('/Prev in the packed table one byte early', { table: { dict: (d, p) => addKey(`/Prev ${p.B - 1}`)(d) } }), w('/Prev in the packed table one byte late', { table: { dict: (d, p) => addKey(`/Prev ${p.B + 1}`)(d) } }),
  w('/Prev in the packed table at itself', { table: { dict: (d, p) => addKey(`/Prev ${p.A}`)(d) } }), w('/Prev 0 in the packed table', dict(addKey('/Prev 0'))), w('/Prev in the packed table as a reference', dict(addKey('/Prev 21 0 R'))),
  w('/W [1 3 2], with rows to match', { table: { dict: swap('/W[ 1 4 2]', '/W[ 1 3 2]'), pack: (b) => deflateSync(Buffer.concat(Array.from({ length: b.length / 7 }, (_x, i) => Buffer.concat([b.subarray(i * 7, i * 7 + 1), b.subarray(i * 7 + 2, i * 7 + 7)])))) } }),
  w('/W [1 2 4], the same bytes read another way', dict(swap('/W[ 1 4 2]', '/W[ 1 2 4]'))), w('/W [0 5 2]', dict(swap('/W[ 1 4 2]', '/W[ 0 5 2]'))), w('/W with a fourth number', dict(swap('/W[ 1 4 2]', '/W[ 1 4 2 0]'))),
  w('/W by a reference', { add: [{ n: 25, text: '[ 1 4 2] ' }], table: { dict: swap('/W[ 1 4 2] ', '/W 25 0 R') } }),
  w('the packed table with no filter, not packed', { table: { dict: swap('/Filter/FlateDecode', ''), pack: (b) => b } }), w('the packed table with its filter in a list', dict(swap('/Filter/FlateDecode', '/Filter[/FlateDecode]'))),
  w('two packed tables', { add: [{ n: 25, dict: '<</Type/XRef/Size 1/W[ 1 4 2] /Root 1 0 R/Info 7 0 R/Filter/FlateDecode>>', data: deflateSync(Buffer.alloc(7)) }] }),
];
export const TABLE_ROWS: File[] = [
  w('a block left out of the packed table', put(20, [0, 0, 0])), w('the second of two blocks left out', { blocks: HALVES, table: { rows: (r) => { r[25] = [0, 0, 0]; return r; } } }),
  w('a block given as an object in a block', put(20, [2, 20, 0])),
  w('a packed object left out', put(15, [0, 0, 0])), w('the last packed object left out', put(14, [0, 0, 65535])), w('every packed object left out', rows((r) => r.forEach((x, i) => { if (x[0] === 2) r[i] = [0, 0, 0]; }))),
  w('a packed object at another position', put(15, [2, 20, 2])), w('a packed object at a position that is not there', put(15, [2, 20, 12])), w('two packed objects the wrong way round', rows((r) => { [r[13], r[15]] = [r[15]!, r[13]!]; })),
  w('a packed object in the other block', { blocks: HALVES, table: { rows: (r) => { r[13] = [2, 25, 0]; return r; } } }), w('a packed object in a block that is an ordinary stream', put(15, [2, 4, 1])), w('a packed object in a block that is not there', put(15, [2, 99, 1])),
  w('a packed object sent to its block\'s place', put(15, (_r, at) => [1, at.get(20)!, 0])), w('a packed object sent to an ordinary object', put(15, (_r, at) => [1, at.get(7)!, 0])),
  w('an ordinary object one byte early', put(7, (r) => [1, r[1] - 1, 0])), w('an ordinary object one byte late', put(22, (r) => [1, r[1] + 1, 0])), w('an ordinary object sent to another', put(1, (_r, at) => [1, at.get(7)!, 0])),
  w('an ordinary object sent into stream data', put(7, (_r, at) => [1, at.get(4)! + 60, 0])), w('an ordinary object sent past the end', put(7, [1, 99_999_999, 0])),
  w('an ordinary object given as packed', put(7, [2, 20, 0])), w('an ordinary object given as free', put(7, [0, 0, 0])), w('the last ordinary object one byte late', put(24, (r) => [1, r[1] + 1, 0])),
  w('a row for an object that is not there', { add: [{ n: 26, text: '[ 1] ' }], table: { rows: (r, at) => { r[25] = [1, at.get(26)!, 0]; return r; } } }), w('a row for a packed object that is not there', { add: [{ n: 26, text: '[ 1] ' }], table: { rows: (r) => { r[25] = [2, 20, 3]; return r; } } }),
  w('object 0 in use', put(0, (_r, at) => [1, at.get(1)!, 0])), w('object 0 in a block', put(0, [2, 20, 0])), w('a row of a kind that does not exist', put(15, (r) => [3, r[1], r[2]])),
  w('the last row left out, with /Size as before', { table: { rows: (r) => r.slice(0, -1) } }), w('one row more than /Size', { table: { rows: (r, at) => [...r, [1, at.get(7)!, 0]] } }),
  w('a packed object whose number is past the end of the packed table', { add: [{ n: 25, text: '[ 1] ' }], blocks: [{ ...BLOCK, objs: LABELS.filter((x) => x.n !== 14) }, { n: 27, objs: [{ n: 26, text: LABELS.find((x) => x.n === 14)!.text }] }], table: { rows: (r) => r.slice(0, 26), dict: swap('/Size 28', '/Size 26') } }),
  w('half a row at the end', { table: { pack: (b) => deflateSync(Buffer.concat([b, Buffer.alloc(3)])) } }),
  w('one byte left over after the packed table\'s data', { table: { pack: plus('\0') } }), w('the packed table\'s data cut short', { table: { pack: (b) => { const d = deflateSync(b); return d.subarray(0, d.length - 6); } } }),
];

// ------------------------------------------------------------------------------------------------ section 3 still holds for the first part
const more = (x: PObj): WordOptions => ({ add: [x] });
export const PLAIN_RULES: File[] = [
  w('P1: a comment line of ordinary letters', { head: `%PDF-1.7${NL}%note${NL}` }), w('P2: a comment between objects', more({ n: 25, text: '[ 1] ', before: `% note${NL}` })), w('P2: a number used twice', { add: [{ raw: `7 0 obj${NL}[ 1] ${NL}endobj${NL}` }] }),
  w('P3: a key twice', change(7, addKey('/Title(Another title) '))), w('P4: a letter spelled with a code', change(7, addKey('/L#61ng(en-ZA)'))),
  w('P5: a /Length that is too short', { add: [{ n: 25, dict: '<</Length 3>>', data: L('Ayanda Zulu') }] }),
  w('P6: /First in an ordinary stream', { add: [{ n: 25, dict: '<</First 4>>', data: L('Ayanda') }] }), w('P6: another filter in an ordinary stream', { add: [{ n: 25, dict: '<</Filter/LZWDecode>>', data: L('Ayanda') }] }),
  w('P7: an object typed as a block, with no data', more({ n: 25, text: '<</Type/ObjStm/N 0/First 0>>' })), w('P7: a dictionary typed as a block inside another', more({ n: 25, text: '<</A<</Type/ObjStm>>>>' })),
  w('P8: a row of the first table one byte late', { first: (r) => { r[7]!.at += 1; return r; } }), w('P8: a row for an object that is not there', { add: [{ n: 26, text: '[ 1] ' }], first: (r, at) => { r[25] = { at: at.get(26)!, use: 'n' }; return r; } }),
  w('P9: /Root names an ordinary object', { trailer1: swap('/Root 1 0 R', '/Root 7 0 R'), trailer2: swap('/Root 1 0 R', '/Root 7 0 R'), table: { dict: swap('/Root 1 0 R', '/Root 7 0 R') } }),
  w('P10: an object hidden in stream data', { add: [{ n: 25, dict: '<<>>', data: L(`Ayanda${NL}30 0 obj${NL}[ 1] `) }] }), w('P10: an object hidden in text', change(7, swap('Ayanda Zulu', 'Ayanda 30 0 obj Zulu'))),
  w('P11: a script in an ordinary object', more({ n: 25, text: SCRIPT })), w('P11: a script the catalog opens', change(1, addKey(`/OpenAction${SCRIPT}`))),
];

// ------------------------------------------------------------------------------------------------ slow and heavy
const fill = (s: string, n: number) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
/** Packed data of about `size` bytes that unpacks to about 1,000 times as much. */
function bomb(size: number): Buffer {
  const piece = deflateRawSync(Buffer.alloc(16 * MB, 0x20), { finishFlush: constants.Z_FULL_FLUSH, level: 9 });
  return Buffer.concat([Buffer.from([0x78, 0xda]), ...Array.from({ length: Math.floor(size / piece.length) }, () => piece), Buffer.from([3, 0, 0, 0, 0, 1])]);
}
const heavyText = (t: string): File => w(`a description of nearly 4 MB of ${JSON.stringify(t)}`, alt(fill(t, 4 * MB - 2000)));
/** Each must come to an answer under both bars, saved or refused. The first must save: a very long document. */
export const SLOW: File[] = [
  w('30,000 labels in 60 blocks', { blocks: sheet(30_000) }),
  w('120,000 small objects in two blocks', { blocks: [BLOCK, ...[0, 1].map((b): Block => ({ n: 25 + b * 60_001 + 60_000, objs: Array.from({ length: 60_000 }, (_x, i) => ({ n: 25 + b * 60_001 + i, text: '[]' })) }))] }),
  w('a block that unpacks to gigabytes', block({ pack: () => bomb(4.6 * MB) })),
  w('a packed table that unpacks to gigabytes', { table: { pack: () => bomb(4.6 * MB) } }),
  w('a packed table with a very large /Size', dict(swap('/Size 25', '/Size 4294967295'))),
  w('a block with a very large /N', block({ dict: swap('/N 12', '/N 4294967295') })),
  w('800 blocks that each unpack to nearly 4 MB', { blocks: (() => { const text = `(${'c'.repeat(4 * MB - 100)}) `; let data: Buffer | undefined; return [BLOCK, ...Array.from({ length: 800 }, (_x, i): Block => ({ n: 26 + 2 * i, objs: [{ n: 25 + 2 * i, text: '(c) ' }], dict: (d) => d, pack: () => (data ??= deflateSync(L(`25 0 ${text}${NL}`), { level: 9 })) }))]; })() }),
  ...['trailer ', 'trailer\0\f \t', ' obj', '8 0 objx', '\\(', '%'].map(heavyText),
  w('nearly 4 MB of spaces after the last object', block({ values: (v) => v + ' '.repeat(4 * MB - 2000) })),
  w('nearly 4 MB of numbers and spaces in one list', packed(`[${fill('1 0 ', 4 * MB - 2000)}]`)),
  w('nearly 4 MB of opening brackets', packed(fill('[', 4 * MB - 2000))),
  w('nearly 4 MB of unclosed hex text', packed(fill('<41', 4 * MB - 2000))),
  w('nearly 5 MB of spaces between the two endings', { between: `${NL}%%EOF${' '.repeat(4.9 * MB)}` }),
  w('nearly 5 MB of xref between the two endings', { between: `${NL}%%EOF${NL}${fill('xref 0 0 ', 4.9 * MB)}` }),
];
