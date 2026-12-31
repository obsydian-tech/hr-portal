import { deflateSync, gzipSync } from 'node:zlib';
import { ON_DEV, expect, test } from './support/fixtures';
import { MB, noise } from './support/nh-463/pdf';
import { SICK_LINES, code, line, mark, p, t, word, type Word } from './support/nh-463/word';
import { DOCX, check, flat, said, textOf, type Checked } from './support/nh-463/world';

/**
 * NH-513 (red): a drawing (SVG) in a Word policy may hold only what is on a list, so that no spelling of "load this from the web" gets through.
 * Spec onboarding-cards/specs/NH-513.md, sections 4 and 6; what these tests pin beyond it is in cards/nh-513.md (T-513.n).
 *
 * Every picture lies in a whole Word file that goes through the real call, `POST /v1/help-desk/uploads/{id}/check`, of the function as the build script makes it
 * (NH-463's helpers, unchanged). The tests look at the answer, the kept file and the rows. How the check is written inside is free.
 * They run once, at 1280, before merge, with no browser. Tests named "guard" are green before the build, on purpose (spec section 6).
 */
test.beforeEach(() => { test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the function on made-up files.'); test.setTimeout(240_000); });

type Case = [name: string, file: Word];
const SVG = 'http://www.w3.org/2000/svg';
const WEB = 'http://www.w3.org/1999/xhtml';
const U = 'http://evil.example/x';
const RECT = '<rect width="9" height="9"/>';
const svg = (inner: string, attrs = '') => `<svg xmlns="${SVG}" xmlns:xlink="http://www.w3.org/1999/xlink"${attrs}>${inner}</svg>`;
/** No type of its own: the file's list gives one type for all parts with that ending. */
const BY_ENDING = 'by its ending';
const part = (body: string | Buffer, name = 'word/media/a.svg', type = 'image/svg+xml', more: Word = {}): Word => ({ ...more, parts: [{ name, body, ...(type === BY_ENDING ? {} : { type }) }] });
/** `k:` stands for Inkscape's own notes. */
const NOTE = ' xmlns:k="http://www.inkscape.org/namespaces/inkscape"';
/** One case for each piece put inside a drawing; the name is the piece itself. */
const inside = (...pieces: string[]): Case[] => pieces.map((x) => [x, part(svg(x + RECT))]);
/** One case for each attribute put on a rect. */
const on = (...attrs: string[]): Case[] => attrs.map((x) => [`<rect ${x}/>`, part(svg(`<rect ${x}/>`))]);

const LONGEST = 29_000; // NH-463: what one check may take
/** Sends every file and gives one line for each thing that is wrong. A refused file leaves nothing behind; a ready one keeps one file and its words. */
async function judge(cases: Case[], want: 'RISKY' | 'READY', words: string[] = SICK_LINES): Promise<void> {
  const r = await check(cases.map(([name, file]) => ({ name, bytes: word(file), type: DOCX })));
  const wrong = (c: Checked): string[] => {
    const a = c.answers[0]!; const got = said(a); const out: string[] = [];
    if (got !== want) return [`${got}, not ${want}`];
    if (a.ms > LONGEST) out.push(`took ${Math.round(a.ms)} ms`);
    if (want === 'RISKY') {
      if (c.files.length || a.calls.some((k) => k.service === 's3' && k.write)) out.push('a refused file was kept');
      if (c.words.length) out.push('words of a refused file were kept');
      if (c.row['state'] !== 'REFUSED' || c.row['code'] !== 'RISKY' || c.row['file']) out.push(`the row says ${JSON.stringify(c.row)}`);
      return out;
    }
    if (c.files.length !== 1) out.push(`${c.files.length} files kept`);
    const f = c.words.length ? flat(textOf(c)) : '';
    for (const w of words) if (!f.includes(w)) out.push(`"${w}" is not in the words`);
    return out;
  };
  expect(r.checked).toHaveLength(cases.length);
  expect(r.checked.flatMap((c) => wrong(c).map((x) => `${c.ask.name.slice(0, 160)}: ${x}`))).toEqual([]);
}

// ================================================================================================ AC-1

test('AC-1 an element that is not on the list is refused: scripts, animations, page code, other spellings, other namespaces', async () => {
  const s = (inner: string) => part(`<s:svg xmlns:s="${SVG}">${inner}</s:svg>`);
  const web = [
    '<h:script>a()</h:script>', '<h:img srcset="a.png 1x"/>', '<h:video poster="a.png"/>', '<h:iframe srcdoc="a"/>', '<h:meta http-equiv="refresh" content="0;url=a"/>', '<h:style>p{color:red}</h:style>', '<h:p>a</h:p>',
    '<h:g/>', // a name from the list, in a web page's namespace
  ].map((x) => x.replace(/^<h:(\w+)/, `<h:$1 xmlns:h="${WEB}"`));
  await judge([
    // Nothing in them loads anything, so that only the element's own name can be what refuses it.
    ...inside(
      '<script>a()</script>', '<script/>', '<set attributeName="fill" to="red"/>', '<animate attributeName="x" to="1"/>', '<animateTransform attributeName="transform" type="scale" to="1"/>', '<animateMotion path="M0 0"/>', '<animateColor attributeName="fill" to="red"/>',
      '<foreignObject/>', '<foreignObject width="9" height="9"><text>a</text></foreignObject>', '<font-face-uri/>', '<discard/>', '<handler>a</handler>', '<iframe/>', '<audio/>', '<madeupname/>',
      '<Script>a()</Script>', '<SCRIPT/>', '<Set/>', '<foreignobject/>', '<Rect/>',
    ),
    ['a script deep in the drawing', part(svg('<defs><g><symbol><g><script>a()</script></g></symbol></g></defs>'))],
    ['a script inside metadata', part(svg('<metadata><script>a()</script></metadata>'))],
    ...['script', 'set', 'animate', 'animateTransform', 'animateMotion', 'foreignObject'].map((n): Case => [`<s:${n}> under a prefix`, s(`<s:${n}/>`)]),
    ['<script> in a drawing with no namespace', part('<svg><script>a()</script></svg>')],
    ['a script under Inkscape\'s prefix, which stands for the drawing\'s own namespace', part(svg('<inkscape:script>a()</inkscape:script>', ` xmlns:inkscape="${SVG}"`))],
    ['a web page picture under Inkscape\'s prefix', part(svg('<inkscape:img srcset="a.png 1x"/>', ` xmlns:inkscape="${WEB}"`))],
    ...inside(...web), ...inside(...web.map((x) => `<metadata>${x}</metadata>`)), ...inside(`<script xmlns="${WEB}">a()</script>`, `<style xmlns="${WEB}">p{color:red}</style>`),
    // Inside each element that is allowed, and inside each drawing program's note: nothing is a place where the list stops counting. (<style> is AC-2's.)
    ...['<script>a()</script>', `<h:img xmlns:h="${WEB}" srcset="a.png 1x"/>`].flatMap((x) => [
      ...inside(...NAMES.filter((n) => n !== 'style').map((n) => `<${n}>${x}</${n}>`)), ...NOTES.map(([n, y]): Case => [`${x} inside a note of ${n}`, part(svg(`<k:a>${x}</k:a>`, ` xmlns:k="${y}"`))]),
      [`${x} deep inside a note`, part(svg(`<metadata><k:a><k:b><g><a>${x}</a></g></k:b></k:a></metadata>`, NOTE))] as Case,
    ]),
    ['a web page as the drawing itself', part(`<html xmlns="${WEB}"><body>a</body></html>`)],
    ['a script as the drawing itself', part(`<script xmlns="${SVG}">a()</script>`)], ['a web page with nothing in it as the drawing itself', part(`<html xmlns="${WEB}"/>`)],
    ...['http://unknown.example/ns', 'http://www.w3.org/1998/Math/MathML', `${SVG}/`, 'http://www.inkscape.org/namespaces/inkscape/other'].map((n): Case => [`an element of the namespace ${n}`, part(svg(`<z:g xmlns:z="${n}"/>`))]),
  ], 'RISKY');
});

// ================================================================================================ AC-2

const HIDING = ['/* url(# */', '/* url(#a */', '/* url("#a */', '/* url(data:image/png */', 'a{--a:"url(#";}', "a{--a:'url(#';}"];
test('AC-2 style text: an element or a comment inside it, and a harmless url( in front of a real one, are refused', async () => {
  const style = (x: string, attrs = ''): Case => [`style: ${x}`, part(svg(`<style${attrs}>${x}</style>${RECT}`))];
  await judge([
    style(`@im<style></style>port "${U}";`), style(`rect{fill:u<style></style>rl(${U})}`), style(`<style>@im</style>port "${U}";`),
    // harmless ones: any element, any comment
    ...['<style>rect{fill:red}</style>', 'rect{fill:red}<style/>', '<title>a</title>', '<g/>rect{fill:red}', '<tspan>rect{fill:red}</tspan>', '<!-- a -->', 'rect{fill:red}<!-- a -->', '<!-- rect{fill:red} -->', '<!---->rect{fill:red}'].map((x) => style(x)),
    ['a comment in a style under a prefix', part(`<s:svg xmlns:s="${SVG}"><s:style>rect{fill:red}<!-- a --></s:style></s:svg>`)],
    ['a comment in a style inside a note', part(svg('<k:a><style>rect{fill:red}<!-- a --></style></k:a>', NOTE))],
    ['a drawing program\'s note in a style', part(svg('<style><inkscape:grid/></style>', ' xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"'))],
    ...HIDING.map((h) => style(`${h} rect{fill:url(${U}#a)}`)), style(`/* url(#\n */\nrect{\nfill : URL( "${U}#a" )}`), style(`rect{stroke:url(#a);--a:"url(#";fill:url(${U}#a)}`),
  ], 'RISKY');
});

test('AC-2 guard: CSS codes and cut words in style text stay refused', async () => {
  const style = (x: string): Case => [`style: ${x}`, part(svg(`<style>${x}</style>${RECT}`))];
  await judge([
    style(`@\\69mport "${U}";`), style(`@\\000069 mport url(${U});`), style(`rect{fill:u\\72l(${U})}`), style(`rect{fill:\\75 rl(${U})}`),
    style(`@im<!-- -->port "${U}";`), style(`@im<g/>port "${U}";`), style(`rect{fill:u<!-- a -->rl(${U})}`), style(`rect{fill:url<!-- a -->(${U})}`),
    ...HIDING.flatMap((h) => [style(`${h} @import "${U}";`), style(`${h} @import url(${U});`)]),
  ], 'RISKY');
});

// ================================================================================================ AC-3

const PAINT = ['fill', 'stroke', 'mask', 'filter', 'clip-path', 'marker-end'];
test('AC-3 attributes: a CSS code, a hidden second url(, a script name and a moved base are refused', async () => {
  await judge([
    ...on(...PAINT.map((n) => `${n}="u\\72l(${U}#a)"`)), ...on('fill="\\72 ed"', 'cursor="u\\72l(a.png),auto"', 'marker="\\6eone"', 'fill="&#92;72 ed"'),
    ...on(...["--a:'url(#';", '--a:&quot;url(#&quot;;', '/* url(# */', '/* url(data:image/png */', 'stroke:url(#a);--a:&quot;url(#&quot;;'].map((h) => `style="${h}fill:url(${U}#a)"`)), ...on(`fill="/* url(# */ url(${U}#a)"`, `mask="/*url(#a*/url('${U}#a')"`),
    ...on('onload="a()"', 'onclick="a()"', 'ONLOAD="a()"', 'onbegin="a()"', 'onmadeup=""'), ['onload on the drawing itself', part(svg(RECT, ' onload="a()"'))], ['onload on a rect inside a note', part(svg('<k:a><rect onload="a()"/></k:a>', NOTE))], ['a CSS code on a rect inside a note', part(svg('<k:a><rect fill="\\72 ed"/></k:a>', NOTE))],
    ['onload under a prefix\'s element', part(`<s:svg xmlns:s="${SVG}"><s:g onload="a()"/></s:svg>`)],
    ...on(`xml:base="${U}"`, 'xml:base="a.svg"'), ['xml:base on the drawing itself', part(svg('<use href="#a"/>', ` xml:base="${U}"`))], ['xml:base on a drawing program\'s note', part(svg(`<k:a xml:base="${U}"/>`, ' xmlns:k="http://www.inkscape.org/namespaces/inkscape"'))],
  ], 'RISKY');
});

test('AC-3 guard: a CSS code in a style value, and an address outside the file, stay refused', async () => {
  await judge(on(`style="fill:u\\72l(${U}#a)"`, 'style="fill:\\72 ed"', `fill="url(${U}#a)"`, `fill="url(#a) url(${U}#a)"`, `style="fill:url(#a);stroke:url(${U}#a)"`, `href="${U}"`, `xlink:href="${U}"`, `src="${U}"`, 'fill="image-set(\'a.png\' 1x)"'), 'RISKY');
});

// ================================================================================================ AC-4

const utf16 = (s: string, big: boolean, bom: boolean) => { const b = Buffer.from((bom ? '\ufeff' : '') + s, 'utf16le'); return big ? b.swap16() : b; };
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', emf: 'image/x-emf', wmf: 'image/x-wmf', wdp: 'image/vnd.ms-photo' };
const REAL = realPictures();

test('AC-4 endings: a drawing under another ending is refused, whatever its type says and however it is packed', async () => {
  const ok = svg(RECT); const named = (end: string, type: string, body: string | Buffer = ok): Case => [`a drawing as a.${end}, typed ${type}`, part(body, `word/media/a.${end}`, type)];
  const png = (what: string, body: string | Buffer): Case => [`${what}, named and typed as PNG`, part(body, 'word/media/a.png', BY_ENDING)];
  const swapTypes = (end: string, type: string) => `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/media/a${end}" ContentType="${type}"/></Types>`;
  await judge([
    // the type says SVG
    named('png', 'image/svg+xml'), named('gif', 'image/svg+xml'), named('xml', 'image/svg+xml'), named('rels', 'image/svg+xml'), named('PNG', 'IMAGE/SVG+XML'),
    ...['image/svg+xml', 'image/svg+xml; charset=utf-8', 'image/svg'].map((y): Case => [`a real PNG typed ${y}`, part(REAL['png']!, 'word/media/a.png', y)]), ['code that is not a drawing, as a.xml typed image/svg+xml', part('<a/>', 'word/media/a.xml')],
    ['a real GIF, all GIFs typed image/svg+xml', part(REAL['gif']!, 'word/media/a.gif', BY_ENDING, { defaults: [['gif', 'image/svg+xml']] })],
    ['a drawing as a.png, typed SVG under the name a%2Epng', part(ok, 'word/media/a.png', BY_ENDING, { swap: { '[Content_Types].xml': swapTypes('%2Epng', 'image/svg+xml') } })],
    // the type says a picture, the part holds a drawing
    ...Object.entries(TYPES).map(([end, type]) => named(end, type)),
    png('a drawing after a byte-order mark', `\ufeff${ok}`), png('a drawing after <?xml', `<?xml version="1.0"?>${ok}`), png('a drawing after a comment', `<!-- a -->${ok}`),
    png('a drawing in UTF-16 with a mark', utf16(ok, false, true)), png('a drawing in UTF-16 with a mark, high byte first', utf16(ok, true, true)), png('a drawing in UTF-16, no mark', utf16(ok, false, false)), png('a drawing in UTF-16, no mark, high byte first', utf16(ok, true, false)),
    png('a drawing after a space', ` ${ok}`), png('a drawing after a line break and a tab', `\r\n\t${ok}`), png('a drawing after 5,000 spaces', ' '.repeat(5_000) + ok), png('a drawing after 70,000 line breaks', '\n'.repeat(70_000) + ok), png('a drawing after 2 MB of spaces and line breaks', ' \r\n\t'.repeat(MB / 2) + ok),
    png('a drawing in UTF-16 after 5,000 spaces', utf16(' '.repeat(5_000) + ok, false, true)), png('a drawing after 5,000 zero bytes', Buffer.concat([Buffer.alloc(5_000), Buffer.from(ok)])),
    png('a squeezed (gzip) drawing', gzipSync(ok)), named('jpg', 'image/jpeg', gzipSync(ok)), named('emf', 'image/x-emf', gzipSync(ok)),
    // the type says XML, the part is a drawing
    ...['a.xml', 'a.rels', '_rels/a.xml.rels'].map((n): Case => [`a drawing as ${n}, typed application/xml`, part(ok, `word/media/${n}`, 'application/xml')]),
    ['a drawing as a.rels, typed as links', part(ok, 'word/media/a.rels', BY_ENDING)], ['a drawing as a.rels, with a script', part(svg('<script>a()</script>'), 'word/media/a.rels', 'application/xml')],
    ...['xml', 'rels'].flatMap((end): Case[] => [
      [`a drawing under a prefix as a.${end}`, part(`<s:svg xmlns:s="${SVG}"><s:rect/></s:svg>`, `word/media/a.${end}`, 'application/xml')], [`a drawing with no namespace as a.${end}`, part('<svg><rect/></svg>', `word/media/a.${end}`, 'application/xml')],
      [`a drawing after a comment as a.${end}`, part(`<?xml version="1.0"?>\n<!-- a -->\n${ok}`, `word/media/a.${end}`, 'application/xml')],
    ]),
    ['a drawing under the name of a theme', part(ok, 'word/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml')],
  ], 'RISKY');
});

test('AC-4 guard: an .svg part typed as another picture is still read as a drawing', async () => {
  await judge([['a drawing that loads a picture, as a.svg typed image/png', part(svg(`<image href="${U}"/>`), 'word/media/a.svg', 'image/png')]], 'RISKY');
});

// ================================================================================================ AC-5

/** The beginnings of real pictures, the PNG whole. Two hold text code further on, as cameras and drawing programs write it. */
function realPictures(): Record<string, Buffer> {
  const b = (hex: string, ...rest: (Buffer | string)[]) => Buffer.concat([Buffer.from(hex, 'hex'), ...rest.map((x) => Buffer.from(x as string))]);
  const chunk = (kind: string, data: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]); let c = ~0; for (const x of body) { c ^= x; for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } const crc = Buffer.alloc(4); crc.writeUInt32BE(~c >>> 0); return Buffer.concat([n, body, crc]); };
  const xmp = '<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><svg/></x:xmpmeta>';
  return {
    png: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', Buffer.from('00000001000000010802000000', 'hex')), chunk('iTXt', Buffer.from(`XML:com.adobe.xmp\0\0\0\0\0${xmp}`)), chunk('IDAT', deflateSync(Buffer.alloc(4))), chunk('IEND', Buffer.alloc(0))]),
    jpg: b('ffd8ffe000104a46494600010100000100010000ffe10060', `http://ns.adobe.com/xap/1.0/\0${xmp}`, noise(300, 21)), jpeg: b('ffd8ffe1001845786966000049492a0008000000', noise(300, 22)), gif: b('47494638396101000100800000ffffff0000002c00000000010001000002024401003b'),
    bmp: b('424d3a0000000000000036000000280000000100000001000000010018000000000004000000', noise(40, 23)), tif: b('49492a0008000000', noise(300, 24)), tiff: b('4d4d002a00000008', noise(300, 25)),
    emf: b('010000006c000000000000000000000009000000090000000000000000000000ff000000ff00000020454d4600000100', noise(300, 26)), wmf: b('d7cdc69a000000000000090009006000000000009d57010009000003', noise(300, 27)), wdp: b('4949bc0108000000', noise(300, 28)),
  };
}

const NAMES = 'g defs symbol use switch view title desc metadata path rect circle ellipse line polyline polygon text tspan tref textPath image marker pattern clipPath mask linearGradient radialGradient stop filter feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence font font-face font-face-name font-face-src glyph missing-glyph hkern vkern flowRoot flowRegion flowPara flowSpan a style svg'.split(' ');
const NOTES: [string, string][] = [
  ['Inkscape', 'http://www.inkscape.org/namespaces/inkscape'], ['Sodipodi', 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd'], ['RDF', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'], ['Dublin Core', 'http://purl.org/dc/elements/1.1/'],
  ['Creative Commons, new', 'http://creativecommons.org/ns#'], ['Creative Commons, old', 'http://web.resource.org/cc/'], ['Sketch', 'http://www.bohemiancoding.com/sketch/ns'], ['Visio', 'http://schemas.microsoft.com/visio/2003/SVGExtensions/'],
];
const DRAWING = svg(`<title>Where to report</title><desc>a</desc><defs>
<linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" style="stop-color:#00f"/></linearGradient><radialGradient id="r" xlink:href="#g"/><filter id="f"><feGaussianBlur stdDeviation="2"/><feOffset dx="1"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<mask id="m"><rect width="9" height="9" fill="#fff"/></mask><clipPath id="c"><circle r="4"/></clipPath><marker id="e"><path d="M0 0L9 4"/></marker><pattern id="p" width="2" height="2"><path d="M0 0h1"/></pattern><path id="t" d="M0 9h90"/><symbol id="s"><rect width="2" height="2"/></symbol></defs>
<g filter="url(#f)" mask="url(#m)" clip-path="url( '#c' )"><rect class="a" fill="url(#g)" stroke="url(&quot;#r&quot;)" width="9" height="9"/><path d="M0 0h9" marker-end="url(#e)" fill="url(#p) red"/></g><text><textPath href="#t">Turn on the light</textPath></text><use xlink:href="#s" x="4"/>`, ' viewBox="0 0 90 90"');
const INKSCAPE = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Created with Inkscape (http://www.inkscape.org/) -->
<svg width="210mm" viewBox="0 0 210 297" version="1.1" id="svg5" inkscape:version="1.2.2" sodipodi:docname="C:\\policies\\plan.svg" inkscape:export-filename="C:\\Users\\hr\\url\\plan.png" xmlns:inkscape="${NOTES[0]![1]}" xmlns:sodipodi="${NOTES[1]![1]}" xmlns="${SVG}" xmlns:svg="${SVG}" xmlns:rdf="${NOTES[2]![1]}" xmlns:cc="${NOTES[4]![1]}" xmlns:dc="${NOTES[3]![1]}">
<sodipodi:namedview id="base" pagecolor="#ffffff" showgrid="false" inkscape:zoom="0.7"><inkscape:grid type="xygrid" only_selected="false" path="C:\\grids\\a"/></sodipodi:namedview>
<metadata><rdf:RDF><cc:Work rdf:about=""><dc:format>image/svg+xml</dc:format><dc:type rdf:resource="http://purl.org/dc/dcmitype/StillImage"/><license xmlns="${NOTES[4]![1]}" rdf:resource="http://creativecommons.org/licenses/by/4.0/"/></cc:Work></rdf:RDF></metadata>
<g inkscape:label="Layer 1" inkscape:groupmode="layer" id="layer1"><path style="fill:none;stroke:#000" d="M 1,1 9,9" sodipodi:nodetypes="cc" inkscape:connector-curvature="0"/><svg:rect width="9" height="9"/></g></svg>`;

test('AC-5 guard: ordinary drawings and pictures are ready', async () => {
  await judge([
    ['gradients, filter, mask, clip path, marker, pattern, text on a path and use', part(DRAWING)], ['the same, after a byte-order mark', part(`\ufeff${DRAWING}`)], ['as Inkscape saves it', part(INKSCAPE)],
    ...NAMES.map((n): Case => [`<${n}>, by itself, under a prefix and with no namespace`, { parts: [svg(`<${n}/>`), `<s:svg xmlns:s="${SVG}"><s:${n}/></s:svg>`, `<svg><${n}/></svg>`].map((body, i) => ({ name: `word/media/a${i}.svg`, body, type: 'image/svg+xml' })) }]),
    ...NOTES.map(([n, y]): Case => [`notes of ${n}`, part(svg(`<k:anything only_selected="false" path="C:\\a">C:\\b<k:script/></k:anything>${RECT}`, ` xmlns:k="${y}"`))]),
    ...on('fill="url(#a) url(#b) red"', 'style="fill:url(#a);stroke:url(&quot;#a&quot;);mask:url( \'#b\' )"', 'fill="url(data:image/png;base64,AAAA)"', 'data-name="C:\\a"', 'aria-label="a \\ b"', 'id="a\\b"', 'class="a\\b"', 'inkscape:label="C:\\a" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"', 'k:onload="a" xmlns:k="http://www.inkscape.org/namespaces/inkscape"', 'font-family="Onyx"'),
    ...inside('<image href="data:image/png;base64,AAAA"/>', '<image xlink:href="data:image/png;base64,AAAA"/>', '<image href="data:image/svg+xml;base64,AAAA"/>', '<use href="#a"/>',
      '<style>/* a note */ rect{fill:url(#a);stroke:url("#a")} /* url(#b) */</style>', '<style>rect{fill:url(data:image/png;base64,AAAA)}</style>', '<style type="text/css">.a{fill:url(\'#a\')} .b{fill:url( "#b" )}</style>',
      '<!-- a comment --><style>rect{fill:red}</style><!-- <script/> url(http://a.example) -->', '<text>C:\\policies\\leave</text>', '<g><!-- a --></g><text>script, set and onload are only words here</text>', '<rect fill="red"/><style/>'),
    ['a drawing with no namespace', part('<svg><style>rect{fill:url(#a)}</style><g><rect/></g></svg>')],
    ...Object.entries(TYPES).map(([end, type]): Case => [`a real beginning of a .${end}`, part(REAL[end]!, `word/media/b.${end}`, type)]), ['an ordinary WMF without the extra header', part(Buffer.concat([Buffer.from('010009000003', 'hex'), noise(300, 29)]), 'word/media/b.wmf', TYPES['wmf'])],
    ['an XML part that is not a drawing', part(`<a><b>svg</b><c svg="a\\b" onload="a"/></a>`, 'customXml/item1.xml', 'application/xml')],
  ], 'READY');
});

// ================================================================================================ AC-6

test('AC-6 guard: comments in the document do not touch its words or its fields', async () => {
  const more = line('A comment in the mid<!-- not this -->dle of a word.') + line('<!-- first -->Bring the <!-- a -->clinic<!-- b --> note.')
    + p(`${mark('begin')}${code(' PA<!-- a > b -->GE ')}${mark('separate')}${t('7')}${mark('end')}${t(' is the page')}`) + '<!-- <svg><script/></svg> -->';
  await judge([['comments in the document, beside a drawing', { ...part(DRAWING), more }]], 'READY', [...SICK_LINES, 'A comment in the middle of a word.', 'Bring the clinic note.', '7 is the page']);
});

test('AC-6 guard: 1,980 drawings, or one very large one, are ready in time; slow ones end in time', async () => {
  const many = Array.from({ length: 1_980 }, (_x, i) => ({ name: `word/media/d${i}.svg`, body: DRAWING, type: 'image/svg+xml' }));
  await judge([['1,980 drawings', { parts: many }], ['one drawing of 6 MB', part(svg('<g fill="url(#a)" style="stroke:url(#b)"><path d="M0 0L9 9"/></g>'.repeat(6 * MB / 64)))],
    ['one drawing with 50,000 lines of style text', part(svg(`<style>${Array.from({ length: 50_000 }, (_x, i) => `.a${i}{fill:url(#g);stroke:url("#h")}`).join('\n')}</style>${RECT}`))]], 'READY');
  const slow: Case[] = [
    ['4 MB of url( in a style', part(svg(`<style>${'url(#a '.repeat(4 * MB / 7)}</style>`))], ['4 MB of url( in a value', part(svg(`<rect fill="${'url(#'.repeat(4 * MB / 5)}"/>`))], ['4 MB of spaces after url(', part(svg(`<style>url(${' '.repeat(4 * MB)}</style>`))],
    ['4 MB of url and spaces', part(svg(`<style>${`url${' '.repeat(2_000)}`.repeat(2_000)}</style>`))], ['300,000 comments', part(svg('<!-- a -->'.repeat(300_000)))], ['8 MB of spaces as a PNG', part(Buffer.alloc(8 * MB, 0x20), 'word/media/a.png', BY_ENDING)], ['8 MB of zero bytes as a PNG', part(Buffer.alloc(8 * MB), 'word/media/a.png', BY_ENDING)],
  ];
  const r = await check(slow.map(([name, f]) => ({ name, bytes: word(f), type: DOCX })), 1);
  expect(r.checked.map((c) => `${c.ask.name}: ${c.answers[0]!.ms < LONGEST ? 'in time' : `${Math.round(c.answers[0]!.ms)} ms`}, ${/^(READY|RISKY|BROKEN)$/.test(said(c.answers[0]!)) ? 'answered' : said(c.answers[0]!)}`)).toEqual(slow.map(([n]) => `${n}: in time, answered`));
});
