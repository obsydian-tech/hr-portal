import { createDeflate, deflateRawSync, deflateSync } from 'node:zlib';
import { L, LEAVE, MB, SICK, drawn, locked, noise, paren, pdf, policy, type Block, type Obj } from './pdf';

/** NH-463: the PDFs of AC-2 and AC-4, each an ordinary policy with one thing added or changed. `want` is the code, or the codes, the spec allows. */
export type Code = 'NOT_PDF_OR_WORD' | 'PASSWORD' | 'RISKY' | 'BROKEN';
export type Bad = { name: string; bytes: () => Buffer; want?: Code | Code[] };
export type Good = { name: string; bytes: () => Buffer; pages?: number; /** Words that must be found, in this order. */ words?: string[]; none?: string[]; hasWords?: boolean };

const link = (action: string) => `<</Type/Annot/Subtype/Link/Rect[60 700 300 720]/Border[0 0 0]/A<<${action}>>>>`;
const uri = (text: string) => link(`/S/URI/URI${text}`);

// ================================================================================================ AC-2

const WEB = ['(https://marigold.example/leave)', '(HTTP://MARIGOLD.EXAMPLE/)', '(mailto:hr@marigold.example)', '(tel:+27000000000)', '(www.marigold.example/leave)', '(ht\\164ps://marigold.example/\\(a\\))', '<68747470733A2F2F6D617269676F6C642E6578616D706C652F>', ' %c\n (https://marigold.example/2)'];
const links: Obj[] = WEB.map((t, i) => ({ n: 910 + i, text: uri(t) }));
const outline: Obj[] = [
  { n: 940, text: '<</Type/Outlines/First 941 0 R/Last 942 0 R/Count 2>>' },
  { n: 941, text: '<</Title(Leave)/Parent 940 0 R/Next 942 0 R/Dest[10 0 R/Fit]>>' },
  { n: 942, text: '<</Title(Our site)/Parent 940 0 R/Prev 941 0 R/A<</S/URI/URI(https://marigold.example/)>>>>' },
];
const form: Obj[] = [{ n: 950, text: '<</Type/Annot/Subtype/Widget/FT/Tx/T(name)/V(Ayanda)/Rect[60 600 300 620]/P 10 0 R/DA(/F1 11 Tf)>>' }];
const all = [...links, ...outline, ...form] as { n: number; text: string }[];
const rich = { catalog: '/Outlines 940 0 R/OpenAction[10 0 R/Fit]/PageMode/UseOutlines/AcroForm<</Fields[950 0 R]/DA(/F1 11 Tf)/DR<</Font<</F1 3 0 R>>>>>>', page: `/Annots[${links.map((l) => `${l.n} 0 R`).join(' ')} 950 0 R]` };
const picture: Obj = {
  n: 960, dict: '<</Type/XObject/Subtype/Image/Width 200/Height 200/ColorSpace/DeviceRGB/BitsPerComponent 8>>',
  data: (() => { const b = noise(120_000, 11); L('/JS)').copy(b, 5_003); L('/EF ').copy(b, 50_017); L('/JavaScript ').copy(b, 90_011); L('/Launch<<').copy(b, 100_001); return b; })(),
};
const filler = (n: number, bytes: number) => ({ n, text: `(${'c'.repeat(bytes)})` });
const LONG = Array.from({ length: 300 }, (_x, i) => [`Page number ${i + 1} of the staff handbook`, ...Array.from({ length: 40 }, (_y, k) => `Rule ${i + 1}.${k + 1}: keep the floor of the bakery clean and dry at every hour.`), `endmark${i + 1}z`]);
export const HANDBOOK = LONG;

export const GOOD_PDF: Good[] = [
  { name: 'a plain one', bytes: () => policy(), pages: 2, words: ['twenty one days', 'note from the clinic'] },
  { name: 'packed, as newer programs write it', bytes: () => policy({ packed: true }), pages: 2, words: ['twenty one days', 'note from the clinic'] },
  { name: 'with bookmarks, every kind of web link and a form without scripts', bytes: () => policy({ ...rich, objs: all }), pages: 2, words: ['twenty one days'] },
  { name: 'the same, packed', bytes: () => policy({ ...rich, packed: true, inBlock: all }), pages: 2, words: ['twenty one days'] },
  { name: 'a packed block with no filter, and one with its filter in a list', bytes: () => policy({ packed: true, main: { pack: (b) => b, dict: (d) => d.replace('/Filter/FlateDecode', '') }, blocks: [{ n: 801, objs: [{ n: 970, text: '(x)' }], dict: (d) => d.replace('/FlateDecode', ' [ /FlateDecode ]') }] }), pages: 2, words: ['twenty one days'] },
  { name: 'packed blocks of 40 MB together', bytes: () => policy({ packed: true, blocks: [{ n: 801, objs: [filler(970, 20 * MB)] }, { n: 802, objs: [filler(971, 20 * MB)] }] }), pages: 2, words: ['twenty one days'] },
  { name: 'saved a second time, with a changed page', bytes: () => policy({ later: [{ n: 13, dict: '<<>>', data: L(drawn(['The second edit of this page changes the words about sick leave.'])) }] }), pages: 2, words: ['twenty one days', 'second edit of this page'], none: ['note from the clinic'] },
  { name: 'a picture whose bytes happen to spell refused names', bytes: () => policy({ page: '/Resources<</Font<</F1 3 0 R>>/XObject<</Im1 960 0 R>>>>', objs: [picture] }), pages: 2 },
  { name: 'words about streams, trailers and scripts, in brackets and on the page', bytes: () => policy({ info: 'x >> stream and endstream, \\) >> stream, \\(a trailer\\), JavaScript, a>b', pages: [['The trailer for the bread stream is parked outside.', 'Never write JavaScript or Launch on the wall.', 'It says 5 0 obj on the box, and trailer << on the other.']] }), pages: 1, words: ['bread stream', 'JavaScript', '5 0 obj on the box'] },
  { name: 'names that only start like a refused one', bytes: () => policy({ catalog: '/JSX 1/Launcher 2/Sounds 3/EFG 4/Movies 5/XFAB 6/GoToRoom 7/URIs(file)/EncryptMetadata false' }), pages: 2 },
  { name: 'a comment between an object\'s header and its dictionary, and before the word stream', bytes: () => policy({ objs: [{ n: 900, raw: '900 0 obj %one\n %two\r <</Length 12>> %three\nstream\n/JS /Launch \nendstream\nendobj\n' }] }), pages: 2, words: ['twenty one days'] },
  { name: 'an ordinary colour table with /N and no /First', bytes: () => policy({ objs: [{ n: 900, dict: '<</N 3/Alternate/DeviceRGB/Filter/FlateDecode/DecodeParms<</Predictor 1>>>>', data: deflateSync(noise(3000, 5)) }] }), pages: 2 },
];

// ================================================================================================ AC-4

/** Rule 3's names, as the spec lists them. */
export const NAMES = 'JavaScript JS Launch EmbeddedFile EmbeddedFiles EF FileAttachment GoToE GoToR RichMedia Rendition Movie Sound 3D XFA SubmitForm ImportData'.split(' ');
const coded = (n: string) => n.slice(0, -1) + `#${n.charCodeAt(n.length - 1).toString(16)}`;
const codedUp = (n: string) => `#${n.charCodeAt(0).toString(16).toUpperCase()}${n.slice(1)}`;
/** What may come straight after a name: each ends it. */
const AFTER = ['(x)', '<</A 1>>', ' 9', '[1]', '<41>', '/Q', '>>', '%c\n1', '\n(y)', '\0 1'];
const holding = (name: string, i: number) => { const a = AFTER[i % AFTER.length]!; return a === '>>' ? `<</S/${name}>>` : `<</${name}${a}>>`; };
/** The same object: written plainly, in a packed block, and in a later edit of the file. */
const three = (text: string): [string, () => Buffer][] => [
  ['written plainly', () => policy({ objs: [{ n: 900, text }] })],
  ['in a packed block', () => policy({ packed: true, blocks: [{ n: 801, objs: [{ n: 900, text }] }] })],
  ['in a later edit', () => policy({ later: [{ n: 900, text }] })],
];
export const BAD_NAMES: Bad[] = [...NAMES, 'Encrypt'].flatMap((n, i) => {
  const want: Code = n === 'Encrypt' ? 'PASSWORD' : 'RISKY';
  return [
    ...three(holding(n, i)).map(([how, bytes]) => ({ name: `/${n} ${how}`, bytes, want })),
    { name: `/${coded(n)}`, bytes: three(holding(coded(n), i + 3))[0]![1], want },
    { name: `/${codedUp(n)} in a packed block`, bytes: three(holding(codedUp(n), i + 5))[1]![1], want },
  ];
});

const inText = (t: string) => policy({ objs: [{ n: 900, text: `<</Note ${t}>>` }] });
const inBlockText = (t: string) => policy({ packed: true, blocks: [{ n: 801, objs: [{ n: 900, text: t }] }] });
export const BAD_PLACES: Bad[] = [
  { name: 'a name inside a text in brackets', bytes: () => inText('(see /Launch now)'), want: 'RISKY' },
  { name: 'a name inside a comment', bytes: () => policy({ objs: [{ n: 900, raw: '% /JavaScript here\n900 0 obj\nnull\nendobj\n', at: 19 }] }), want: 'RISKY' },
  { name: 'a name inside a comment after the ending', bytes: () => policy({ tail: '% /SubmitForm\n' }), want: 'RISKY' },
  { name: 'a name inside brackets in a packed block', bytes: () => inBlockText('(see /Launch now)'), want: 'RISKY' },
  { name: 'a name inside a comment in a packed block', bytes: () => inBlockText('<</A 1 % /JS\n>>'), want: 'RISKY' },
  { name: 'a name in the dictionary of a stream', bytes: () => policy({ objs: [{ n: 900, dict: '<</AA<</O<</S/JavaScript/JS(a)>>>>>>', data: L('x') }] }), want: 'RISKY' },
  { name: 'a name in a packed block with no /Type, known by /N and /First', bytes: () => policy({ packed: true, blocks: [{ n: 801, objs: [{ n: 900, text: '<</S/JavaScript/JS(a)>>' }], dict: (d) => d.replace('/Type/ObjStm', '') }] }), want: 'RISKY' },
  { name: 'the same, with /First written /#46irst', bytes: () => policy({ packed: true, blocks: [{ n: 801, objs: [{ n: 900, text: '<</S/JavaScript/JS(a)>>' }], dict: (d) => d.replace('/Type/ObjStm', '').replace('/First', '/#46irst') }] }), want: 'RISKY' },
  { name: 'a name in a packed block whose type is written /Obj#53tm and has no /First', bytes: () => policy({ objs: [{ n: 900, dict: '<</Type/Obj#53tm/Filter/FlateDecode>>', data: deflateSync(L('901 0 <</S/JavaScript/JS(a)>>')) }] }), want: 'RISKY' },
  { name: 'a name in a packed block with no filter', bytes: () => policy({ packed: true, blocks: [{ n: 801, objs: [{ n: 900, text: '<</S/Launch>>' }], pack: (b) => b, dict: (d) => d.replace('/Filter/FlateDecode', '') }] }), want: 'RISKY' },
  { name: 'a name in the second of two packed blocks', bytes: () => policy({ packed: true, blocks: [{ n: 801, objs: [{ n: 900, text: 'null' }] }, { n: 802, objs: [{ n: 901, text: '<</S/Launch>>' }] }] }), want: 'RISKY' },
  { name: 'a name after 3 MB of harmless bytes', bytes: () => policy({ objs: [{ n: 900, dict: '<<>>', data: Buffer.alloc(3 * MB, 'c') }, { n: 901, text: '<</S/Launch>>' }] }), want: 'RISKY' },
];

export const LOCKED: Bad[] = [
  { name: 'a password to open it', bytes: () => locked('sunflower'), want: 'PASSWORD' },
  { name: 'a password to open it, packed (the block cannot be unpacked)', bytes: () => locked('sunflower', true), want: 'PASSWORD' },
  { name: 'locked only against printing', bytes: () => locked(''), want: 'PASSWORD' },
  { name: 'locked only against printing, packed', bytes: () => locked('', true), want: 'PASSWORD' },
];

// ---------------------------------------------------------------- where a stream starts and ends (rule 2), and what is hidden (rule 6)

const INNER = '/S/Launch/F(calc.exe)';
const SECRET = `<<${INNER}>>`;
/** Ways a reader accepts the start of an object, on one line and over lines (comments between). */
const HEADERS = ['900 0 obj', '900 0obj', '900 0-obj', '900 0- obj', '900 0+obj', '900 0. obj', '900 0.0 obj', '900 -\tobj', '900 0\0\x0cobj', '900\t0 \t obj', '900 0\x0c \0\x0c \0obj'];
const HEADERS_OVER_LINES = ['900 0\nobj', '900 0\r\n obj', '900 0%c\nobj', '900%\n0%\nobj', '900 0 % one\r % 2 two\n\t%\nobj', '900 0-\nobj', '900 0+%x\r\nobj', '900 0%%%\n%%\nobj'];
const TRAILERS = ['trailer<<', 'trailer <<', 'trailer\t\0\x0c<<'];
const TRAILERS_OVER_LINES = ['trailer\n<<', 'trailer%c\n<<', 'trailer \r\n % one\n %two\r <<', 'trailer\x0c\n\0<<'];
const show = (s: string) => JSON.stringify(s).slice(1, -1);
const inData = (t: string) => policy({ objs: [{ n: 901, dict: '<<>>', data: L(`XXXX ${t} YYYY`) }] });
const TAIL = '<</A 1>> endobj'; // nothing refused is in it: only the hiding itself is
const hidden = (head: string) => (head.startsWith('trailer') ? `${head}/A 1>>` : `${head} ${TAIL}`);
export const BAD_HIDDEN: Bad[] = [
  ...[...HEADERS, ...HEADERS_OVER_LINES, ...TRAILERS, ...TRAILERS_OVER_LINES].flatMap((h): Bad[] => [
    { name: `"${show(h)}" in stream data`, bytes: () => inData(hidden(h)), want: 'RISKY' },
    { name: `"${show(h)}" in text in brackets`, bytes: () => inText(`(aaa ${hidden(h)})`), want: 'RISKY' },
    { name: `"${show(h)}" in text in < >`, bytes: () => inText(`<41 ${h}${h.startsWith('trailer') ? '/A 1' : ''}>`), want: 'RISKY' },
  ]),
  ...[...HEADERS, ...TRAILERS].map((h): Bad => ({ name: `"${show(h)}" in a comment`, bytes: () => policy({ objs: [{ n: 900, raw: `% ${hidden(h)}\n900 0 obj\nnull\nendobj\n`, at: 3 + hidden(h).length }] }), want: 'RISKY' })),
  { name: 'an object in stream data, brackets nested and coded around it', bytes: () => inText('(a (b \\) \\( c) 900 0 obj null endobj)'), want: 'RISKY' },
  { name: 'an object in a squeezed stream\'s bytes as they are stored', bytes: () => policy({ objs: [{ n: 901, dict: '<</Filter/FlateDecode>>', data: Buffer.concat([deflateSync(L('ordinary')), L('\n900 0 obj <</A 1>> endobj')]) }] }), want: 'RISKY' },
];
/** The action is what the file does when it is opened. The library does not report that, so only our own reading can see it. */
const OPENS = '/OpenAction 900 0 R';
/** Object 900 lies in the stream data of object 901, and the file's own table points at it. */
const pointedAt = (before: string, header: string) => () => {
  const data = `${before}${header} ${SECRET} endobj`; const head = `901 0 obj\n<</Length ${data.length}>>stream\n`;
  return policy({ catalog: OPENS, objs: [{ n: 900, raw: `${head}${data}\nendstream\nendobj\n`, at: head.length + before.length }] });
};
/** Signs of a comment in front of the header, and long comments inside it: a check that walks back from `obj` loses its way. */
export const BAD_HEADERS: Bad[] = [
  ['XXXX %', '900 0 %c\nobj'], ['XX % a\n%', '900 0%\nobj'], ['%%', '900 0 % one %\r% two\nobj'], ['% a % b ', '900 0-%c\r\n obj'], ['XXXX ', '900 0 %c%c\n%\nobj'],
  ...[500, 5000, 70_000].flatMap((n) => [['XXXX ', `900 0 %c${' '.repeat(n)}\nobj`], ['XXXX ', `900 0${' '.repeat(n)}obj`], ['XXXX ', `900 0 %${'c'.repeat(n)}\nobj`], ['XXXX ', `900 0 ${'%c\n'.repeat(n / 10)}obj`]]),
].map(([before, header]) => ({ name: `an action in stream data, "${show(before!)}" and then "${show(header!).slice(0, 40)}" (${header!.length} long)`, bytes: pointedAt(before!, header!), want: 'RISKY' as const }));
export const BAD_TRAILERS: Bad[] = [`trailer%${' '.repeat(5000)}\n<<`, `trailer${' '.repeat(5000)}<<`, `trailer${'%c\n'.repeat(1000)}<<`]
  .map((h) => ({ name: `a trailer in stream data, ${h.length} long`, bytes: () => inData(`%${h}/A 1>>`), want: 'RISKY' as const }));
const link900 = `<</Type/Annot/Subtype/Link/Rect[0 0 300 300]/A${SECRET}>>`;
const raw = (t: string, page = ''): (() => Buffer) => () => policy({ page, objs: [{ n: 900, raw: `900 0 obj\n${t}\nendobj\n` }] });
export const BAD_STREAMS: Bad[] = [
  { name: 'the word stream after the inner >> of a dictionary', bytes: raw(`<</A<</B 1>>stream\n/C${SECRET}/D(endstream)>>`), want: ['RISKY', 'BROKEN'] },
  { name: 'the word stream after a second dictionary', bytes: raw(`<</B 1>> <</B 2>>stream\n${SECRET}\nendstream`), want: 'RISKY' },
  { name: 'the word stream after a dictionary that does not come first', bytes: raw(`null <</B 2>>stream\n${SECRET}\nendstream`), want: 'RISKY' },
  { name: 'the word stream after a dictionary in a list', bytes: raw(`[<<>>stream\n${link900}\nendstream]`, '/Annots 900 0 R'), want: 'RISKY' },
  { name: 'the word stream with no dictionary', bytes: raw(`[1 stream\n${link900}\nendstream]`, '/Annots 900 0 R'), want: 'RISKY' },
  { name: '>> and stream inside a text', bytes: raw(`<</Z(>>stream)/A${SECRET}/Y(endstream)>>`), want: 'RISKY' },
  { name: '>> and stream inside a text after a coded bracket', bytes: raw(`<</Z(a \\) >>stream)/A${SECRET}/Y(endstream)>>`), want: 'RISKY' },
  { name: '>> and stream inside a text with inner brackets', bytes: raw(`<</Z(a (b) >>stream)/A${SECRET}/Y(endstream)>>`), want: 'RISKY' },
  { name: '>> and stream inside a comment', bytes: raw(`<</Z 1 % >>stream\n/A${SECRET}/Y(endstream)>>`), want: 'RISKY' },
  { name: 'an opening bracket in a comment, a closing one after the action', bytes: raw(`<</Z 1 % (\n/A${SECRET}/Y 2 % )\n>>`), want: 'RISKY' },
  { name: 'a comment sign inside a text', bytes: raw(`<</Z(100 % )/A${SECRET}>>`), want: 'RISKY' },
  { name: 'an action between the first endstream and a second one', bytes: raw(`<</Length 9>>stream\nabcde\nendstream\n${SECRET}\nendstream`), want: 'RISKY' },
  { name: 'a /Length that runs past the endstream, over an action', bytes: raw(`<</Length 90>>stream\nabcde\nendstream\nendobj\n901 0 obj\n${SECRET}`), want: 'RISKY' },
  // what looks like the end of the object's own dictionary, or like an object's header, inside a list or another dictionary
  ...[
    `<</X[>>stream\n]${INNER}/Y(endstream)>>`, `<</X[<<>>>>stream\n]${INNER}/Y(endstream)>>`, `<</X[[>>]>>stream\n]${INNER}/Y(endstream)>>`, `[obj<<>>stream\n${SECRET}\nendstream]`, `[/X0obj<<>>stream\n${SECRET}\nendstream]`, `[/obj<<>>stream\n${SECRET}\nendstream]`,
    `[x0obj<<>>stream\n${SECRET}\nendstream]`, `[9 0 obj<<>>stream\n${SECRET}\nendstream]`, `<</X/a0obj<<>>stream\n${INNER}/Y(endstream)>>`, `<</X obj<<>>stream\n${INNER}/Y(endstream)>>`,
  ].map((x): Bad => ({ name: `an action when the file opens, after ${show(x).slice(0, 28)}`, bytes: () => policy({ catalog: OPENS, objs: [{ n: 900, raw: `900 0 obj\n${x}\nendobj\n` }] }), want: 'RISKY' })),
  { name: 'stream data with no end', bytes: () => policy({ tail: '900 0 obj\n<<>>stream\nabc' }), want: 'BROKEN' },
  { name: 'a text with no end', bytes: () => policy({ tail: '900 0 obj\n(abc (d) \\)' }), want: 'BROKEN' },
  { name: 'a < with no end', bytes: () => policy({ tail: '900 0 obj\n<4142' }), want: 'BROKEN' },
];

// ---------------------------------------------------------------- addresses (rule 4)

const FAR = ['file:///C:/Windows/calc.exe', 'FILE://evil.example/share/a.exe', '\\\\evil.example\\share\\a.pdf', '//evil.example/a', 'javascript:alert(1)', 'smb://evil.example/a', 'ftp://evil.example/a', 'data:text/html,a', 'marigold.example/leave', 'httpx://marigold.example', 'http//marigold.example', 'ms-word:ofe|u|https://evil.example/a', ' file:https://a.example', ''];
export const BAD_ADDRESSES: Bad[] = [
  ...FAR.map((a) => ({ name: `a page link to "${a}"`, bytes: () => policy({ page: '/Annots[900 0 R]', objs: [{ n: 900, text: uri(paren(a)) }] }), want: 'RISKY' as const })),
  { name: 'a page link to file: with a letter as a code', bytes: () => policy({ page: '/Annots[900 0 R]', objs: [{ n: 900, text: uri('(\\146ile:///c:/a.exe)') }] }), want: 'RISKY' },
  { name: 'a page link to file: in < > form', bytes: () => policy({ page: '/Annots[900 0 R]', objs: [{ n: 900, text: uri('<66 69 6C 65 3a 2f 2f 61>') }] }), want: 'RISKY' },
  { name: 'a page link to file: after a comment that holds a good address', bytes: () => policy({ page: '/Annots[900 0 R]', objs: [{ n: 900, text: uri(' %(https://a.example)\n (file:///a)') }] }), want: 'RISKY' },
  { name: 'a page link to file:, /URI written /U#52I', bytes: () => policy({ page: '/Annots[900 0 R]', objs: [{ n: 900, text: link('/S/URI/U#52I(file:///a)') }] }), want: 'RISKY' },
  { name: 'a page link to file: in a packed block', bytes: () => policy({ packed: true, page: '/Annots[900 0 R]', inBlock: [{ n: 900, text: uri('(file:///a)') }] }), want: 'RISKY' },
  { name: 'a bookmark to file:', bytes: () => policy({ catalog: '/Outlines 940 0 R', objs: [{ n: 940, text: '<</First 941 0 R/Last 941 0 R/Count 1>>' }, { n: 941, text: '<</Title(a)/Parent 940 0 R/A<</S/URI/URI(file:///a)>>>>' }] }), want: 'RISKY' },
  { name: 'an opening action to file:', bytes: () => policy({ catalog: '/OpenAction<</S/URI/URI(file:///a)>>' }), want: 'RISKY' },
  { name: 'an address kept in another object, a good one', bytes: () => policy({ page: '/Annots[900 0 R]', objs: [{ n: 900, text: uri(' 901 0 R') }, { n: 901, text: '(https://marigold.example)' }] }), want: 'RISKY' },
  { name: 'an address kept in another object, a bad one, after a comment', bytes: () => policy({ page: '/Annots[900 0 R]', objs: [{ n: 900, text: uri('%c\n901 0 R') }, { n: 901, text: '(file:///a)' }] }), want: 'RISKY' },
  { name: 'a base address for the whole file (/URI <<)', bytes: () => policy({ catalog: '/URI<</Base(file://evil.example/)>>' }), want: 'RISKY' },
];

// ---------------------------------------------------------------- packed blocks (rule 5)

const plainBlock = { n: 801, objs: [{ n: 900, text: '<</A 1>>' }] };
const block = (more: Partial<Block>, objs: Obj[] = []) => () => policy({ packed: true, blocks: [{ ...plainBlock, ...more }], objs });
const swap = (from: string, to: string) => (d: string) => { if (!d.includes(from)) throw new Error(`no ${from} in ${d}`); return d.replace(from, () => to); };
export const BAD_BLOCKS: Bad[] = [
  { name: 'a block that is not squeezed though it says so', bytes: block({ pack: () => noise(600, 9) }), want: 'BROKEN' },
  { name: 'a block cut off in the middle', bytes: block({ objs: [{ n: 900, text: `(${noise(3000, 4).toString('hex')})` }], pack: (b) => deflateSync(b).subarray(0, 900) }), want: 'BROKEN' },
  { name: 'a block squeezed without its header', bytes: block({ pack: (b) => deflateRawSync(b) }), want: 'BROKEN' },
  { name: 'a block of 70 MB', bytes: block({ objs: [filler(900, 70 * MB)] }), want: 'BROKEN' },
  { name: 'two blocks of 40 MB', bytes: () => policy({ packed: true, blocks: [{ n: 801, objs: [filler(900, 40 * MB)] }, { n: 802, objs: [filler(901, 40 * MB)] }] }), want: 'BROKEN' },
  { name: 'a block squeezed twice', bytes: block({ dict: swap('/Filter/FlateDecode', '/Filter[/FlateDecode/FlateDecode]'), pack: (b) => deflateSync(deflateSync(b)) }), want: 'BROKEN' },
  { name: 'a block in hex', bytes: block({ dict: swap('/FlateDecode', '/ASCIIHexDecode'), pack: (b) => L(`${b.toString('hex')}>`) }), want: 'BROKEN' },
  { name: 'a block with the short filter name /Fl', bytes: block({ dict: swap('/FlateDecode', '/Fl') }), want: 'BROKEN' },
  { name: 'a block whose filter is kept in another object', bytes: block({ dict: swap('/Filter/FlateDecode', '/Filter 902 0 R') }, [{ n: 902, text: '/FlateDecode' }]), want: 'BROKEN' },
  { name: 'a block whose filter key is /F', bytes: block({ dict: swap('/Filter', '/F') }), want: 'BROKEN' },
  { name: 'a block with /Filter and a second filter under /F', bytes: block({ dict: swap('/Filter/FlateDecode', '/Filter/FlateDecode/F/ASCIIHexDecode') }), want: 'BROKEN' },
  { name: 'a block with a predictor', bytes: block({ dict: swap('/Filter', '/DecodeParms<</Predictor 12/Columns 5>>/Filter') }), want: 'BROKEN' },
  { name: 'a block with a predictor kept in another object', bytes: block({ dict: swap('/Filter', '/DecodeParms 902 0 R/Filter') }, [{ n: 902, text: '<</Predictor 12/Columns 5>>' }]), want: 'BROKEN' },
  { name: 'a block with a predictor under /DP', bytes: block({ dict: swap('/Filter', '/DP<</Predictor 12/Columns 5>>/Filter') }), want: 'BROKEN' },
  { name: 'a block with a predictor under /Decode#50arms', bytes: block({ dict: swap('/Filter', '/Decode#50arms<</Predictor 12/Columns 5>>/Filter') }), want: 'BROKEN' },
  { name: 'a block with a hex filter under /Fil#74er', bytes: block({ dict: swap('/Filter/FlateDecode', '/Fil#74er/ASCIIHexDecode'), pack: (b) => L(`${b.toString('hex')}>`) }), want: 'BROKEN' },
];

/** Bytes that are a squeezed text and also hex: unsqueezed they are harmless digits, read as hex they are the real block, with the action in it. */
function twoWays(plain: Buffer): Buffer {
  let h = `${plain.toString('hex')}>`;
  while ([h.length & 255, h.length >> 8, ~h.length & 255, (~h.length >> 8) & 255].some((c) => /[0-9a-fA-F>]/.test(String.fromCharCode(c)))) h = ` ${h}`;
  return deflateSync(L(h), { level: 0 });
}
const FL = '/Filter/FlateDecode'; const HEX = '/Filter/ASCIIHexDecode';
/** The block's own filter is hex; that it is squeezed stands only where no reader looks for it. */
export const BAD_FILTERS: Bad[] = [`${FL}${HEX}`, `${HEX}${FL}`, `${FL}/Fil#74er/ASCIIHexDecode`, `${HEX} %${FL}\n`, `%${FL}\n${HEX}`, `/X(${FL})${HEX}`, `/X<<${FL}>>${HEX}`, `/X[${FL}]${HEX}`, `/X[<<${FL}>>]${HEX}`, `/X<<${FL}>>/Fil#74er/ASCIIHexDecode`, `/X${FL}${HEX}`]
  .map((to) => ({ name: `a block that is hex, with ${show(to)}`, bytes: () => policy({ packed: true, catalog: OPENS, blocks: [{ n: 801, objs: [{ n: 900, text: SECRET }], pack: twoWays, dict: (d) => swap(FL, to)(d) }] }), want: 'BROKEN' as const }));

export const BAD_WHOLE: Bad[] = [
  { name: 'a start of a PDF and nothing a reader can open', bytes: () => L(`%PDF-1.7\n${'nothing here\n'.repeat(40)}`), want: 'BROKEN' },
  { name: '%PDF- after one other byte', bytes: () => Buffer.concat([L('\n'), policy()]), want: 'NOT_PDF_OR_WORD' },
];

// ================================================================================================ AC-8

const few = ['Page 4', '------'];
export const words20 = 'abcdefghij0123456789';
const pageOf = (n: number, line: string) => Array.from({ length: n }, () => [line]);
export const SCANS: Good[] = [
  { name: 'a scan: pictures only', bytes: () => policy({ pages: [[], [], []], objs: [picture] }), pages: 3, hasWords: false },
  { name: 'two of three pages have only a page number', bytes: () => policy({ pages: [LEAVE, few, few] }), pages: 3, hasWords: false },
  { name: 'two of three pages have 19 letters and digits, with signs between them', bytes: () => policy({ pages: [LEAVE, ...pageOf(2, 'abc-def-ghi-j01-234-567-8 !!!!!!!!')] }), pages: 3, hasWords: false },
  { name: 'exactly half the pages have few words', bytes: () => policy({ pages: [LEAVE, SICK, few, few] }), pages: 4, words: ['twenty one days'] },
  { name: 'two of three pages have 20 letters and digits', bytes: () => policy({ pages: [LEAVE, ...pageOf(2, words20)] }), pages: 3, words: ['twenty one days', words20] },
];
/** Pages that share one drawing: a small file with many words. `n` pages of `lines` lines. */
export function shared(n: number, drawing: string | Buffer): Buffer {
  const objs: Obj[] = [
    { n: 1, text: '<</Type/Catalog/Pages 2 0 R>>' }, { n: 2, text: `<</Type/Pages/Count ${n}/Kids[${Array.from({ length: n }, (_x, i) => `${10 + i} 0 R`).join(' ')}]>>` },
    { n: 3, text: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>' }, { n: 4, dict: '<</Filter/FlateDecode>>', data: deflateSync(Buffer.from(drawing as string, 'latin1')) },
    ...Array.from({ length: n }, (_x, i) => ({ n: 10 + i, text: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents 4 0 R>>' })),
  ];
  return pdf({ objs });
}
export const LINE = 'Wash your hands before you touch the dough, every single time you come back in.';
/** `lines` lines on each of `pages` pages, close together so that all of them are on the page (the library leaves out words beside it). */
export const wordy = (pages: number, lines: number) => shared(pages, drawn(Array.from({ length: lines }, () => LINE)).replace(' 14 TL', ' 5.9 TL'));
/** So much to draw that no reader is through it in 20 seconds, and nothing to keep: the words cannot be read in time, the looks can. */
export const slowWords = () => shared(300, `${drawn(LEAVE)}\n${'q 1 0 0 1 0 0 cm Q\n'.repeat(400_000)}`);
/** One page asked for 400,000 times: a reader cannot look at them all in 20 seconds. */
export const slowLook = () => pdf({
  objs: [
    { n: 1, text: '<</Type/Catalog/Pages 2 0 R>>' }, { n: 2, text: `<</Type/Pages/Count 400000/Kids[${'10 0 R '.repeat(400_000)}]>>` }, { n: 3, text: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>' },
    { n: 11, dict: '<<>>', data: L(drawn(LEAVE)) }, { n: 10, text: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents 11 0 R>>' },
  ],
});
/** A policy whose last table of objects is squeezed twice and lists hundreds of millions of empty places: the memory goes while the file is being opened, before anything is looked at. */
export function bigLook(squeezedTwice: Buffer): Buffer {
  const base = policy();
  return Buffer.concat([base, L(`900 0 obj\n<</Type/XRef/Size 300000000/W[1 4 2]/Root 1 0 R/Filter[/FlateDecode/FlateDecode]/Length ${squeezedTwice.length}>>\nstream\n`), squeezedTwice, L(`\nendstream\nendobj\nstartxref\n${base.length}\n%%EOF\n`)]);
}
/** `mb` MB of nothing, squeezed twice, made piece by piece so that the maker stays small. */
export async function squeezedTwice(mb: number): Promise<Buffer> {
  const z = createDeflate(); const out: Buffer[] = [];
  z.on('data', (x: Buffer) => out.push(x));
  const done = new Promise((ok) => z.on('end', ok));
  const piece = Buffer.alloc(MB);
  for (let i = 0; i < mb; i++) if (!z.write(piece)) await new Promise((ok) => z.once('drain', ok));
  z.end(); await done;
  return deflateSync(Buffer.concat(out));
}
/** The first page's font says that `~` stands for a page break and `^` for a bell: neither may reach the kept words, or the page numbers after it shift. */
export const pageBreaks = () => policy({
  pages: [['The first page~holds page~breaks and a bell^in its words.'], ['The second page has ordinary words only.']], page: '/Resources<</Font<</F1 904 0 R>>>>',
  objs: [
    { n: 904, text: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding/ToUnicode 905 0 R>>' },
    { n: 905, dict: '<<>>', data: L('/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /A def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfrange <20> <5D> <0020> endbfrange 1 beginbfrange <5F> <7D> <005F> endbfrange 2 beginbfchar <7E> <000C> <5E> <0007> endbfchar endcmap end end') },
  ],
});
/** Around byte 100,000 of the words there is nothing but page breaks: 124 pages of words, 110 empty ones, 40 pages of words. So a part starts with page breaks, and its first word is on page 235. */
export const emptyMiddle = () => {
  const kids = Array.from({ length: 274 }, (_x, i) => 10 + i); const full = (n: number) => drawn(Array.from({ length: n }, () => LINE));
  return pdf({ objs: [
    { n: 1, text: '<</Type/Catalog/Pages 2 0 R>>' }, { n: 2, text: `<</Type/Pages/Count 274/Kids[${kids.map((k) => `${k} 0 R`).join(' ')}]>>` }, { n: 3, text: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>' },
    { n: 4, dict: '<<>>', data: L(full(10)) }, { n: 5, dict: '<<>>', data: L('q Q') }, { n: 6, dict: '<<>>', data: L(full(19)) },
    ...kids.map((n, i) => ({ n, text: `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${i === 0 ? 6 : i >= 124 && i < 234 ? 5 : 4} 0 R>>` })),
  ] });
};
