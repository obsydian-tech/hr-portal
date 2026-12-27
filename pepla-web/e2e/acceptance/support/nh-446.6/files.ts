import { deflateSync } from 'node:zlib';
import { L, MB, NS, REL_TYPE, basic, contentTypes, link, links, linksTo, mainLinks, partText, plainPdf, zipOf, type PObj, type ZPart } from '../nh-446.3/plain';

/**
 * NH-446.6 (child lock on nh-446.5): the files of the security review of PR 894 (faults S-1 and S-2), made with the plain makers of
 * support/nh-446.3/plain.ts. Every refused file is an ordinary file that saves, with one thing changed. No file holds a script: a hidden
 * ending here only names another language and opens page 1. Every name, address and line of text is invented. Data only: the rules live in
 * nh-446.6.spec.ts.
 */
export type File = [what: string, make: () => Buffer];

// ================================================================================================ S-1: `trailer` and white space, in a PDF

type Cv = { /** More entries of the document information. */ info?: string; /** Objects after the ordinary ones (7 and up). */ add?: PObj[]; /** The page text. */ text?: string; catalog?: string; /** More of the PDF's own trailer. */ end?: string };
/** A plain one-page CV, as the one of nh-446.3: objects 1 to 5, the document information (6), one table, one trailer. */
const cv = (o: Cv = {}): Buffer => plainPdf({
  objs: [...basic(o.text ?? 'BT /F1 18 Tf 72 770 Td (Ayanda Zulu) Tj ET').map((x) => ('n' in x && x.n === 1 && o.catalog ? ({ n: 1, text: o.catalog }) : x)), { n: 6, text: `<< ${o.info ?? '/Title (Curriculum vitae)'} >>` }, ...(o.add ?? [])],
  trailer: (size) => `<< /Size ${size} /Root 1 0 R /Info 6 0 R${o.end ?? ''} >>`,
});
const stream = (data: string | Buffer, dict = '<< >>') => cv({ add: [{ n: 7, dict, data: typeof data === 'string' ? L(data) : data }] });
const inData = (t: string) => stream(`Ayanda ${t} Zulu`);
const inText = (t: string) => cv({ info: `/Title (Curriculum vitae) /Subject (Ayanda ${t} Zulu)` });

/** Every way here has a form feed or a NUL in it. The other four white space characters alone are nh-446.3's. */
const GAPS: [string, string][] = [
  ['a form feed', '\f'], ['a NUL', '\0'],
  ...([['a space', ' '], ['a tab', '\t'], ['CR', '\r'], ['LF', '\n']] as [string, string][]).flatMap(([n, c]): [string, string][] => [
    [`a form feed and ${n}`, `\f${c}`], [`${n} and a form feed`, `${c}\f`], [`a NUL and ${n}`, `\0${c}`], [`${n} and a NUL`, `${c}\0`],
  ]),
  ['two form feeds', '\f\f'], ['two NULs', '\0\0'], ['a form feed and a NUL', '\f\0'], ['a NUL and a form feed', '\0\f'],
  ['CR LF, a form feed and CR LF', '\r\n\f\r\n'], ['all six, twice', ' \t\r\n\f\0\0\f\n\r\t '],
];
/** Runs in which a form feed or a NUL and the other white space take turns more than once: what follows `trailer` is one run, in any order and mix. */
const TURNS: [string, string][] = [['a form feed, a space, a form feed', '\f \f'], ['a NUL, LF, a NUL', '\0\n\0'], ['a space, a form feed, a space, a NUL', ' \f \0']];
const turns = (f: (gap: string, g: string) => File): File[] => TURNS.map(([gap, g]) => f(gap, g));
/** What a hidden ending may start with: its dictionary, or a comment before it. */
const NEXT: [string, string][] = [['<', '<< /Root 1 0 R >>'], ['%', '% note']];
const everyGap = (where: string, put: (t: string) => Buffer): File[] =>
  GAPS.flatMap(([gap, g]) => NEXT.map(([next, n]): File => [`trailer, ${gap}, then ${next}, in ${where}`, () => put(`trailer${g}${n}`)]));

/** A grey photo of 8 by 8, and the same with a remark (a JPEG comment) in it. */
const PHOTO = Buffer.from('/9j/2wBDAFA3PEY8MlBGQUZaVVBfeMiCeG5uePWvuZHI////////////////////////////////////////////////////wAALCAAIAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8Ad//Z', 'base64');
const photo = (remark: string) => { const r = L(remark); return Buffer.concat([PHOTO.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, r.length + 2]), r, PHOTO.subarray(2)]); };
const IMAGE = '<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode >>';
/** Flate data that is stored, not made smaller: the words stand in the file as they are, and the stream is a sound one. */
const stored = (t: string) => deflateSync(L(t), { level: 0 });
const each = (f: (c: string, name: string) => File[]): File[] => [...f('\f', 'a form feed'), ...f('\0', 'a NUL')];

export const TRAILER_IN_DATA: File[] = [
  ...everyGap('stream data', inData),
  ...turns((gap, g) => [`trailer, ${gap}, then <, in stream data`, () => inData(`trailer${g}<< /Root 1 0 R >>`)]),
  ...each((c, name) => [
    [`trailer, ${name}, then <, in text on the page`, () => cv({ text: `BT /F1 18 Tf 72 770 Td (Ayanda trailer${c}<< /Root 1 0 R >> Zulu) Tj ET` })],
    [`trailer, ${name}, then <, in a sound /FlateDecode stream`, () => stream(stored(`Ayanda trailer${c}<< /Root 1 0 R >> Zulu`), '<< /Filter /FlateDecode >>')],
    [`trailer, ${name}, then <, in the remark of a photo`, () => stream(photo(`trailer${c}<< /Root 1 0 R >>`), IMAGE)],
    [`trailer, ${name} and < as all of the stream data`, () => stream(`trailer${c}<`)],
  ]),
];
export const TRAILER_IN_TEXT: File[] = [
  ...everyGap('text', inText),
  ...turns((gap, g) => [`trailer, ${gap}, then %, in text`, () => inText(`trailer${g}% note`)]),
  ...each((c, name) => [
    [`trailer, ${name}, then <, in the title`, () => cv({ info: `/Title (Trailer driver, trailer${c}<b>)` })],
    [`trailer, ${name}, then <, in text in a list in a dictionary`, () => cv({ add: [{ n: 7, text: `<< /A << /B [ 1 (trailer${c}<< /Root 1 0 R >>) ] >> >>` }] })],
    [`trailer, ${name}, then <, in text in the PDF's own trailer`, () => cv({ end: ` /ID [ (trailer${c}<<) (b) ]` })],
    [`trailer, ${name} and % as all of the text`, () => cv({ info: `/Subject (trailer${c}%)` })],
  ]),
];

/**
 * A file whose page list is missing, with a hidden ending in its stream data that names one. A reader that repairs such a file looks for
 * `trailer` in the raw bytes: pdf.js 5.4.530 then takes the hidden ending, its language and its opening action (go to page 1), for the
 * gaps that have no NUL. The letter right after << is needed for that.
 */
const hiddenEnding = (gap: string) => cv({ catalog: '<< /Type /Catalog >>', add: [{ n: 7, dict: '<< >>', data: L(`note\ntrailer${gap}<<a /ID [(a)(b)] /Root << /Type /Catalog /Pages 2 0 R /Lang (HIDDEN-MARKER) /OpenAction [3 0 R /FitH 77] >> >>\nnote`) }] });
export const HIDDEN_ENDING: File[] = ([['a form feed', '\f'], ['a form feed and a space', '\f '], ['a space and a form feed', ' \f'], ['a form feed and LF', '\f\n'], ['two form feeds', '\f\f'], ['a NUL', '\0'], ...TURNS] as [string, string][])
  .map(([name, g]): File => [`a hidden ending a repairing reader looks for: trailer, ${name}, <<`, () => hiddenEnding(g)]);
const FAR = '\f'.repeat(4.5 * MB);
export const EVERY_TRAILER: File[] = ([['stream data', inData], ['text', inText]] as [string, (t: string) => Buffer][]).flatMap(([where, put]) => each((c, name) => [
  [`"trailer driver, trailer" and then trailer, ${name}, <, in ${where}`, () => put(`trailer driver, trailer and trailer${c}<<`)],
  [`trailer, ${name}, <, and then "trailer driver, trailer", in ${where}`, () => put(`trailer${c}<< /Root 1 0 R >> trailer driver, trailer`)],
  [`trailer, ${name}, and then trailer, ${name}, <, in ${where}`, () => put(`trailer${c}trailer${c}<<`)],
  [`trailer, 300 times ${name}, then %, in ${where}`, () => put(`trailer${c.repeat(300)}% note`)],
]));
export const FAR_TRAILER: File[] = [['trailer, 4.5 MB of form feeds, then <, in stream data', () => stream(`trailer${FAR}<<`)]];

/** Must save: `trailer` with a form feed or a NUL after it, where no < or % is the next thing. */
export const TRAILER_DATA_SAVED: File[] = [
  ...each((c, name): File[] => [
    [`trailer, ${name}, driver, in stream data`, () => stream(`trailer${c}driver`)],
    [`trailer, ${name}, driver, and later < and %, in stream data`, () => stream(`trailer${c}driver <b> 100% \n<< /A 1 >>`)],
    [`trailer and ${name} at the end of stream data`, () => stream(`Ayanda trailer${c}`)],
  ]),
  ...turns((gap, g) => [`trailer, ${gap}, driver, in stream data`, () => inData(`trailer${g}driver`)]),
  ['trailer alone as the stream data', () => stream('trailer')],
  ['trailer, 4.5 MB of form feeds, then driver, in stream data', () => stream(`trailer${FAR}driver`)],
];
export const TRAILER_TEXT_SAVED: File[] = [
  ...each((c, name): File[] => [
    [`trailer, ${name}, driver, as the title`, () => cv({ info: `/Title (Trailer${c}driver, trailer${c}driver)` })],
    [`trailer, ${name}, driver, and later < and %, in text`, () => cv({ info: `/Subject (trailer${c}driver <b> 100% << >>)` })],
    [`trailer and ${name} at the end of text`, () => cv({ info: `/Subject (Ayanda trailer${c})` })],
    [`trailer, ${name} and text in brackets`, () => cv({ info: `/Subject (trailer${c}(superlink))` })],
  ]),
  ...turns((gap, g) => [`trailer, ${gap}, driver, in text`, () => inText(`trailer${g}driver`)]),
  ['trailer alone as the title', () => cv({ info: '/Title (trailer)' })],
];

// ================================================================================================ S-2: Word's online video

const DOC = 'word/document.xml'; const TYPES = '[Content_Types].xml'; const DOC_RELS = 'word/_rels/document.xml.rels';
const BASE = [TYPES, '_rels/.rels', DOC, DOC_RELS, 'word/styles.xml', 'word/settings.xml', 'docProps/core.xml', 'word/media/image1.png'];
type Doc = { /** Body text after the ordinary paragraph. */ body?: string; /** More parts, with their text. */ add?: ZPart[]; /** Changes the text of a part by name (it must change something). */ change?: Record<string, (s: string) => string> };
const IMAGE1 = link('rId91', 'image', 'media/image1.png'); const PAGE = link('rId92', 'hyperlink', 'https://video.example/ayanda', 'External');
/** An ordinary .docx of eight parts, as the one of nh-446.5, with one picture and one web link to use. */
const docx = (o: Doc = {}): Buffer => {
  const add = o.add ?? []; const names = [...BASE, ...add.map((x) => x.name)];
  return zipOf(names.map((n): ZPart => {
    const own = add.find((x) => x.name === n);
    if (own) return own;
    if (n.startsWith('word/media/')) return { name: n, data: Buffer.alloc(600, 7) };
    const s = n === TYPES ? contentTypes(names) : n === '_rels/.rels' ? mainLinks(names) : n === DOC_RELS ? links([...linksTo(names), IMAGE1, PAGE])
      : n === DOC ? partText(n).replace('<w:sectPr>', () => `${o.body ?? ''}<w:sectPr>`) : partText(n);
    const text = o.change?.[n]?.(s) ?? s;
    if (o.change?.[n] && text === s) throw new Error(`the change to ${n} changed nothing`);
    return { name: n, text };
  }));
};
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'; const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const p = (inside: string) => `<w:p>${inside}</w:p>`;
const t = (x: string) => p(`<w:r><w:t xml:space="preserve">${x}</w:t></w:r>`);
/** An ordinary picture that is in the file. `props` goes inside its wp:docPr, where Word puts what belongs to the picture. */
const drawing = (props = '', name = 'Photo') => `<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="952500" cy="952500"/><wp:docPr id="1" name="${name}">${props}</wp:docPr><a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}"><pic:nvPicPr><pic:cNvPr id="0" name="Photo"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId91"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
const picture = (props = '', name?: string) => p(`<w:r>${drawing(props, name)}</w:r>`);
const extras = (tag: string) => `<a:extLst xmlns:a="${A}"><a:ext uri="{C809E66F-F1BF-436E-b5F7-EEA9579F0CBA}">${tag}</a:ext></a:extLst>`;
/** The namespace of the tag, and what it holds: a frame with a web page in it. The address is an invented one. */
const VIDEO_NS = 'http://schemas.microsoft.com/office/word/2012/wordprocessingDrawing';
const FRAME = 'embeddedHtml="&lt;iframe width=&quot;560&quot; height=&quot;315&quot; title=&quot;Ayanda Zulu&quot; data-page=&quot;https://video.example/ayanda&quot;&gt;&lt;/iframe&gt;" h="315" w="560"';
const VIDEO = `<wp15:webVideoPr xmlns:wp15="${VIDEO_NS}" ${FRAME}/>`;
/** The picture of a video, as Word writes it: the picture also opens the web page. */
const video = (tag = VIDEO) => picture(`<a:hlinkClick xmlns:a="${A}" r:id="rId92"/>${extras(tag)}`);
const ROOT = `${NS} xmlns:wp15="${VIDEO_NS}"`;
/** The tag under another prefix that stands for the same namespace, and with no prefix, the namespace as the default one. */
const under = (prefix: string) => VIDEO.replaceAll('wp15', prefix);
const NO_PREFIX = VIDEO.replace('wp15:', '').replace('xmlns:wp15', 'xmlns');
/** A prefix is any XML name: capitals, digits, an underscore and a hyphen are all allowed in it. */
const PREFIXES: [string, string][] = [['WP15', 'in capitals'], ['Wp15', 'capitals and small letters'], ['v_1', 'an underscore and a digit'], ['a-b', 'a hyphen']];

export const VIDEO_IN_BODY: File[] = [
  ['the online video tag as Word writes it', () => docx({ body: video() })],
  ['wp15 bound on the first tag of the document', () => docx({ body: video(`<wp15:webVideoPr ${FRAME}/>`), change: { [DOC]: (s) => s.replace(NS, ROOT) } })],
  ['the prefix q, bound to the same namespace', () => docx({ body: video(under('q')) })],
  ...PREFIXES.map(([prefix, how]): File => [`the prefix ${prefix} (${how}), bound to the same namespace`, () => docx({ body: video(under(prefix)) })]),
  ['the prefix w15a_-.b, bound to the same namespace', () => docx({ body: video(under('w15a_-.b')) })],
  ['no prefix, the namespace as the default one', () => docx({ body: video(NO_PREFIX) })],
  ['the prefix x, bound to another namespace', () => docx({ body: video(`<x:webVideoPr xmlns:x="urn:example:video" ${FRAME}/>`) })],
  ['wp15 bound to another namespace', () => docx({ body: video(`<wp15:webVideoPr xmlns:wp15="urn:example:video" ${FRAME}/>`) })],
  ['an opening and a closing tag', () => docx({ body: video(VIDEO.replace('/>', '></wp15:webVideoPr>')) })],
  ['a line break right after the name of the tag', () => docx({ body: video(VIDEO.replace('webVideoPr ', 'webVideoPr\r\n')) })],
  ['the tag with nothing in it (<wp15:webVideoPr/>)', () => docx({ body: video('<wp15:webVideoPr/>'), change: { [DOC]: (s) => s.replace(NS, ROOT) } })],
  ['the tag straight in a paragraph, not in a picture', () => docx({ body: p(VIDEO) })],
  ['after two ordinary pictures', () => docx({ body: `${picture()}${picture()}${video()}` })],
  ['inside mc:AlternateContent', () => docx({ body: p(`<w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wp15" xmlns:wp15="${VIDEO_NS}">${drawing(extras(VIDEO))}</mc:Choice><mc:Fallback>${drawing()}</mc:Fallback></mc:AlternateContent></w:r>`) })],
];
/** One more part under word/, `inside` before its last tag, with its own links. */
const part = (name: string, inside: string): ZPart[] => {
  const s = partText(`word/${name}.xml`);
  return [{ name: `word/${name}.xml`, text: s.replace(/<\/w:\w+>$/, (end) => `${inside}${end}`) }, { name: `word/_rels/${name}.xml.rels`, text: links([IMAGE1, PAGE]) }];
};
const NOTES: [string, string][] = [['footnotes', 'footnote'], ['endnotes', 'endnote'], ['comments', 'comment']];
export const VIDEO_ELSEWHERE: File[] = [
  ['the online video tag in a header', () => docx({ add: part('header1', video()) })],
  ['the online video tag in a footer', () => docx({ add: part('footer1', video()) })],
  ['the online video tag in the third header, two ordinary ones before it', () => docx({ add: [...part('header1', picture()), ...part('header2', picture()), ...part('header3', video())] })],
  ['the online video tag with the prefix q in a header', () => docx({ add: part('header1', video(under('q'))) })],
  ...PREFIXES.map(([prefix, how]): File => [`the online video tag with the prefix ${prefix} (${how}) in a header`, () => docx({ add: part('header1', video(under(prefix))) })]),
  ['the online video tag with no prefix in a header', () => docx({ add: part('header1', video(NO_PREFIX)) })],
  ['the online video tag with no prefix in a footer', () => docx({ add: part('footer1', video(NO_PREFIX)) })],
  ...NOTES.map(([name, tag]): File => [`the online video tag in word/${name}.xml`, () => docx({ add: part(name, `<w:${tag} w:id="2">${video()}</w:${tag}>`) })]),
];
/** Must save: pictures as Word writes them, and the name of the tag as ordinary text. */
export const NO_VIDEO_SAVED: File[] = [
  ['an ordinary picture', () => docx({ body: picture() })],
  ['a picture that opens a web page', () => docx({ body: picture(`<a:hlinkClick xmlns:a="${A}" r:id="rId92"/>`) })],
  ['a picture with another extra of Word\'s (marked as decoration)', () => docx({ body: picture(extras('<adec:decorative xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/>')) })],
  ['the namespace of the tag bound on the first tag of the document, the tag not used', () => docx({ body: picture(), change: { [DOC]: (s) => s.replace(NS, ROOT) } })],
  ['the word webVideoPr in body text', () => docx({ body: t('I wrote about webVideoPr and wp15:webVideoPr in Word files.') })],
  ['the tag written out in body text', () => docx({ body: t('&lt;wp15:webVideoPr embeddedHtml=&quot;&quot; h=&quot;315&quot;/&gt;') })],
  ['webVideoPr as the name of a picture', () => docx({ body: picture('', 'webVideoPr') })],
  ['webVideoPr in the title of the document', () => docx({ change: { 'docProps/core.xml': (s) => s.replace('Curriculum vitae', 'Curriculum vitae, webVideoPr') } })],
];
export const NO_VIDEO_ELSEWHERE_SAVED: File[] = [
  ['an ordinary picture and the word webVideoPr in a header and in a footer', () => docx({ add: [...part('header1', `${picture()}${t('webVideoPr')}`), ...part('footer1', `${picture()}${t('webVideoPr')}`)] })],
  ...NOTES.map(([name, tag]): File => [`the word webVideoPr and a picture in word/${name}.xml`, () => docx({ add: part(name, `<w:${tag} w:id="2">${t('webVideoPr')}${picture()}</w:${tag}>`) })]),
];
