import { createHash } from 'node:crypto';
import { MB, REL_TYPE, contentTypes, link, links, linksTo, mainLinks, NS, partText, zipOf, type ZPart } from '../nh-446.3/plain';

/**
 * NH-446.5 (child lock on nh-446.3): the Word files of the build review of PR 894 (faults B-1, B-2 and S-1), made with the plain makers of
 * support/nh-446.3/plain.ts. Every refused file is an ordinary file that saves, with one thing changed. Every name, address and line of
 * text is invented. Data only: the rules live in nh-446.5.spec.ts.
 */
export type File = [what: string, make: () => Buffer];

const DOC = 'word/document.xml'; const TYPES = '[Content_Types].xml'; const DOC_RELS = 'word/_rels/document.xml.rels';
const BASE = [TYPES, '_rels/.rels', DOC, DOC_RELS, 'word/styles.xml', 'word/settings.xml', 'docProps/core.xml', 'word/media/image1.png'];
type Doc = {
  /** Body text after the ordinary paragraph. */ body?: string;
  /** More parts. A part with no text gets an ordinary one for its name. */ add?: ZPart[];
  /** Links added to word/_rels/document.xml.rels. */ link?: string[];
  /** Changes the text of a part by name (it must change something). */ change?: Record<string, (s: string) => string>;
};
/** An ordinary .docx of eight parts, as the one of nh-446.3, its content types and links always those of the parts in it. */
const docx = (o: Doc = {}): Buffer => {
  const add = o.add ?? []; const names = [...BASE, ...add.map((x) => x.name)];
  return zipOf(names.map((n): ZPart => {
    const own = add.find((x) => x.name === n);
    if (own?.text !== undefined) return own;
    if (n.startsWith('word/media/')) return { name: n, data: Buffer.alloc(600, 7) };
    const s = n === TYPES ? contentTypes(names) : n === '_rels/.rels' ? mainLinks(names) : n === DOC_RELS ? links([...linksTo(names), ...(o.link ?? [])])
      : n === DOC ? partText(n).replace('<w:sectPr>', () => `${o.body ?? ''}<w:sectPr>`) : partText(n);
    const text = o.change?.[n]?.(s) ?? s;
    if (o.change?.[n] && text === s) throw new Error(`the change to ${n} changed nothing`);
    return { name: n, text };
  }));
};
const p = (inside: string, attrs = '') => `<w:p${attrs}>${inside}</w:p>`;
const t = (x: string) => `<w:r><w:t xml:space="preserve">${x}</w:t></w:r>`;
/** A field in pieces, its code split as given. */
const field = (...pieces: string[]) => p(`<w:r><w:fldChar w:fldCharType="begin"/></w:r>${pieces.map((x) => `<w:r><w:instrText xml:space="preserve">${x}</w:instrText></w:r>`).join('')}<w:r><w:fldChar w:fldCharType="separate"/></w:r>${t('x')}<w:r><w:fldChar w:fldCharType="end"/></w:r>`);
const simple = (instr: string) => p(`<w:fldSimple w:instr="${instr}">${t('x')}</w:fldSimple>`);
const range = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_x, i) => f(i));

// ================================================================================================ B-1: codes in a namespace

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'; const STRICT = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
const DDE = ' DDEAUTO c:\\\\windows\\\\system32\\\\cmd.exe &quot;/k calc.exe&quot; ';
/** A character as a numeric code of exactly `digits` digits. */
const dec = (c: string, digits: number) => `&#${String(c.charCodeAt(0)).padStart(digits, '0')};`;
const hex = (c: string, digits: number) => `&#x${c.charCodeAt(0).toString(16).toUpperCase().padStart(digits, '0')};`;
/** A hidden DDEAUTO field written with the prefix x, x bound (on the paragraph that holds it) to the namespace as it is written here. */
const hidden = (ns: string, quote = '"') => field(DDE).replaceAll('w:', 'x:').replace('<x:p>', () => `<x:p xmlns:x=${quote}${ns}${quote}>`);
const inBody = (what: string, ns: string, quote?: string): File => [what, () => docx({ body: hidden(ns, quote) })];

export const LONG_CODES: File[] = [
  ...[8, 9, 10, 20, 40].flatMap((n): File[] => [
    inBody(`a DDEAUTO field under x, the first slash of the Word namespace a decimal code of ${n} digits`, WORD.replace('/', dec('/', n))),
    inBody(`a DDEAUTO field under x, the first slash of the Word namespace a hex code of ${n} digits`, WORD.replace('/', hex('/', n))),
  ]),
  inBody('the last slash as a decimal code of 9 digits', WORD.replace('/main', `${dec('/', 9)}main`)),
  inBody('the colon as a hex code of 9 digits, in single quotes', WORD.replace(':', hex(':', 9)), "'"),
  inBody('a dot as a decimal code of 12 digits', WORD.replace('.', dec('.', 12))),
  inBody('every slash, dot and colon as a hex code of 16 digits', WORD.replace(/[/.:]/g, (c) => hex(c, 16))),
  inBody('the strict Word namespace, the first slash a hex code of 9 digits', STRICT.replace('/', hex('/', 9))),
  ['the Word namespace as the default one, the first slash a decimal code of 9 digits', () => docx({ body: field(DDE).replaceAll('<w:', '<').replaceAll('</w:', '</').replace('<p>', `<p xmlns="${WORD.replace('/', dec('/', 9))}">`) })],
  ['x bound on the first tag of a header, the first slash a hex code of 9 digits, the field in the header', () => docx({ add: [{ name: 'word/header1.xml', text: partText('word/header1.xml').replace(NS, `${NS} xmlns:x="${WORD.replace('/', hex('/', 9))}"`).replace('</w:hdr>', () => `${field(DDE).replaceAll('w:', 'x:')}</w:hdr>`) }] })],
];

/** A namespace value that means nothing to Word, so that only the & can refuse the file. */
const harmless = (ns: string): File => [`xmlns:q="${ns}" on a paragraph`, () => docx({ body: p(t('x'), ` xmlns:q="${ns}"`) })];
export const ANY_CODE: File[] = [
  ...['urn:example:a&amp;b', 'urn:example:a&lt;b', 'urn:example:a&gt;b', 'urn:example:a&quot;b', 'urn:example:a&apos;b', 'urn:example:a&#45;b', 'urn:example:a&#x2D;b', 'urn:example:a&#000000045;b'].map(harmless),
  ['xmlns:q="urn:example:a&amp;b" on the first tag of the styles', () => docx({ change: { 'word/styles.xml': (s) => s.replace(NS, `${NS} xmlns:q="urn:example:a&amp;b"`) } })],
  ['xmlns="urn:example:a&amp;b" on a tag with no prefix', () => docx({ body: p('<note xmlns="urn:example:a&amp;b"/>') })],
  ['w itself bound to the Word namespace with its first slash written as &#47;', () => docx({ change: { [DOC]: (s) => s.replace(WORD, WORD.replace('/', '&#47;')) } })],
];

// ================================================================================================ B-2: small files that need much memory

const X = 15.5 * MB;
/** Letters that do not pack well, so that a part of 16 MB stays under the packing limit of nh-442 (100 to 1) in a file of about 0.25 MB. */
const NOISE = range(6_400, (i) => createHash('sha256').update(`nh-446.5 ${i}`).digest('hex')).join('');
const noise = p(t(NOISE));
/** `unit` again and again, X bytes in all. */
const lots = (unit: string) => unit.repeat(Math.floor(X / unit.length));
const FIRST = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'; const NEXT = `${FIRST}0123456789_-`;
/** 2,000,000 attributes, every name another one, nothing in them. 16,000,000 bytes. No name is one that W-d or W-i refuses by itself. */
const nameAt = (i: number) => `${FIRST[Math.floor(i / 4096) % 52]}${NEXT[(i >> 6) & 63]}${NEXT[i & 63]}${i < 212_992 ? '' : NEXT[Math.floor(i / 212_992)]}`;
const twoMillion = () => range(2_000_000, (i) => { const n = nameAt(i); return ` ${['src', 'href', 'link'].includes(n) ? `_${n}` : n}=""`; }).join('');
const NAMESPACES = () => ' xmlns:a=""'.repeat(1_450_000);
const customXml = (text: string): ZPart => ({ name: 'customXml/item1.xml', text });
const withNoise = (attrs: string) => `<a${attrs}><b>${NOISE}</b></a>`;

/** Must be refused (B-2): one tag that holds far too much. */
export const HEAVY_TAGS: File[] = [
  ['one tag with 2,000,000 attributes', () => docx({ body: `${noise}<w:p${twoMillion()}/>` })],
  ['one tag with xmlns:a written 1,450,000 times', () => docx({ body: `${noise}<w:p${NAMESPACES()}/>` })],
  ['a run\'s formatting tag with 2,000,000 attributes, in a header', () => docx({ add: [{ name: 'word/header1.xml', text: partText('word/header1.xml').replace('</w:hdr>', () => `${noise}${p(`<w:r><w:rPr${twoMillion()}/></w:r>`)}</w:hdr>`) }] })],
];
const HTTPS = 'https://portfolio.example/ayanda?q=';
/** Must be refused (B-2): one value, one field code or one picture's Id that is far too long. */
export const HEAVY_VALUES: File[] = [
  ['15.5 MB of &lt; in one xmlns value', () => docx({ body: `${noise}${p(t('x'), ` xmlns:q="${lots('&lt;')}"`)}` })],
  ['15.5 MB of &lt; in the code of one field, in one piece', () => docx({ body: `${noise}${field(` HYPERLINK "${HTTPS}${lots('&lt;')}" `)}` })],
  ['15.5 MB of &lt; in the code of one field, in pieces of 4,000 characters', () => docx({ body: `${noise}${field(` HYPERLINK "${HTTPS}`, ...range(Math.floor(X / 4_100), () => '&lt;'.repeat(1_000)), '" ')}` })],
  ['15.5 MB of &lt; in the w:instr of one w:fldSimple', () => docx({ body: `${noise}${simple(` HYPERLINK &quot;${HTTPS}${lots('&lt;')}&quot; `)}` })],
  ['15.5 MB of &lt; in one r:embed, a web link beside it', () => docx({ body: `${noise}${picture(`r:embed="${lots('&lt;')}"`)}`, link: WEB })],
];
/** The same noise as 200 web links of an ordinary length. */
const noiseLinks = () => range(200, (i) => link(`rIdN${i}`, 'hyperlink', `${HTTPS}${NOISE.slice(i * 2_048, (i + 1) * 2_048)}`, 'External'));
/** Must be answered, saved or refused (B-2, AC-5): the same shapes in the parts the review did not try. */
export const HEAVY_ELSEWHERE: File[] = [
  ['15.5 MB of &amp; in the address of one web link', () => docx({ link: [link('rId90', 'hyperlink', `${HTTPS}${lots('&amp;')}`, 'External'), ...noiseLinks()] })],
  ['15.5 MB of &lt; in the xmlns of the links', () => docx({ link: noiseLinks(), change: { [DOC_RELS]: (s) => s.replace(/xmlns="[^"]*"/, () => `xmlns="${lots('&lt;')}"`) } })],
  ['15.5 MB of &lt; in the xmlns of the content types', () => docx({ change: { [TYPES]: (s) => s.replace(/xmlns="[^"]*"/, () => `xmlns="${lots('&lt;')}${NOISE}"`) } })],
  ['one tag of customXml/item1.xml with 2,000,000 attributes', () => docx({ add: [customXml(withNoise(twoMillion()))] })],
  ['one tag of customXml/item1.xml with xmlns:a written 1,450,000 times', () => docx({ add: [customXml(withNoise(NAMESPACES()))] })],
  ['one link with 2,000,000 attributes', () => docx({ link: [`<Relationship${twoMillion()}/>`] })],
];

/** 33 more namespaces, under the prefixes Word itself writes on the first tag of a document, and mc:Ignorable. */
const ROOT = `${['wpc', 'cx', 'cx1', 'cx2', 'cx3', 'cx4', 'cx5', 'cx6', 'cx7', 'cx8', 'aink', 'am3d', 'o', 'oel', 'm', 'v', 'wp14', 'wp', 'w10', 'w14', 'w15', 'w16cex', 'w16cid', 'w16', 'w16du', 'w16sdtdh', 'w16sdtfl', 'w16se', 'wpg', 'wpi', 'wne', 'wps'].map((x) => `xmlns:${x}="http://schemas.example/word/${x}"`).join(' ')} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14 w15 w16se w16cid w16 w16cex wp14"`;
/** Text of exactly 5,000 characters: `before`, letters and `&amp;`, `after`. */
const long = (before: string, after: string) => { const room = 5_000 - before.length - after.length; const s = 'page=1&amp;'.repeat(Math.floor(room / 11)); return `${before}${s}${'a'.repeat(room - s.length)}${after}`; };
/** Must save: a genuine tag, value or field code of an ordinary size, and larger than any I know of. */
export const LARGE_TAGS_SAVED: File[] = [
  ['35 namespaces on the first tag of a document, as Word writes them', () => docx({ change: { [DOC]: (s) => s.replace(NS, `${NS} ${ROOT}`) } })],
  ['a tag with 100 attributes', () => docx({ body: p(t('x'), range(100, (i) => ` w:a${i}="1"`).join('')) })],
  ['a tag with 60 namespaces and 40 other attributes', () => docx({ body: p(t('x'), `${range(60, (i) => ` xmlns:q${i}="urn:example:${i}"`).join('')}${range(40, (i) => ` w:a${i}="1"`).join('')}`) })],
  ['3,000 tags with 10 attributes each', () => docx({ body: range(3_000, () => p(t('x'), range(10, (i) => ` w:a${i}="1"`).join(''))).join('') })],
];
export const LONG_VALUES_SAVED: File[] = [
  ['a HYPERLINK field code of 5,000 characters, in one piece', () => docx({ body: field(long(` HYPERLINK "${HTTPS}`, '" ')) })],
  ['a HYPERLINK field code of 5,000 characters, in 50 pieces', () => docx({ body: field(...(long(` HYPERLINK "${HTTPS}`, '" ').match(/[^]{1,100}/g) ?? [])) })],
  ['a HYPERLINK field code of 5,000 characters, in one w:fldSimple', () => docx({ body: simple(long(` HYPERLINK &quot;${HTTPS}`, '&quot; ')) })],
  ['40 fields with a code of 900 characters each', () => docx({ body: range(40, (i) => field(` HYPERLINK "${HTTPS}${i}${'a'.repeat(840)}" `)).join('') })],
  ['a web link with an address of 5,000 characters', () => docx({ body: p(`<w:hyperlink r:id="rId90">${t('Portfolio')}</w:hyperlink>`), link: [link('rId90', 'hyperlink', long(HTTPS, ''), 'External')] })],
  ['a paragraph of 100,000 characters with &amp; in it, between two fields', () => docx({ body: `${field(' PAGE ')}${p(t('Salt &amp; pepper '.repeat(5_800)))}${field(' NUMPAGES ')}` })],
];

// ================================================================================================ S-1: a picture from the web behind a link called hyperlink

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'; const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
/** An ordinary picture in the text, `blip` being the attributes of its a:blip. */
const picture = (blip: string, o: { inside?: string; props?: string } = {}) => p(`<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="952500" cy="952500"/><wp:docPr id="1" name="Photo">${o.props ?? ''}</wp:docPr><a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}"><pic:nvPicPr><pic:cNvPr id="0" name="Photo"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip${blip ? ` ${blip}` : ''}>${o.inside ?? ''}</a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`);
const vml = (attr: string) => p(`<w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" style="width:75pt;height:75pt"><v:imagedata ${attr}/></v:shape></w:pict></w:r>`);
const WEB = [link('rId90', 'hyperlink', 'https://img.example/a.png', 'External')];
const IMAGE = [link('rId91', 'image', 'media/image1.png')];
/** The same web link under an Id with a hyphen, which a code may stand for (W-e refuses codes for letters and digits only). */
const WEB_HYPHEN = [link('rId-1', 'hyperlink', 'https://img.example/a.png', 'External')];
export const WEB_PICTURES: File[] = [
  ['a:blip with r:link to a hyperlink', () => docx({ body: picture('r:link="rId90"'), link: WEB })],
  ['a:blip with r:embed to a picture in the file and r:link to a hyperlink', () => docx({ body: picture('r:embed="rId91" r:link="rId90"'), link: [...WEB, ...IMAGE] })],
  ['a:blip with r:link in single quotes and spaces', () => docx({ body: picture("r:link = 'rId90'"), link: WEB })],
  ['a:blip with q:link, q bound to the same namespace as r', () => docx({ body: picture(`xmlns:q="${REL_TYPE}" q:link="rId90"`), link: WEB })],
  ['r:link on asvg:svgBlip, inside a picture that is in the file', () => docx({ body: picture('r:embed="rId91"', { inside: '<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:link="rId90"/></a:ext></a:extLst>' }), link: [...WEB, ...IMAGE] })],
  ['r:link on a:videoFile', () => docx({ body: picture('r:embed="rId91"').replace('<pic:cNvPr id="0" name="Photo"/><pic:cNvPicPr/>', '<pic:cNvPr id="0" name="Photo"/><pic:cNvPicPr/><pic:nvPr><a:videoFile r:link="rId90"/></pic:nvPr>'), link: [...WEB, ...IMAGE] })],
  ['a:blip with r:link in a header, the link in the header\'s own links', () => docx({ add: [{ name: 'word/header1.xml', text: partText('word/header1.xml').replace('</w:hdr>', () => `${picture('r:link="rId90"')}</w:hdr>`) }, { name: 'word/_rels/header1.xml.rels', text: links(WEB) }] })],
  ['a:blip with r:embed to a hyperlink', () => docx({ body: picture('r:embed="rId90"'), link: WEB })],
  ['an older picture (v:imagedata) with r:id to a hyperlink', () => docx({ body: vml('r:id="rId90"'), link: WEB })],
  ['an older picture (v:imagedata) with o:relid to a hyperlink', () => docx({ body: vml('xmlns:o="urn:schemas-microsoft-com:office:office" o:relid="rId90"'), link: WEB })],
  ['a:blip with r:embed to a hyperlink, the Id written with the code &#45;', () => docx({ body: picture('r:embed="rId&#45;1"'), link: WEB_HYPHEN })],
  ['a:blip with r:embed to a hyperlink, the Id written with a code of 9 digits', () => docx({ body: picture('r:embed="rId&#000000045;1"'), link: WEB_HYPHEN })],
  ['a:blip with r:embed to a hyperlink in a header, the link in the header\'s own links', () => docx({ add: [{ name: 'word/header1.xml', text: partText('word/header1.xml').replace('</w:hdr>', () => `${picture('r:embed="rId90"')}</w:hdr>`) }, { name: 'word/_rels/header1.xml.rels', text: links(WEB) }] })],
  ['a:blip with q:embed to a hyperlink, q bound to the same namespace as r', () => docx({ body: picture(`xmlns:q="${REL_TYPE}" q:embed="rId90"`), link: WEB })],
  ['r:embed to a hyperlink on asvg:svgBlip, inside a picture that is in the file', () => docx({ body: picture('r:embed="rId91"', { inside: '<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rId90"/></a:ext></a:extLst>' }), link: [...WEB, ...IMAGE] })],
];
/** Must save: the same links and pictures, used as Word uses them. */
export const PICTURES_SAVED: File[] = [
  ['a picture with r:embed to word/media/, a web link beside it', () => docx({ body: `${picture('r:embed="rId91"')}${p(`<w:hyperlink r:id="rId90">${t('Portfolio')}</w:hyperlink>`)}`, link: [...WEB, ...IMAGE] })],
  ['a picture in the file that opens a web page when clicked', () => docx({ body: picture('r:embed="rId91"', { props: `<a:hlinkClick xmlns:a="${A}" r:id="rId90"/>` }), link: [...WEB, ...IMAGE] })],
  ['an older picture (v:imagedata) in the file', () => docx({ body: vml('r:id="rId91"'), link: IMAGE })],
  ['a picture in a header whose link has the same Id as a web link of the document', () => docx({ body: p(`<w:hyperlink r:id="rId90">${t('Portfolio')}</w:hyperlink>`), link: WEB, add: [{ name: 'word/header1.xml', text: partText('word/header1.xml').replace('</w:hdr>', () => `${picture('r:embed="rId90"')}</w:hdr>`) }, { name: 'word/_rels/header1.xml.rels', text: links([link('rId90', 'image', 'media/image1.png')]) }] })],
  ['two styles tied by w:link', () => docx({ change: { 'word/styles.xml': (s) => s.replace('</w:styles>', '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:link w:val="Heading1Char"/></w:style><w:style w:type="character" w:styleId="Heading1Char"><w:name w:val="Heading 1 Char"/><w:link w:val="Heading1"/></w:style></w:styles>') } })],
];
