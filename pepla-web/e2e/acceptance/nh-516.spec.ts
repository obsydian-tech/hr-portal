import { ON_DEV, expect, test } from './support/fixtures';
import { noise } from './support/nh-463/pdf';
import { HEAD, SICK_LINES, TEXT, body, line, out, p, rel, rels, root, typeOf, word, type Word } from './support/nh-463/word';
import { DOCX, check, flat, said, textOf, type Checked } from './support/nh-463/world';

/**
 * NH-516 (red): the check cannot judge what a font or a printer settings part of a Word file holds, so such a part may be reached only as a font or as
 * printer settings. A drawing stored under one of those names, with a picture that leads to it, is refused.
 * Spec onboarding-cards/specs/NH-516.md, sections 2 and 3; what these tests pin beyond it is in cards/nh-516.md (T-516.n).
 *
 * Every case is a whole Word file sent through the real call, `POST /v1/help-desk/uploads/{id}/check` (NH-463's helpers, unchanged). The tests look at the
 * answer, the kept file and the rows; how the check is written inside is free. They run once, at 1280, before merge, with no browser.
 * The test named "guard" is green before the build, on purpose.
 */
test.beforeEach(() => { test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the function on made-up files.'); test.setTimeout(240_000); });

type Case = [name: string, file: Word];
type Parts = NonNullable<Word['parts']>;
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const STRICT = 'http://purl.oclc.org/ooxml/officeDocument/relationships';
const OD = 'application/vnd.openxmlformats-officedocument.';
const ODTTF = `${OD}obfuscatedFont`; const TTF = 'application/x-fontdata'; const PRINT = `${OD}wordprocessingml.printerSettings`;
const DRAWING = '<svg xmlns="http://www.w3.org/2000/svg"><script>a()</script><rect width="9" height="9"/></svg>';
/** Plain bytes: nothing in the part itself can be what refuses the file. */
const BYTES = noise(300, 516);

/** The three parts nobody looks into, in every file of these tests. */
const unread = (data: string | Buffer = BYTES): Parts => [
  { name: 'word/fonts/font1.odttf', body: data, type: ODTTF }, { name: 'word/fonts/a.ttf', body: data, type: TTF }, { name: 'word/printerSettings/printerSettings1.bin', body: data, type: PRINT },
];
const ODD: [what: string, target: string][] = [['an .odttf font', 'fonts/font1.odttf'], ['a .ttf font', 'fonts/a.ttf'], ['printer settings', 'printerSettings/printerSettings1.bin']];
const blip = (at: string, el = 'a:blip') => p(`<w:r><w:drawing><wp:inline><a:graphic><a:graphicData uri="x"><pic:pic><pic:blipFill><${el} ${at}/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`);
const pict = (inner: string) => p(`<w:r><w:pict><v:shape id="s1">${inner}</v:shape></w:pict></w:r>`);
/** A file whose document has this link, `rId50`, and (unless told otherwise) a picture that shows it. */
const linked = (type: string, target: string, o: { data?: string | Buffer; more?: string } = {}): Word => ({ links: [rel('rId50', type, target)], more: o.more ?? blip('r:embed="rId50"'), parts: unread(o.data) });
/** Another part with links of its own. */
const withPart = (name: string, kind: string, type: string, inner: string, ...list: string[]): Word => {
  const at = name.lastIndexOf('/') + 1;
  return { links: [rel('rId60', type, name.slice(at))], parts: [...unread(), { name, body: root(kind, inner), type: typeOf(type) }, { name: `${name.slice(0, at)}_rels/${name.slice(at)}.rels`, body: rels(...list) }] };
};

/** Sends every file and gives one line for each thing that is wrong. A refused file leaves nothing behind; a ready one keeps one file and its words. */
async function judge(cases: Case[], want: 'RISKY' | 'READY'): Promise<void> {
  const r = await check(cases.map(([name, file]) => ({ name, bytes: word(file), type: DOCX })));
  const wrong = (c: Checked): string[] => {
    const a = c.answers[0]!; const got = said(a); const list: string[] = [];
    if (got !== want) return [`${got}, not ${want}`];
    if (want === 'RISKY') {
      if (c.files.length || a.calls.some((k) => k.service === 's3' && k.write)) list.push('a refused file was kept');
      if (c.words.length) list.push('words of a refused file were kept');
      if (c.row['state'] !== 'REFUSED' || c.row['code'] !== 'RISKY' || c.row['file']) list.push(`the row says ${JSON.stringify(c.row)}`);
      return list;
    }
    if (c.files.length !== 1) list.push(`${c.files.length} files kept`);
    const f = c.words.length ? flat(textOf(c)) : '';
    for (const w of SICK_LINES) if (!f.includes(w)) list.push(`"${w}" is not in the words`);
    return list;
  };
  expect(r.checked).toHaveLength(cases.length);
  expect(r.checked.flatMap((c) => wrong(c).map((x) => `${c.ask.name}: ${x}`))).toEqual([]);
}

test('AC-1 a link that is not the part\'s own kind, to a font or to printer settings, is refused', async () => {
  const thumb = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail';
  await judge([
    ...ODD.flatMap(([what, to]): Case[] => [
      [`a picture link to ${what} that holds a drawing with a script`, linked('image', to, { data: DRAWING })],
      [`a picture link to ${what} that holds plain bytes`, linked('image', to)],
      [`a picture link to ${what}, used by no picture`, linked('image', to, { more: '' })],
      [`a picture link of the strict kind to ${what}`, linked(`${STRICT}/image`, to)],
      [`a link of Microsoft's own picture kind to ${what}`, linked('http://schemas.microsoft.com/office/2007/relationships/hdphoto', to)],
      ...['header', 'theme', 'hyperlink', 'customXml', 'madeUpKind', 'fonts', 'fontTable', 'xfont', 'font/image', 'printerSettings/image'].map((k): Case => [`a link of the kind ${k} to ${what}`, linked(k, to, { more: '' })]),
      [`a thumbnail link to ${what}`, { parts: unread(), swap: { '_rels/.rels': rels(rel('rId1', 'officeDocument', 'word/document.xml'), rel('rId2', thumb, `word/${to}`)) } }],
      [`a picture link in a header to ${what}`, withPart('word/header1.xml', 'hdr', 'header', blip('r:embed="rId1"'), rel('rId1', 'image', to))],
      [`a picture link in the footnotes to ${what}`, withPart('word/footnotes.xml', 'footnotes', 'footnotes', `<w:footnote w:id="1">${blip('r:embed="rId1"')}</w:footnote>`, rel('rId1', 'image', to))],
      [`a picture link to ${what} that a right link leads to as well`, { ...linked('image', to, { more: '' }), links: [rel('rId49', to.endsWith('.bin') ? 'printerSettings' : 'font', to), rel('rId50', 'image', to)] }],
      [`a picture link to ${what} in a links part of nothing`, { parts: [...unread(), { name: 'word/_rels/nothing.xml.rels', body: rels(rel('rId1', 'image', to)) }] }],
    ]),
    ['a font link to printer settings', linked('font', 'printerSettings/printerSettings1.bin', { more: '' })],
    ['a printer settings link to an .odttf font', linked('printerSettings', 'fonts/font1.odttf', { more: '' })], ['a printer settings link to a .ttf font', linked('printerSettings', 'fonts/a.ttf', { more: '' })],
  ], 'RISKY');
});

test('AC-2 other ways to write the same target are refused', async () => {
  const cut = (to: string): [string, string] => { const i = to.lastIndexOf('.'); return [to.slice(0, i), to.slice(i + 1)]; };
  await judge(ODD.flatMap(([what, to]) => {
    const [name, end] = cut(to); const code = (c: string) => `%${c.charCodeAt(0).toString(16)}`;
    return [
      to.toUpperCase(), `/word/${to}`, `../word/${to}`, `./${to}`, `media/../${to}`, `${name}%2E${end}`, `${name}%2e${end}`, `${name}.${code(end[0]!)}${end.slice(1)}`, `${name}&#46;${end}`, `${name}&#x2E;${end}`, `${to}?a`, `${to}#a`, `${to}?a.png`, `${to}#a.png`, `${to}%3Fa`, `${to}%23a`,
      `${to}.`, `${to}%20`, `${to}/`, `${to}/x/..`, `${to}/b.png/..`, `${to}/x/%2E%2E`, `${name}.${end[0]}&#10;${end.slice(1)}`, `${name}.${end[0]}&#9;${end.slice(1)}`, `${name}.${end[0]}%0A${end.slice(1)}`,
      `${name}.${end[0]}&#13;${end.slice(1)}`, `${name}.${end[0]}%0D${end.slice(1)}`, `${name}%2E${code(end[0]!)}${end.slice(1)}`, `${to}?/../../media/image1.png`, `${to}#/../../media/image1.png`, `${to};`,
    ].map((t): Case => [`${what}, written ${t}`, linked('image', t)]);
  }), 'RISKY');
});

test('AC-3 a picture that names a font link or a printer settings link is refused', async () => {
  const own: [string, string, string][] = [['a font link', 'font', 'fonts/font1.odttf'], ['a .ttf font link', 'font', 'fonts/a.ttf'], ['a printer settings link', 'printerSettings', 'printerSettings/printerSettings1.bin']];
  const svgBlip = '<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rId50"/>';
  const uses: [string, string][] = [
    ['blip r:embed', blip('r:embed="rId50"')], ['blip r:link', blip('r:link="rId50"')], ['blip r:embed in other capitals', blip('r:embed="RID50"')], ['blip r:embed with a space', blip('r:embed=" rId50 "')], ['svgBlip', p(`<w:r><w:drawing><a:ext uri="x">${svgBlip}</a:ext></w:drawing></w:r>`)],
    ['imagedata r:id', pict('<v:imagedata r:id="rId50"/>')], ['imagedata r:pict', pict('<v:imagedata r:pict="rId50"/>')], ['imagedata o:relid', pict('<v:imagedata o:relid="rId50"/>')], ['v:fill', pict('<v:fill r:id="rId50" type="frame"/>')], ['v:stroke', pict('<v:stroke r:id="rId50"/>')],
    ['an element nobody knows', p('<w:r><w:madeUp r:id="rId50"/></w:r>')],
  ];
  const fonts = (inner: string, ...list: string[]) => withPart('word/fontTable.xml', 'fonts', 'fontTable', inner, ...list);
  await judge([
    ...own.flatMap(([what, type, to]) => uses.map(([use, more]): Case => [`${use} names ${what}`, linked(type, to, { more })])),
    ...own.map(([what, type, to]): Case => [`a picture in a header names ${what}`, withPart('word/header1.xml', 'hdr', 'header', blip('r:embed="rId1"'), rel('rId1', type, to))]),
    ['a picture in the font table names its font link', fonts(`<w:font w:name="a"><w:embedRegular r:id="rId1"/></w:font>${blip('r:embed="rId1"')}`, rel('rId1', 'font', 'fonts/font1.odttf'))],
    ['a picture names a font link of the strict kind', linked(`${STRICT}/font`, 'fonts/font1.odttf')], ['a picture names a font link written in capitals', linked(`${R}/FONT`, 'fonts/font1.odttf')],
    ...['embedRegular', 'embedBold', 'embedItalic', 'embedBoldItalic'].map((e): Case => [`${e} names printer settings`, fonts(`<w:font w:name="a"><w:${e} r:id="rId1"/></w:font>`, rel('rId1', 'printerSettings', 'printerSettings/printerSettings1.bin'))]),
    ['printerSettings names a font', { links: [rel('rId50', 'font', 'fonts/font1.odttf')], parts: unread(), main: body(TEXT).replace('<w:sectPr>', '<w:sectPr><w:printerSettings r:id="rId50"/>') }],
  ], 'RISKY');
});

test('AC-4 a font or printer settings typed as a picture, and a links part with a code in its name, are refused', async () => {
  const typed = (name: string, type: string): Case => [`${name} typed ${type}`, { parts: [{ name, body: BYTES, type }] }];
  await judge([
    typed('word/fonts/font1.odttf', 'image/x-font'), typed('word/fonts/a.ttf', 'image/x-font'), typed('word/fonts/a.ttf', 'IMAGE/X-FONT'), typed('word/printerSettings/printerSettings1.bin', 'image/x-printerSettings'),
    ['all .ttf typed image/x-font', { parts: [{ name: 'word/fonts/a.ttf', body: BYTES }], defaults: [['ttf', 'image/x-font']] }],
    ...['word/_rels/document%2Exml.rels', 'word/_rels/%64ocument.xml.rels'].map((name): Case => [`a harmless links part named ${name}`, { parts: [{ name, body: rels(rel('rId1', 'styles', 'styles.xml')) }] }]),
  ], 'RISKY');
});

test('AC-5 guard: ordinary files with fonts and printer settings are ready', async () => {
  const STYLES = ['embedRegular', 'embedBold', 'embedItalic', 'embedBoldItalic'];
  const table = (end: string, type: string, o: { kind?: string; dir?: string; data?: string | Buffer } = {}): Word => ({
    links: [rel('rId60', 'fontTable', 'fontTable.xml')],
    parts: [
      { name: 'word/fontTable.xml', body: root('fonts', `<w:font w:name="Marigold Sans">${STYLES.map((e, i) => `<w:${e} r:id="rId${i + 1}" w:fontKey="{0000000${i}-0000-0000-0000-000000000000}"/>`).join('')}</w:font>`), type: typeOf('fontTable') },
      { name: 'word/_rels/fontTable.xml.rels', body: rels(...STYLES.map((_e, i) => rel(`rId${i + 1}`, o.kind ?? 'font', `${o.dir ?? 'fonts/'}font${i + 1}.${end}`))) },
      ...STYLES.map((_e, i) => ({ name: `word/fonts/font${i + 1}.${end}`, body: o.data ?? noise(300, 60 + i), type })),
    ],
  });
  const printed = (data: string | Buffer = BYTES, kind = 'printerSettings', type = PRINT): Word => ({ links: [rel('rId70', kind, 'printerSettings/printerSettings1.bin')], main: body(TEXT + blip('r:embed="rId3"')).replace('<w:sectPr>', '<w:sectPr><w:printerSettings r:id="rId70"/>'), parts: [{ name: 'word/printerSettings/printerSettings1.bin', body: data, type }] });
  const word97 = table('odttf', ODTTF);
  const xml = `${HEAD}<PrintSettings><svg/></PrintSettings>`;
  await judge([
    ['fonts as Word saves them', word97], ['fonts as Google Docs saves them', table('ttf', TTF)], ['fonts typed application/x-font-ttf', table('ttf', 'application/x-font-ttf')], ['fonts typed font/ttf', table('ttf', 'font/ttf')],
    ['fonts with the strict kind of link', table('odttf', ODTTF, { kind: `${STRICT}/font` })], ['fonts with whole addresses', table('odttf', ODTTF, { dir: '/word/fonts/' })],
    ['printer settings', printed()], ['printer settings with the strict kind of link', printed(BYTES, `${STRICT}/printerSettings`)],
    ['fonts, printer settings and a picture together', { ...printed(), links: [...printed().links!, ...word97.links!], parts: [...printed().parts!, ...word97.parts!] }],
    // What the part holds is never the reason (spec rule 5).
    ['fonts whose bytes start with <', table('odttf', ODTTF, { data: Buffer.concat([Buffer.from('<'), BYTES]) })], ['fonts whose bytes start as a squeezed file does', table('ttf', TTF, { data: Buffer.concat([Buffer.from('1f8b', 'hex'), BYTES]) })],
    ['printer settings that are XML', printed(xml)], ['printer settings that are XML in UTF-16', printed(Buffer.from(`\ufeff${xml}`, 'utf16le'))],
    ['fonts and printer settings that no link leads to', { parts: unread() }],
    ['a picture named fonts.ttf.png', { links: [rel('rId50', 'image', 'media/fonts.ttf.png')], more: blip('r:embed="rId50"'), parts: [{ name: 'word/media/fonts.ttf.png', body: noise(300, 71) }] }], ['pictures named binder.png and ttf.png', { links: [rel('rId50', 'image', 'media/binder.png'), rel('rId51', 'image', 'media/ttf.png')], more: blip('r:embed="rId50"') + blip('r:embed="rId51"'), parts: ['binder', 'ttf'].map((n, i) => ({ name: `word/media/${n}.png`, body: noise(300, 72 + i) })) }],
    ['web links that end in .bin and .ttf', { links: [out('rId50', 'https://marigold.example/a.bin'), out('rId51', 'https://marigold.example/a.ttf')], more: p('<w:hyperlink r:id="rId50"><w:r><w:t>a</w:t></w:r></w:hyperlink><w:hyperlink r:id="rId51"><w:r><w:t>b</w:t></w:r></w:hyperlink>') + line('The fonts are at a.ttf and a.bin.') }],
  ], 'READY');
});
