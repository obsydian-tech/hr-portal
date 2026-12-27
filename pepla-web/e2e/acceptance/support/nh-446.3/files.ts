import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { KB, L, MB, REL_TYPE, RELS_TYPE, TABLE, basic, byDefault, contentTypes, extra, link, links, linksTo, mainLinks, NS, override, partText, partType, plainPdf, row, u16, u32, wordType, zipOf, type PObj, type PdfOptions, type Row, type ZPart, type ZipOptions } from './plain';

/**
 * NH-446.3 (child lock on nh-446.2), "refuse risky files": one list of files per rule of the spec (P1 to P11 for PDF, W-a to W-j for Word;
 * onboarding-cards/specs/NH-446.md, sections 3 and 5). Every refused file is an ordinary file that saves, with one thing changed. Where one
 * change cannot help breaking a second rule, a comment says so. Every name, address and line of text is invented. Data only: the rules live in
 * nh-446.3.spec.ts. No file here has the exact ending Word gives a PDF (that is step 2's, spec section 4).
 */
export type File = [what: string, make: () => Buffer];

// ================================================================================================ PDF

const TEXT = 'BT /F1 18 Tf 72 770 Td (Ayanda Zulu) Tj 0 -22 Td (Shift baker, Sunbird Bakery, Durban) Tj ET';
type Cv = Omit<PdfOptions, 'objs' | 'trailer'> & {
  /** Objects after the ordinary ones (7 and up are free). */ add?: PObj[];
  /** Replaces ordinary object n, or changes how it is written. */ change?: Record<number, Partial<{ header: string; gap: string; before: string; close: string; text: string; dict: string; data: Buffer; word: string; endData: string }>>;
  catalog?: string; page?: string; info?: string; trailer?: string | ((size: number) => string);
};
const TRAILER = (size: number, more = '') => `<< /Size ${size} /Root 1 0 R /Info 6 0 R${more} >>`;
/** A plain one-page CV: objects 1 to 5 (catalog, pages, page, page text, font) and 6 (document information), one table, one trailer. */
const cv = (o: Cv = {}): Buffer => {
  const { add = [], change = {}, catalog, page, info = '/Title (Curriculum vitae) /Producer (Invented Writer 7.6)', trailer, ...rest } = o;
  const objs = [...basic(TEXT, { catalog, page }), { n: 6, text: `<< ${info} >>` }].map((x) => ({ ...x, ...((x as any).n in change ? change[(x as any).n] : {}) }) as PObj);
  return plainPdf({ ...rest, objs: [...objs, ...add], trailer: typeof trailer === 'function' ? trailer : (size) => TRAILER(size, trailer ? ` ${trailer}` : '') });
};
/** One more object, 7, holding `text`. */
const obj7 = (text: string) => cv({ add: [{ n: 7, text }] });
/** One more plain stream, 7. */
const stream7 = (data: string | Buffer, dict = '<< >>', o: Partial<{ word: string; endData: string; close: string }> = {}) => cv({ add: [{ n: 7, dict, data: typeof data === 'string' ? L(data) : data, ...o }] });
/** Object 0 is there, and row 0 of the table, always a free one, names its place. */
const zeroInUse = () => {
  const s = cv({ add: [{ n: 0, text: 'null' }] }).toString('latin1');
  return L(s.replace('0000000000 65535 f', `${String(s.indexOf('\n0 0 obj') + 1).padStart(10, '0')} 00000 n`));
};
const listed = (rule: (r: Row) => Row) => (rows: Row[]) => rows.map(rule);
const nested = (n: number) => `${'['.repeat(n)}1${']'.repeat(n)}`;
const HIDDEN = '<< /S /JavaScript /JS (app.alert\\(1\\)) >>';
/** The 13 names of P11, each in an object as a PDF writes it, each ended by another kind of character. */
const ACTIVE: [string, string][] = [
  ['/JavaScript', '<< /S /JavaScript >>'], ['/JS', '<< /JS(a) >>'], ['/Launch', '<< /S/Launch/F (a) >>'], ['/EmbeddedFile', '<< /Type /EmbeddedFile>>'], ['/EmbeddedFiles', '<< /EmbeddedFiles<< >> >>'],
  ['/RichMedia', '<< /Subtype /RichMedia\n>>'], ['/XFA', '<< /XFA[5 0 R] >>'], ['/EF', '<< /EF<</UF 5 0 R>> >>'], ['/FileAttachment', '<< /Subtype /FileAttachment/Rect [0 0 9 9] >>'],
  ['/GoToE', '<< /S /GoToE\r/T << /R /C >> >>'], ['/SubmitForm', '<< /S /SubmitForm >>'], ['/ImportData', '<< /S /ImportData\t>>'], ['/Encrypt', '<< /Encrypt 5 0 R >>'],
];

/** AC-3: PDFs that must be refused, by the rule each breaks. */
export const PDF_REFUSED: Record<string, File[]> = {
  P1: [
    ['version 1.8', () => cv({ head: '%PDF-1.8\n%\xe2\xe3\xcf\xd3\n' })],
    ['version 2.0', () => cv({ head: '%PDF-2.0\n%\xe2\xe3\xcf\xd3\n' })],
    ['a line break before %PDF- (every place in the table counts it)', () => cv({ head: '\n%PDF-1.7\n%\xe2\xe3\xcf\xd3\n' })],
    ['words after the version on its line', () => cv({ head: '%PDF-1.7 made by Invented Writer\n%\xe2\xe3\xcf\xd3\n' })],
    ['a comment line of letters after the version line', () => cv({ head: '%PDF-1.7\n%made\n' })],
    ['a comment line of four high bytes and then a letter', () => cv({ head: '%PDF-1.7\n%\xe2\xe3\xcf\xd3a\n' })],
    ['an object header at the end of the comment line', () => cv({ head: '%PDF-1.7\n%\xe2\xe3\xcf\xd3 9 0 obj\n' })],
    ['a comment line of 17 high bytes', () => cv({ head: `%PDF-1.7\n%${'\xe2'.repeat(17)}\n` })],
    ['an empty comment line', () => cv({ head: '%PDF-1.7\n%\n' })],
    ['a second comment line of high bytes', () => cv({ head: '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n%\xe2\xe3\xcf\xd3\n' })],
  ],
  P2: [
    ['the object header 003 0 obj, with a right table row', () => cv({ change: { 3: { header: '003 0 obj' } } })],
    ['the object header 5 1 obj', () => cv({ change: { 5: { header: '5 1 obj' } } })],
    ['the object header 5 00 obj', () => cv({ change: { 5: { header: '5 00 obj' } } })],
    ['the object header +5 0 obj', () => cv({ change: { 5: { header: '+5 0 obj' } } })],
    ['the object header 5.0 0 obj', () => cv({ change: { 5: { header: '5.0 0 obj' } } })],
    ['the object header with two spaces after its number', () => cv({ change: { 5: { header: '5  0 obj' } } })],
    ['the object header with two spaces before obj', () => cv({ change: { 5: { header: '5 0  obj' } } })],
    ['the object header 5 0obj', () => cv({ change: { 5: { header: '5 0obj' } } })],
    ['the object header with a line break before obj', () => cv({ change: { 5: { header: '5 0\nobj' } } })],
    ['an object number used twice (the table names the first)', () => cv({ add: [{ n: 7, text: 'null' }, { raw: '7 0 obj\n(Ayanda)\nendobj\n' }] })],
    ['an object number used twice (the table names the second)', () => cv({ add: [{ n: 7, text: 'null' }, { n: 7, text: '(Ayanda)' }] })],
    ['an object with the number 0 and no row for it', () => cv({ add: [{ raw: '0 0 obj\nnull\nendobj\n' }], rows: (rows) => rows.filter((r) => r.n > 0) })],
    ['an object with the number 0 and a right row for it', zeroInUse],
    ['an object that holds two values', () => obj7('<< /Title (a) >>\n<< /Title (b) >>')],
    ['an object that holds nothing', () => obj7('')],
    ['an object with no endobj', () => cv({ add: [{ n: 7, text: 'null', close: '\n' }, { n: 8, text: 'null' }] })],
    ['a comment line between two objects', () => cv({ change: { 5: { before: '% page 1 of 1\n' } } })],
    ['a comment after an object header', () => cv({ change: { 5: { header: '5 0 obj % font' } } })],
    ['a comment before endobj', () => cv({ change: { 5: { close: '\n% font\nendobj\n' } } })],
    ['a stray ( between two objects', () => cv({ change: { 5: { before: '(\n' } } })],
    ['a stray < between two objects', () => cv({ change: { 5: { before: '<\n' } } })],
    ['a lone << between two objects', () => cv({ change: { 5: { before: '<<\n' } } })],
    ['a stray word between two objects', () => cv({ change: { 5: { before: 'font\n' } } })],
    ['a whole value between two objects', () => cv({ change: { 5: { before: '<< /Title (a) >>\n' } } })],
    ['a NUL between two objects (white space is space, tab, CR and LF only)', () => cv({ change: { 5: { before: '\x00\n' } } })],
    ['a form feed between two objects', () => cv({ change: { 5: { before: '\x0c\n' } } })],
  ],
  P3: [
    // Lock check round 1.
    ['hex text that holds other characters', () => obj7('<< /A <4e zz 7> >>')],
    ['a reference written 003 0 R', () => cv({ change: { 2: { text: '<< /Type /Pages /Kids [003 0 R] /Count 1 >>' } } })],
    ['a reference written 00 0 R', () => obj7('<< /A 00 0 R >>')],
    ['a reference written 5 1 R', () => obj7('<< /A 5 1 R >>')],
    ['a reference written 5 00 R', () => obj7('<< /A 5 00 R >>')],
    ['a key written twice in a dictionary', () => obj7('<< /Title (a) /Title (b) >>')],
    ['a key written twice in a dictionary inside a list', () => obj7('[ << /A 1 /B 2 /A 3 >> ]')],
    ['a key written twice in the trailer', () => cv({ trailer: '/Size 7' })],
    ['a number where a key should be', () => obj7('<< 1 /Title (a) >>')],
    ['text where a key should be', () => obj7('<< (Title) (a) >>')],
    ['a key with no value', () => obj7('<< /Title >>')],
    ['a key with two values', () => obj7('<< /Title (a) (b) >>')],
    ['lists 60 deep', () => obj7(nested(60))],
    ['dictionaries 60 deep', () => obj7(`${'<< /A '.repeat(60)}1${' >>'.repeat(60)}`)],
    ...['1.2.3', '--1', '+-1', '1-2', '.', '-', '1e5', '0x1F'].map((n): File => [`the number ${n}`, () => obj7(`<< /A ${n} >>`)]),
    ['a bare word that is no value (yes)', () => obj7('<< /A yes >>')],
    ['a bare word that is no value (True)', () => obj7('<< /A True >>')],
    ['the bare word stream inside a list', () => obj7('[ 1 stream ]')],
    ['a comment inside a dictionary', () => obj7('<< /A 1 % note\n/B 2 >>')],
    ['a NUL inside a dictionary (white space is space, tab, CR and LF only)', () => obj7('<< /A 1\x00/B 2 >>')],
    ['a dictionary that never closes', () => obj7('<< /A 1')],
    ['a list that never closes', () => obj7('[ 1 2')],
    ['a list closed as a dictionary', () => obj7('[ 1 2 >>')],
  ],
  P4: [
    ['a letter as a code in a name (/Cust#6fm)', () => obj7('<< /Cust#6fm 1 >>')],
    ['a capital as a code (/#43ustom)', () => obj7('<< /#43ustom 1 >>')],
    ['a digit as a code (/Part#31)', () => obj7('<< /Part#31 1 >>')],
    ['a letter as a code with a capital hex digit (/Custo#6D)', () => obj7('<< /Custo#6D 1 >>')],
    ['a letter as a code in a name that is a value', () => obj7('<< /A /Cust#6fm >>')],
    ['a letter as a code in a list', () => obj7('[ /Cust#6fm ]')],
    ['a letter as a code after an allowed one (/Times#20#4eew)', () => obj7('<< /A /Times#20#4eew >>')],
    ['a # that is no code (/Cust#G1)', () => obj7('<< /Cust#G1 1 >>')],
    ...['/J#53', '/#4aS', '/J#61vaScript', '/L#61unch', '/Embedded#46ile', '/#45mbeddedFiles', '/Rich#4dedia', '/XF#41', '/E#46', '/File#41ttachment', '/GoTo#45', '/Submit#46orm', '/#49mportData', '/#45ncrypt'].map((n): File => [`${n} in an object`, () => obj7(`<< /A 1 ${n} 2 >>`)]),
    ['/#45ncrypt in the trailer', () => cv({ trailer: '/#45ncrypt 5 0 R' })],
    ['/Pr#65v in the trailer', () => cv({ trailer: '/Pr#65v 0' })],
    ['/XRefSt#6d in the trailer', () => cv({ trailer: '/XRefSt#6d 0' })],
    ['/R#6fot after /Root in the trailer (the same key once read)', () => cv({ trailer: '/R#6fot 2 0 R' })],
    ['/Typ#65 /ObjStm on a stream', () => stream7('7 0 null', '<< /Typ#65 /ObjStm /N 1 >>')],
    ['/Type /Obj#53tm on a stream', () => stream7('7 0 null', '<< /Type /Obj#53tm /N 1 >>')],
    ['/Type /XR#65f on a stream', () => stream7('0000', '<< /Type /XR#65f >>')],
    ['/Fir#73t on a stream', () => stream7('8 0 null', '<< /N 1 /Fir#73t 4 >>')],
    ['/#46 on a stream', () => stream7('00>', '<< /#46 /ASCIIHexDecode >>')],
    ['/D#50 on a stream', () => stream7('00', '<< /D#50 << /Predictor 12 >> >>')],
    ['/Fil#74er /ASCIIHexDecode on a stream', () => stream7('00>', '<< /Fil#74er /ASCIIHexDecode >>')],
    ['/Filter /Flate#44ecode', () => stream7(deflateSync(L('Ayanda Zulu')), '<< /Filter /Flate#44ecode >>')],
    ['a second /Len#67th on a stream', () => stream7('Ayanda Zulu', '<< /Length 11 /Len#67th 3 >>')],
    ['the catalog typed /Cat#61log', () => cv({ change: { 1: { text: '<< /Type /Cat#61log /Pages 2 0 R >>' } } })],
  ],
  P5: [
    ['stream, a space, a line break', () => stream7('Ayanda', '<< >>', { word: '\nstream \n' })],
    ['stream and a CR alone', () => stream7('Ayanda', '<< >>', { word: '\nstream\r' })],
    ['stream with the data right after it', () => stream7('Ayanda', '<< >>', { word: '\nstream ' })],
    ['a comment between the dictionary and stream', () => stream7('Ayanda', '<< >>', { word: '\n% notes\nstream\n' })],
    ['stream after a value that is not a dictionary', () => cv({ add: [{ n: 7, text: '(Ayanda)\nstream\nAyanda\nendstream' }] })],
    ['no /Length', () => cv({ add: [{ n: 7, text: '<< /A 1 >>\nstream\nAyanda\nendstream' }] })],
    ['a /Length four bytes short', () => stream7('Ayanda Zulu', '<< /Length 7 >>')],
    ['a /Length three bytes long (into endstream)', () => stream7('Ayanda Zulu', '<< /Length 14 >>')],
    ['a /Length that runs past endstream to a later endstream in the next object', () => cv({ add: [{ n: 7, dict: '<< /Length 80 >>', data: L('Ayanda') }, { n: 8, dict: '<< >>', data: L('Zulu, shift baker, Durban') }] })],
    ['the word endstream inside the data, with /Length to the real end', () => stream7('Ayanda\nendstream\nZulu')],
    ['two line breaks between the data and endstream', () => stream7('Ayanda', '<< >>', { endData: '\n\nendstream' })],
    ['a space between the data and endstream', () => stream7('Ayanda', '<< >>', { endData: ' endstream' })],
    ['a /Length that names an object that is not there', () => stream7('Ayanda', '<< /Length 60 0 R >>')],
    ['a /Length that names an object holding another number', () => cv({ add: [{ n: 7, dict: '<< /Length 8 0 R >>', data: L('Ayanda') }, { n: 8, text: '3' }] })],
    ['a /Length that names a list', () => cv({ add: [{ n: 7, dict: '<< /Length 8 0 R >>', data: L('Ayanda') }, { n: 8, text: '[ 6 ]' }] })],
    ['a /Length that names an object naming a number', () => cv({ add: [{ n: 7, dict: '<< /Length 8 0 R >>', data: L('Ayanda') }, { n: 8, text: '9 0 R' }, { n: 9, text: '6' }] })],
    ['a /Length written as text', () => stream7('Ayanda', '<< /Length (6) >>')],
    ['a second stream in the same object', () => stream7('Ayanda', '<< >>', { close: '\nstream\nZulu\nendstream\nendobj\n' })],
    ['a value after endstream', () => stream7('Ayanda', '<< >>', { close: '\n<< /A 1 >>\nendobj\n' })],
    ['a stream with no endstream', () => stream7('Ayanda', '<< >>', { endData: '' })],
  ],
  P6: [
    ...['/ASCIIHexDecode', '/ASCII85Decode', '/LZWDecode', '/RunLengthDecode', '/CCITTFaxDecode', '/JBIG2Decode', '/JPXDecode', '/Crypt', '/Fl', '/DCT'].map((f): File => [`the filter ${f}`, () => stream7('00>', `<< /Filter ${f} >>`)]),
    ['the filters [/ASCII85Decode /FlateDecode]', () => stream7('00>', '<< /Filter [/ASCII85Decode /FlateDecode] >>')],
    ['the filters [/FlateDecode /DCTDecode]', () => stream7(deflateSync(L('photo')), '<< /Filter [/FlateDecode /DCTDecode] >>')],
    ['the filter named through another object', () => cv({ add: [{ n: 7, dict: '<< /Filter 8 0 R >>', data: deflateSync(L('Ayanda')) }, { n: 8, text: '/FlateDecode' }] })],
    ['a stream with /F /ASCIIHexDecode', () => stream7('00>', '<< /F /ASCIIHexDecode >>')],
    ['a stream whose data is in another file (/F and a name)', () => stream7('', '<< /F (notes.txt) >>')],
    ['a stream with /FFilter', () => stream7('00>', '<< /FFilter /ASCIIHexDecode >>')],
    ['a stream with /FDecodeParms', () => stream7('00', '<< /FDecodeParms << /Predictor 12 >> >>')],
    ['a stream with /DP', () => stream7('00', '<< /DP << /Predictor 12 >> >>')],
    ['a stream with /First', () => stream7('8 0 null', '<< /N 1 /First 4 >>')],
    ['a Flate stream with /First', () => stream7(deflateSync(L(`8 0 ${HIDDEN}`)), '<< /N 1 /First 4 /Filter /FlateDecode >>')],
  ],
  P7: [
    ['a stream typed /ObjStm (harmless, in a file whose table is right)', () => stream7('8 0 null', '<< /Type /ObjStm /N 1 >>')],
    ['a stream typed /Type/ObjStm, packed with Flate', () => stream7(deflateSync(L('8 0 null')), '<</Type/ObjStm/N 1/Filter/FlateDecode>>')],
    ['a real object stream (it has /First too), holding a title', () => stream7(deflateSync(L('8 0 << /Title (Curriculum vitae) >>')), '<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode >>')],
    ['a real object stream holding a script', () => stream7(deflateSync(L(`8 0 ${HIDDEN}`)), '<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode >>')],
    ['a stream typed /XRef (no table points at it)', () => stream7('0000000', '<< /Type /XRef /Size 1 /W [1 4 2] /Root 1 0 R >>')],
    ['a stream typed /XRef, packed with Flate', () => stream7(deflateSync(Buffer.alloc(7)), '<< /Size 1 /W [1 4 2] /Root 1 0 R /Type /XRef /Filter /FlateDecode >>')],
  ],
  P8: [
    // Lock check round 1.
    ['row 0 in use, pointing into a photo, and no object 0', () => { const add: PObj[] = [{ n: 7, dict: '<< >>', data: L('photo photo photo') }]; const at = cv({ add }).toString('latin1').indexOf('photo photo'); return cv({ add, table: (rows) => TABLE(rows).replace('0000000000 65535 f', `${String(at).padStart(10, '0')} 00000 n`) }); }],
    ['a row one byte past its object', () => cv({ rows: listed((r) => (r.n === 5 ? { ...r, at: r.at + 1 } : r)) })],
    ['a row that points into the object before (30 bytes early)', () => cv({ rows: listed((r) => (r.n === 5 ? { ...r, at: r.at - 30 } : r)) })],
    ['the rows of two objects changed over', () => cv({ rows: (rows) => rows.map((r) => (r.n === 5 ? { ...r, at: rows[5]!.at } : r.n === 6 ? { ...r, at: rows[4]!.at } : r)) })],
    ['a row one byte early, on the last letter of the endobj before', () => cv({ change: { 4: { close: '\nendobj\n' }, 5: { before: '' } }, rows: listed((r) => (r.n === 5 ? { ...r, at: r.at - 2 } : r)) })],
    ['a row four spaces before its object', () => cv({ change: { 5: { before: '    ' } }, rows: listed((r) => (r.n === 5 ? { ...r, at: r.at - 4 } : r)) })],
    ['a row one tab before its object (only CR, LF and spaces are allowed there)', () => cv({ change: { 5: { before: '\t' } }, rows: listed((r) => (r.n === 5 ? { ...r, at: r.at - 1 } : r)) })],
    ['a row that points into stream data, at an object written there with its header spelled 7 0 %, obj on the next line', () => {
      const data = `Ayanda\n7 0 %\nobj ${HIDDEN}`; // breaks P10 too: the object must have a header to be found
      const b = cv({ add: [{ n: 8, dict: '<< >>', data: L(data) }] }).toString('latin1');
      const at = b.indexOf('7 0 %');
      return cv({ add: [{ n: 8, dict: '<< >>', data: L(data) }], rows: listed((r) => (r.n === 7 ? { n: 7, at, use: 'n' } : r)) });
    }],
    ['a row that points into a photo, for an object that is not there', () => { const add: PObj[] = [{ n: 8, dict: '<< >>', data: L('photo photo photo') }]; const at = cv({ add }).toString('latin1').indexOf('photo photo'); return cv({ add, rows: listed((r) => (r.n === 7 ? { n: 7, at, use: 'n' } : r)) }); }],
    ['a row for an object that is not there, at another object\'s place', () => cv({ add: [{ n: 8, text: 'null' }], rows: (rows) => rows.map((r) => (r.n === 7 ? { n: 7, at: rows[0]!.at, use: 'n' } : r)) })],
    ['an object whose row is missing (the table stops one short)', () => cv({ add: [{ n: 7, text: '(Ayanda)' }], rows: (rows) => rows.slice(0, 6) })],
    ['an object whose row says free', () => cv({ add: [{ n: 7, text: '(Ayanda)' }], rows: listed((r) => (r.n === 7 ? { ...r, at: 0, use: 'f' } : r)) })],
    ['an object whose row is in use with place 0', () => cv({ add: [{ n: 7, text: '(Ayanda)' }], rows: listed((r) => (r.n === 7 ? { ...r, at: 0 } : r)) })],
    ['a table in two sections', () => cv({ table: (rows) => `xref\n0 4\n${row({ n: 0, at: 0, use: 'f' })}${rows.slice(0, 3).map((r) => row(r)).join('')}4 3\n${rows.slice(3).map((r) => row(r)).join('')}` })],
    ['a table whose one section starts at 1', () => cv({ table: (rows) => `xref\n1 6\n${rows.map((r) => row(r)).join('')}` })],
    ['a table with one row fewer than it says', () => cv({ table: (rows) => TABLE(rows).replace('xref\n0 7', 'xref\n0 8') })],
    ['a table with one row more than it says', () => cv({ add: [{ n: 8, text: 'null' }], table: (rows) => TABLE(rows).replace('xref\n0 9', 'xref\n0 8') })],
    ['rows of 19 bytes', () => cv({ table: (rows) => TABLE(rows).replaceAll(' \n', '\n') })],
    ['rows of 21 bytes', () => cv({ table: (rows) => TABLE(rows).replaceAll(' \n', '  \n') })],
    ['no table at all', () => cv({ table: () => '' })],
    ['the table written twice', () => cv({ table: (rows) => `${TABLE(rows)}${TABLE(rows)}` })],
    ['an object after the table', () => cv({ table: (rows) => `${TABLE(rows)}8 0 obj\nnull\nendobj\n` })],
  ],
  P9: [
    // Lock check round 1.
    ['a comment between the table and trailer', () => cv({ table: (rows) => `${TABLE(rows)}% note\n` })],
    ['a comment between the trailer dictionary and startxref', () => cv({ trailer: (size) => `${TRAILER(size)}\n% note` })],
    ['/Prev in the trailer', () => cv({ trailer: '/Prev 0' })],
    ['/XRefStm in the trailer', () => cv({ trailer: '/XRefStm 9' })],
    ['a key in the trailer that is not one of the five (/Note)', () => cv({ trailer: '/Note (a)' })],
    ['/Encrypt in the trailer (P11 names it too)', () => cv({ trailer: '/Encrypt 5 0 R' })],
    ['no /Root', () => cv({ trailer: (size) => `<< /Size ${size} /Info 6 0 R >>` })],
    ['a /Root that names the pages, not the catalog', () => cv({ trailer: (size) => `<< /Size ${size} /Root 2 0 R >>` })],
    ['a /Root that names an object that is not there', () => cv({ trailer: (size) => `<< /Size ${size} /Root 60 0 R >>` })],
    ['a /Root written in the trailer itself', () => cv({ trailer: (size) => `<< /Size ${size} /Root << /Type /Catalog /Pages 2 0 R >> >>` })],
    ['a catalog with no /Type', () => cv({ change: { 1: { text: '<< /Pages 2 0 R >>' } } })],
    ['two trailers', () => cv({ trailer: (size) => `${TRAILER(size)}\ntrailer\n${TRAILER(size)}` })],
    ['startxref one byte off', () => cv({ startxref: (at) => at + 1 })],
    ['startxref 0', () => cv({ startxref: () => 0 })],
    ['a second %%EOF', () => cv({ end: '\n%%EOF\n%%EOF\n' })],
    ['a second startxref and %%EOF', () => cv({ end: (at) => `\n%%EOF\nstartxref\n${at}\n%%EOF\n` })],
    ['one byte after the end', () => cv({ end: '\n%%EOF\nx' })],
    ['one byte right after %%EOF', () => cv({ end: '\n%%EOFx' })],
    ['a NUL after the end', () => cv({ end: '\n%%EOF\n\x00' })],
    ['a comment after the end', () => cv({ end: '\n%%EOF\n% saved twice\n' })],
    ['no %%EOF', () => cv({ end: '\n' })],
    ['a comment between startxref and %%EOF', () => cv({ end: '\n% end\n%%EOF\n' })],
    ['a later edit: one more object, table, trailer and ending after the first', () => cv({ end: (at) => {
      const b = cv().length; const second = `\n%%EOF\n7 0 obj\n(Zulu)\nendobj\n`; const tableAt = b + second.length - 7;
      return `${second}xref\n0 1\n${row({ n: 0, at: 0, use: 'f' })}7 1\n${row({ n: 7, at: b, use: 'n' })}trailer\n<< /Size 8 /Root 1 0 R /Prev ${at} >>\nstartxref\n${tableAt}\n%%EOF\n`;
    } })],
  ],
  P10: [
    // Lock check round 1.
    ['an object header in stream data marked /FlateDecode', () => stream7('Ayanda 8 0 obj Zulu', '<< /Filter /FlateDecode >>')],
    ['an object header in a photo (/DCTDecode)', () => stream7('photo 8 0 obj photo', `<< ${IMAGE} /Filter /DCTDecode >>`)],
    ['obj 300 spaces after a number, in stream data', () => stream7(`Ayanda 8 0${' '.repeat(300)}obj Zulu`)],
    ['an object header in text in the trailer', () => cv({ trailer: '/ID [ (x 8 0 obj) (b) ]' })],
    ['8 0 obj at the very end of text', () => obj7('<< /Subject (Ayanda 8 0 obj) >>')],
    ['8 0 obj at the end of stream data, before the line break', () => stream7('Ayanda 8 0 obj')],
    ['8 0 obj at the very end of stream data, with endstream right after it (that e is not data)', () => stream7('Ayanda 8 0 obj', '<< >>', { endData: 'endstream' })],
    ...([['stream data', (t: string) => stream7(`Ayanda ${t} Zulu`)], ['text', (t: string) => obj7(`<< /Subject (Ayanda ${t} Zulu) >>`)]] as [string, (t: string) => Buffer][]).flatMap(([where, put]): File[] => [
      ...['endobj', 'xref', '/ObjStm', '/XRef', 'trailer <<', 'trailer<', 'trailer\n\t%', '8 0 obj', '8 0obj', '8 - obj', '8 + obj', '8 0. obj', '8 0 \r\n\t obj', '8 0\x00obj', '8 0\x0cobj', 'driver, trailer and trailer <'].map((t): File => [`${JSON.stringify(t)} in ${where}`, () => put(t)]),
      // D-446.16: `obj` counts unless a letter (A to Z, a to z) follows it.
      ...([['a space', ' Zulu'], ['a line feed', '\nZulu'], ['<', '<< /A 1 >>'], ['[', '[ 1 ]'], ['/', '/A'], ['(', '(Zulu)'], ['a digit', '1'], ['a NUL', '\x00'], ['a letter outside ASCII', '\xe9']] as [string, string][])
        .map(([what, after]): File => [`8 0 obj and then ${what}, in ${where}`, () => put(`8 0 obj${after}`)]),
      ...['10 objects, then 8 0 obj <<', '8 0 obj << then 10 objects', '10 objects, 8 0 obj <<, 2026 objectives'].map((t): File => [`${JSON.stringify(t)} in ${where}: every obj is looked at`, () => put(t)]),
      // The five words above, and `/Encrypt`: in text, P11 names it too.
      [`"/Encrypt" in ${where}`, () => put('/Encrypt 5 0 R')],
    ]),
    ['an object inside a text string, with /JS spelled in codes', () => obj7('<< /Subject (x\n8 0 obj\n<< /S /J#61vaScript /J#53 (a) >>\nendobj\n) >>')],
    ['the same, with no endobj after it', () => obj7('<< /Subject (x\n8 0 obj\n<< /S /J#61vaScript /J#53 (a) >>) >>')],
    ['an object header in text inside a list inside a dictionary', () => obj7('<< /A [ (x 8 0 obj) ] >>')],
    ['an object header in the document title', () => cv({ info: '/Title (8 0 obj)' })],
    ['an object header at the very start of stream data after a line of 100,000 letters', () => stream7(`${'a'.repeat(100_000)}\n8 0 obj\nnull`)],
  ],
  P11: [
    // Lock check round 1.
    ['/JavaScript inside text in the trailer', () => cv({ trailer: '/ID [ (see /JavaScript here) (b) ]' })],
    ...ACTIVE.map(([n, t]): File => [`${n} in an object`, () => obj7(t)]),
    ...ACTIVE.filter(([n]) => n !== '/Encrypt').map(([n]): File => [`${n} inside text`, () => obj7(`<< /Subject (see ${n} here) >>`)]),
    ['/JS_ (a name is ended by any character that is not a letter or digit)', () => obj7('<< /JS_ (a) >>')],
    ['/JavaScript deep inside lists and dictionaries', () => obj7('[ [ << /A [ << /S /JavaScript >> ] >> ] ]')],
    ['/JS in the dictionary of a stream', () => stream7('Ayanda', '<< /JS (a) >>')],
    ['/JavaScript in the page', () => cv({ page: '/AA << /O << /S /JavaScript >> >>' })],
    ['a script action opened by /OpenAction', () => cv({ catalog: '/OpenAction 7 0 R', add: [{ n: 7, text: HIDDEN }] })],
    ['a script in the last object of a 1 MB file', () => cv({ add: [{ n: 7, dict: '<< >>', data: Buffer.alloc(MB, 'a') }, { n: 8, text: HIDDEN }] })],
  ],
};

/** A photo of `n` bytes that starts and ends as a JPEG does, with `marks` written in it. */
function photo(n: number, marks: string[] = []): Buffer {
  const b = Buffer.alloc(n); let x = 4463;
  for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; b[i] = x & 255; }
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(b); Buffer.from([0xff, 0xd9]).copy(b, n - 2);
  marks.forEach((m, i) => L(m).copy(b, Math.floor(((i + 1) * n) / (marks.length + 1))));
  return b;
}
const IMAGE = '/Type /XObject /Subtype /Image /Width 900 /Height 1200 /ColorSpace /DeviceRGB /BitsPerComponent 8';
const flate = (t: string) => deflateSync(L(t));
/** LibreOffice's shape: a comment line of 8 high bytes, each /Length in an object of its own, objects out of order, /DocChecksum. */
const libreOffice = () => { const data = flate(TEXT); return plainPdf({
  head: '%PDF-1.6\n%\xc3\xa4\xc3\xbc\xc3\xb6\xc3\x9f\n',
  objs: [
    { n: 2, dict: '<</Length 3 0 R/Filter/FlateDecode>>', data, close: '\nendobj\n\n' }, { n: 3, text: String(data.length), close: '\nendobj\n\n' },
    { n: 5, text: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', close: '\nendobj\n\n' }, { n: 6, text: '<</F1 5 0 R\n>>', close: '\nendobj\n\n' },
    { n: 1, text: '<</Type/Page/Parent 4 0 R/Resources<</Font 6 0 R/ProcSet[/PDF/Text]>>/MediaBox[0 0 595.303937007874 841.889763779528]/Contents 2 0 R>>', close: '\nendobj\n\n' },
    { n: 4, text: '<</Type/Pages\n/Resources<</Font 6 0 R>>\n/MediaBox[ 0 0 595 841 ]\n/Kids[ 1 0 R ]\n/Count 1>>', close: '\nendobj\n\n' },
    { n: 7, text: '<</Type/Catalog/Pages 4 0 R\n/OpenAction[1 0 R /XYZ null null 0]\n/Lang(en-ZA)\n>>', close: '\nendobj\n\n' },
    { n: 8, text: '<</Creator<FEFF005700720069007400650072>\n/Producer<FEFF004C0069006200720065>\n/CreationDate(D:20261201090000+02\'00\')>>', close: '\nendobj\n\n' },
  ],
  trailer: (size) => `<</Size ${size}/Root 7 0 R\n/Info 8 0 R\n/ID [ <4E483434363363765F69645F30303031>\n<4E483434363363765F69645F30303031> ]\n/DocChecksum /4E483434363363765F69645F30303031\n>>`,
}); };
/** The shape of Google Docs and of Chrome's own print (one maker): `<</Key` and one key a line, a four-byte comment line, structure labels. */
const skia = (creator: string, head: string, end: string) => plainPdf({
  head,
  objs: [
    { n: 1, text: `<</Title (Curriculum vitae)\n${creator}>>` }, { n: 3, text: '<</ca 1\n/BM /Normal>>' },
    { n: 6, dict: '<</Filter /FlateDecode\n>>', data: flate(TEXT), word: ' stream\n' },
    { n: 2, text: '<</Type /Page\n/Resources <</ProcSet [/PDF /Text /ImageB /ImageC /ImageI]\n/ExtGState <</G3 3 0 R>>\n/Font <</F1 4 0 R>>>>\n/MediaBox [0 0 596 842]\n/Contents 6 0 R\n/StructParents 0\n/Tabs /S\n/Parent 7 0 R>>' },
    { n: 7, text: '<</Type /Pages\n/Count 1\n/Kids [2 0 R]>>' },
    { n: 8, text: '<</Type /StructElem\n/S /P\n/P 9 0 R\n/Pg 2 0 R\n/K 0>>' }, { n: 9, text: '<</Type /StructTreeRoot\n/K 8 0 R>>' },
    { n: 10, text: '<</Type /Catalog\n/Pages 7 0 R\n/MarkInfo <</Marked true>>\n/StructTreeRoot 9 0 R\n/ViewerPreferences <</DisplayDocTitle true>>>>' },
    { n: 4, text: '<</Type /Font\n/Subtype /Type1\n/BaseFont /Helvetica>>' }, { n: 5, text: 'null' },
  ],
  trailer: (size) => `<</Size ${size}\n/Root 10 0 R\n/Info 1 0 R>>`, end,
});
/** A Mac's shape: 11 high bytes, /Length in an object of its own, and one row in use with place 0 for an object that is not there. */
const mac = () => { const data = flate(TEXT); return plainPdf({
  head: '%PDF-1.3\n%\xc4\xe5\xf2\xe5\xeb\xa7\xf3\xa0\xd0\xc4\xc6\n',
  objs: [
    { n: 4, dict: '<< /Length 5 0 R /Filter /FlateDecode >>', data }, { n: 5, text: String(data.length) },
    { n: 2, text: '<< /Type /Page /Parent 3 0 R /Resources 6 0 R /Contents 4 0 R /MediaBox [0 0 595 842] >>' },
    { n: 6, text: '<< /ProcSet [ /PDF /Text ] /ColorSpace << /Cs1 [ /DeviceRGB ] >> /Font << /F1 8 0 R >> >>' },
    { n: 3, text: '<< /Type /Pages /MediaBox [0 0 595 842] /Count 1 /Kids [ 2 0 R ] >>' }, { n: 9, text: '<< /Type /Catalog /Pages 3 0 R >>' },
    { n: 8, text: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' }, { n: 1, text: '<< /Title (Curriculum vitae) /Producer (Mac OS X 10.6 Quartz PDFContext) >>' },
  ],
  rows: listed((r) => (r.n === 7 ? { ...r, at: 0, use: 'n' } : r)),
  trailer: (size) => `<< /Size ${size} /Root 9 0 R /Info 1 0 R /ID [ <4e483434363363765f69645f30303031>\n<4e483434363363765f69645f30303031> ] >>`,
}); };
/** Microsoft Print to PDF's shape: CR LF everywhere, no comment line, and every row one line break before its object. */
const printToPdf = () => plainPdf({
  head: '%PDF-1.7\r\n\r\n', eol: '\r\n',
  objs: [
    { n: 1, text: '<<\r\n/Type /Catalog\r\n/Pages 2 0 R\r\n>>' }, { n: 2, text: '<<\r\n/Type /Pages\r\n/Kids [ 3 0 R ]\r\n/Count 1\r\n>>' },
    { n: 3, text: '<<\r\n/Type /Page\r\n/Parent 2 0 R\r\n/MediaBox [ 0 0 595.32 841.92 ]\r\n/Resources <<\r\n/Font << /F1 5 0 R >>\r\n>>\r\n/Contents 4 0 R\r\n>>' },
    { n: 4, dict: '<<\r\n/Filter /FlateDecode\r\n>>', data: flate(TEXT) }, { n: 5, text: '<<\r\n/Type /Font\r\n/Subtype /Type1\r\n/BaseFont /Helvetica\r\n>>' },
    { n: 6, text: '<<\r\n/Producer (Microsoft: Print To PDF)\r\n/Title (Curriculum vitae)\r\n>>' },
  ],
  rows: listed((r) => ({ ...r, at: r.at - 2 })), trailer: (size) => `<<\r\n/Info 6 0 R\r\n/Root 1 0 R\r\n/Size ${size}\r\n>>`,
});

/** AC-3b: PDFs that must save. */
export const PDF_SAVED: File[] = [
  ['the plain CV every refused file here is made from', () => cv()],
  ['LibreOffice\'s shape', libreOffice],
  ['Google Docs\' shape', () => skia('/Producer (Skia/PDF m122 Google Docs Renderer)', '%PDF-1.4\n%\xd3\xeb\xe9\xe1\n', '\n%%EOF\n')],
  ['Chrome\'s print shape (nothing after %%EOF)', () => skia('/Creator (Chromium)\n/Producer (Skia/PDF m131)\n/CreationDate (D:20261201090000+00\'00\')', '%PDF-1.4\n%\xd3\xeb\xe9\xe1\n', '\n%%EOF')],
  ['a Mac\'s shape: a row in use with place 0 for an object that is not there', mac],
  ['Print to PDF\'s shape: every row one line break early', printToPdf],
  ['bookmarks, with /First, /Last, /Next and /Prev', () => cv({ catalog: '/Outlines 7 0 R /PageMode /UseOutlines', add: [{ n: 7, text: '<< /Type /Outlines /First 8 0 R /Last 9 0 R /Count 2 >>' }, { n: 8, text: '<< /Title (Work) /Parent 7 0 R /Next 9 0 R /Dest [3 0 R /Fit] >>' }, { n: 9, text: '<< /Title (Study) /Parent 7 0 R /Prev 8 0 R /Dest [3 0 R /Fit] >>' }] })],
  ['web, mail and phone links (/URI, and /F 4 on each)', () => cv({ page: '/Annots [7 0 R 8 0 R 9 0 R]', add: ['https://portfolio.example/ayanda', 'mailto:ayanda.zulu@mail.example', 'tel:+27825550101'].map((u, i) => ({ n: 7 + i, text: `<< /Type /Annot /Subtype /Link /F 4 /Border [0 0 0] /Rect [72 ${600 - i * 20} 300 ${614 - i * 20}] /A << /Type /Action /S /URI /URI (${u}) >> >>` })) })],
  ['a form with no scripts', () => cv({ catalog: '/AcroForm << /Fields [7 0 R] /NeedAppearances true /DA (/F1 0 Tf 0 g) >>', page: '/Annots [7 0 R]', add: [{ n: 7, text: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (phone) /V (+27 82 555 0101) /F 4 /Rect [72 600 300 614] /P 3 0 R >>' }] })],
  ['/OpenAction, /AA and /GoToR', () => cv({ catalog: '/OpenAction [3 0 R /Fit] /AA << /WC 7 0 R >>', add: [{ n: 7, text: '<< /S /GoToR /F (references.pdf) /D [0 /Fit] >>' }] })],
  ['a 4 MB photo (/DCTDecode) whose data holds /JS), /EF  and /JavaScript ', () => cv({ add: [{ n: 7, dict: `<< ${IMAGE} /Filter /DCTDecode >>`, data: photo(4 * MB, ['/JS)', '/EF ', '/JavaScript ']) }] })],
  ['"Trailer driver" as the title, and trailer in stream data and in text', () => cv({ info: '/Title (Trailer driver) /Subject (Code 14 trailer driver, trailer (superlink), 2019)', add: [{ n: 7, dict: '<< >>', data: L('trailer driver\ntrailer\nsuperlink') }] })],
  ['words with obj in them, in text and in stream data (subject, objectives, object)', () => cv({ info: '/Subject (Career objectives) /Keywords (objective, subject, an object)', add: [{ n: 7, dict: '<< >>', data: L('<dc:subject>Career objectives</dc:subject> object') }] })],
  ['a number and then a word that starts with obj, in the title, other text, page text, stream data, a bookmark and a form value (2026 objectives, 10 objects; D-446.16)', () => cv({
    info: '/Title (Ayanda Zulu, 2026 objectives) /Subject (10 objects) /Keywords (2026\nobjectives, 10objects, 3. objective, 5 - objection, 3 objC)', catalog: '/Outlines 8 0 R /AcroForm << /Fields [10 0 R] >>', page: '/Annots [10 0 R]',
    change: { 4: { data: L(`${TEXT}\nBT /F1 12 Tf 72 700 Td (2026 objectives) Tj 0 -16 Td (Counted 10 objects a day) Tj ET`) } },
    add: [{ n: 7, dict: '<< /Type /Metadata /Subtype /XML >>', data: L('<dc:title>2026 objectives</dc:title> 10 objects\n2026\nobjectives 10objects 3. objective 5 - objection 3 objC') },
      { n: 8, text: '<< /Type /Outlines /First 9 0 R /Last 9 0 R /Count 1 >>' }, { n: 9, text: '<< /Title (2026 objectives) /Parent 8 0 R /Dest [3 0 R /Fit] >>' },
      { n: 10, text: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (goals) /V (10 objects) /F 4 /Rect [72 600 300 614] /P 3 0 R >>' }] })],
  ['the font /Times#20New#20Roman, and other codes that are not letters or digits', () => cv({ change: { 5: { text: '<< /Type /Font /Subtype /TrueType /BaseFont /Times#20New#20Roman#2cBold /Name /A#2DB#28x#29 >>' } } })],
  ['names that only start like a refused one', () => obj7('<< /JSON 1 /Javascripty 2 /EFx 3 /XFA1 4 /Encrypted 5 /Launcher 6 /GoToEnd 7 /Firstname (Ayanda) /First1 (Zulu) /Previous 8 >>')],
  ['every kind of value: numbers with a sign or a dot, hex text, true, false, null, 0 0 R, empty lists and dictionaries, 40 deep', () => obj7(`<< /A [ 1 -2 +3 4.5 -.5 .5 6. 0 007 ] /B <4e48 34343> /C [ true false null 0 0 R 5 0 R ] /D [] /E << >> /F <> /G () /H ${nested(40)} >>`)],
  ['text with brackets, escapes, %, <<, >> and line breaks in it', () => obj7('<< /Subject (a \\) b \\( c (d (e)) 100% << >> [ ] / \\\\) /Keywords (one\ntwo\\\nthree \\101) >>')],
  ['stream, CR LF, the data, CR LF, endstream', () => cv({ add: [{ n: 7, dict: '<< >>', data: L('Ayanda'), word: '\r\nstream\r\n', endData: '\r\nendstream' }] })],
  ['endstream right after the data, with no line break', () => cv({ add: [{ n: 7, dict: '<< >>', data: L('Ayanda '), endData: 'endstream' }] })],
  ['an empty stream', () => stream7('')],
  ['a Flate stream with /DecodeParms', () => stream7(flate('\x02aaaa\x02bbbb'), '<< /Filter /FlateDecode /DecodeParms << /Predictor 15 /Columns 4 >> >>')],
  ['a /Length that names a later number', () => cv({ add: [{ n: 7, dict: '<< /Length 8 0 R >>', data: L('Ayanda') }, { n: 8, text: '6' }] })],
  ['free rows for numbers that are not used', () => cv({ add: [{ n: 20, text: '(Ayanda)' }] })],
  ['a row three spaces before its object', () => cv({ change: { 5: { before: '   ' } }, rows: listed((r) => (r.n === 5 ? { ...r, at: r.at - 3 } : r)) })],
  ['version 1.0, no comment line', () => cv({ head: '%PDF-1.0\n' })],
  ['a comment line of 16 high bytes', () => cv({ head: `%PDF-1.5\n%${'\x80'.repeat(8)}${'\xff'.repeat(8)}\n` })],
  ['CR as the line break everywhere', () => cv({ head: '%PDF-1.4\r', eol: '\r', add: [{ n: 7, dict: '<< >>', data: L('Ayanda'), word: '\rstream\n' }], change: { 4: { word: '\rstream\r\n' } } })],
];

/** The file near the 5 MB limit, and what fills it. */
export const MAX_CV = 5 * MB;
const fill = (unit: string, room: number) => unit.repeat(Math.floor(room / unit.length));
const ROOM = MAX_CV - 2 * KB;
/** Many small objects, each with its row: about 65 bytes an object. */
const many = (n: number) => cv({ add: Array.from({ length: n }, (_x, i) => ({ n: 7 + i, text: '<</A 1/B(b)>>' })) });
/** AC-5: 5 MB PDFs of the shapes a check that tries a pattern again and again, or keeps what it reads, is slow or heavy on. */
export const SLOW_PDF_3: File[] = [
  ['40,000 small objects, each with its row', () => many(40_000)],
  ['one list of 2,600,000 numbers', () => obj7(`[ ${fill('1 ', ROOM)}]`)],
  ['one list of 870,000 references', () => obj7(`[ ${fill('5 0 R ', ROOM)}]`)],
  ['opening brackets of text that never closes', () => obj7(fill('(', ROOM))],
  ['opening brackets of lists', () => obj7(fill('[', ROOM))],
  ['opening brackets of dictionaries', () => obj7(fill('<<', ROOM))],
  ['one name of 5 MB', () => obj7(`/${fill('a', ROOM)}`)],
  ['one name of 5 MB of codes', () => obj7(`/${fill('#20', ROOM)}`)],
  ['one number of 5 MB', () => obj7(fill('1', ROOM))],
  ['white space between two objects', () => cv({ change: { 5: { before: fill(' ', ROOM) } } })],
  ['white space after the end', () => cv({ end: `\n%%EOF${fill(' \n', ROOM)}` })],
  ['trailer and spaces repeated in stream data', () => stream7(fill('trailer     ', ROOM))],
  ['spaces then obj repeated in stream data', () => stream7(fill(`${' '.repeat(2000)}obj`, ROOM))],
  ['almost the word endstream repeated in stream data', () => stream7(fill('endstrea', ROOM))],
  ['one run of spaces in stream data', () => stream7(fill(' ', ROOM))],
  ['one text of 5 MB', () => obj7(`(${fill('Ayanda ', ROOM)})`)],
  ['one text that is a run of spaces', () => obj7(`(${fill(' ', ROOM)})`)],
  ['one dictionary of 450,000 keys', () => obj7(`<< ${Array.from({ length: 450_000 }, (_x, i) => `/${(i + 46_656).toString(36)} 1 `).join('')}>>`)],
  ['1 and a space repeated between objects', () => cv({ change: { 5: { before: fill('1 ', ROOM) } } })],
];

// ================================================================================================ Word

/** The declaration of the parts written whole here (lock check round 1). */
const DECLX = '<?xml version="1.0" encoding="UTF-8"?>';
const DDE = 'DDEAUTO c:\\\\windows\\\\system32\\\\cmd.exe &quot;/k calc&quot;';
const p = (inside: string) => `<w:p>${inside}</w:p>`;
const t = (x: string) => `<w:r><w:t xml:space="preserve">${x}</w:t></w:r>`;
const begin = '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'; const separate = '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'; const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
const piece = (x: string) => `<w:r><w:instrText xml:space="preserve">${x}</w:instrText></w:r>`;
/** A field in pieces: `between` stands between begin and separate as it is; `shown` is the result. */
const field = (between: string, shown = t('x')) => p(`${begin}${between}${separate}${shown}${end}`);
const code = (...pieces: string[]) => field(pieces.map(piece).join(''));
const simple = (instr: string, inside = t('x')) => p(`<w:fldSimple w:instr="${instr}">${inside}</w:fldSimple>`);

type Doc = {
  /** Body text after the ordinary paragraphs. */ body?: string;
  /** More parts. A part with no text gets an ordinary one for its name. */ add?: ZPart[];
  /** Changes the text of a part by name (it must change something). */ change?: Record<string, (s: string) => string>;
  /** Changes how a part is written in the ZIP. */ write?: Record<string, Partial<ZPart>>;
  /** Links added to word/_rels/document.xml.rels. */ link?: string[];
  /** Elements added to [Content_Types].xml. */ types?: string[];
  /** Parts left out. */ without?: string[];
  zip?: ZipOptions;
};
const BASE = ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels', 'word/styles.xml', 'word/settings.xml', 'docProps/core.xml', 'word/media/image1.png'];
/** An ordinary .docx of eight parts, its content types and links always those of the parts in it, with what a case changes. */
const docx = (o: Doc = {}): Buffer => {
  const add = o.add ?? []; const names = [...BASE.filter((n) => !o.without?.includes(n)), ...add.map((x) => x.name)];
  const textOf = (n: string): string => {
    const s = n === '[Content_Types].xml' ? contentTypes(names, o.types) : n === '_rels/.rels' ? mainLinks(names) : n === 'word/_rels/document.xml.rels' ? links([...linksTo(names), ...(o.link ?? [])])
      : n === 'word/document.xml' ? partText(n).replace('<w:sectPr>', `${p(t('Assistant baker, Harbour Breads, Durban'))}${o.body ?? ''}<w:sectPr>`) : n.endsWith('.rels') ? links([]) : partText(n);
    const c = o.change?.[n];
    if (!c) return s;
    const out = c(s);
    if (out === s) throw new Error(`the change to ${n} changed nothing`);
    return out;
  };
  const parts = names.map((n): ZPart => {
    const own = add.find((x) => x.name === n) ?? { name: n };
    const media = /\.(?:png|jpeg|jpg|gif|bmp|tif|tiff|emf|wmf|svg|odttf|bin)$/.test(n);
    return { ...own, ...(own.data || own.text !== undefined || own.raw ? {} : media ? { data: Buffer.alloc(600, 7) } : { text: textOf(n) }), ...o.write?.[n] };
  });
  return zipOf(parts, o.zip);
};
const part = (name: string, text?: string): ZPart => ({ name, text });
const DOC = 'word/document.xml'; const TYPES = '[Content_Types].xml'; const DOC_RELS = 'word/_rels/document.xml.rels';
const swap = (a: string, b: string) => (s: string) => s.replace(a, b);
const utf16 = (s: string) => Buffer.from(s, 'utf16le');
const MAIN = wordType('document.main');
const badCode = (c: string): File => [`the field code ${c}`, () => docx({ body: code(` ${c} `) })];
const goodCode = (c: string): File => [`the field code ${c}`, () => docx({ body: code(` ${c} `) })];
const unlisted = (name: string, type?: string): File => [`a part named ${name}`, () => docx({ add: [part(name, name.endsWith('.rels') ? links([]) : '<x/>')], ...(type ? { types: [byDefault(name.slice(name.lastIndexOf('.') + 1), type)] } : {}) })];
const linked = (type: string, to: string, add: ZPart[] = []): File => [`a ${type} link to ${to}`, () => docx({ add, link: [link('rId90', type, to)] })];
const outside = (type: string, to: string, mode = 'External'): File => [`a ${type} link to ${to}, TargetMode ${JSON.stringify(mode)}`, () => docx({ link: [link('rId90', type, to, mode)] })];

/** AC-4: .docx files that must be refused, by the rule each breaks. */
export const WORD_REFUSED: Record<string, File[]> = {
  'W-a': [
    // Lock check round 1.
    ...[7, 8, 9, 10, 14].map((b): File => [`flag bit ${b}`, () => docx({ write: { 'word/settings.xml': { flags: 1 << b } } })]),
    ['four bytes between two parts', () => docx({ write: { 'word/styles.xml': { before: Buffer.from('junk') } } })],
    ['four bytes before the first part (the file still starts with a part\'s mark)', () => docx({ write: { [TYPES]: { before: u32(0x04034b50) } } })],
    ['a whole part between two others that the directory does not name', () => docx({ write: { 'word/styles.xml': { before: zipOf([part('word/settings.xml', partText('word/settings.xml'))]).subarray(0, 60) } } })],
    ['four bytes between the last part and the directory', () => docx({ zip: { beforeDirectory: Buffer.from('junk') } })],
    ['four bytes between the directory and the end record', () => docx({ zip: { beforeEnd: () => Buffer.from('junk') } })],
    ['the directory in another order than the parts', () => docx({ zip: { order: (d) => [...d.slice(0, 5), d[6]!, d[5]!, ...d.slice(7)] } })],
    ['a local header with another name', () => docx({ write: { 'word/settings.xml': { localName: 'word/comments.xml' } } })],
    ['a local header with the same name in capitals', () => docx({ write: { 'word/settings.xml': { localName: 'word/SETTINGS.xml' } } })],
    ['a local header with another method', () => docx({ write: { 'word/settings.xml': { localMethod: 0 } } })],
    ['a local header with other flags', () => docx({ write: { 'word/settings.xml': { localFlags: 2 } } })],
    ['the encryption flag (bit 0)', () => docx({ write: { 'word/settings.xml': { flags: 1 } } })],
    ...[4, 5, 6, 12, 13, 15].map((b): File => [`flag bit ${b}`, () => docx({ write: { 'word/settings.xml': { flags: 1 << b } } })]),
    ['two parts whose names differ only in capitals', () => docx({ add: [part('word/fonts/Font1.odttf'), part('word/fonts/font1.odttf')] })],
    ['two parts with the same name', () => docx({ add: [part('word/comments.xml'), part('word/comments.xml')], change: { [TYPES]: (s) => s.replace(override('word/comments.xml', wordType('comments')), '') } })],
    ['a Zip64 extra field (id 1) in the local header', () => docx({ write: { 'word/settings.xml': { localExtra: extra(1, Buffer.alloc(16)) } } })],
    ['a Zip64 extra field (id 1) in the directory', () => docx({ write: { 'word/settings.xml': { dirExtra: extra(1, Buffer.alloc(8)) } } })],
    ['a Zip64 extra field after an ordinary one', () => docx({ write: { 'word/settings.xml': { localExtra: Buffer.concat([extra(0xa220, Buffer.alloc(4)), extra(1, Buffer.alloc(16))]) } } })],
    ['a Zip64 record and its locator before the end record', () => docx({ zip: { beforeEnd: (at, size, n) => Buffer.concat([zip64Record(at, size, n), u32(0x07064b50), u32(0), u32(at + size), u32(0), u32(1)]) } })],
    ['a Zip64 record with no locator', () => docx({ zip: { beforeEnd: (at, size, n) => zip64Record(at, size, n) } })],
    ['an extra field that gives the part a second name (id 0x7075), in the local header', () => docx({ write: { 'word/settings.xml': { localExtra: secondName('word/_rels/settings.xml.rels') } } })],
    ['an extra field that gives the part a second name (id 0x7075), in the directory', () => docx({ write: { 'word/settings.xml': { dirExtra: secondName('word/_rels/settings.xml.rels') } } })],
    ['a local extra field that says it is longer than it is', () => docx({ write: { 'word/settings.xml': { localExtra: extra(0xa220, Buffer.alloc(4), 9) } } })],
    ['a directory extra field that says it is longer than it is', () => docx({ write: { 'word/settings.xml': { dirExtra: extra(0x5455, Buffer.alloc(5), 9) } } })],
    ['a local extra field of two bytes, too short to say what it is', () => docx({ write: { 'word/settings.xml': { localExtra: Buffer.alloc(2) } } })],
  ],
  'W-b': [
    // Lock check round 1.
    (([w, m]: File): File => [`${w}`, m])(unlisted('word/_rels/webSettings.xml.rels')),
    unlisted('word/glossary/document.xml'), unlisted('word/charts/chart1.xml'), unlisted('word/diagrams/data1.xml'), unlisted('word/afchunk.xml'), unlisted('word/document2.xml'), unlisted('word/header.xml'),
    unlisted('word/header1000.xml'), unlisted('word/media/image1000.png'), unlisted('word/media/photo.png'), unlisted('word/media/image..2.png'), unlisted('word/media/image2.svg', 'image/svg+xml'), unlisted('word/media/image2.emf', 'image/x-emf'),
    unlisted('word/embeddings/oleObject1.bin'), unlisted('word/vbaProject.bin'), unlisted('word/activeX/activeX1.xml'), unlisted('word/printerSettings/printerSettings.bin'), unlisted('word/fonts/font 1.odttf'),
    unlisted('word/_rels/settings.xml.rels'), unlisted('word/_rels/styles.xml.rels'), unlisted('customXml/item.xml'), unlisted('customXml/_rels/itemProps1.xml.rels'), unlisted('docProps/thumbnail.gif'), unlisted('docProps/other.xml'),
    unlisted('item1.xml'), unlisted('Word/styles.xml'), unlisted('word/styles.xml.xml'), unlisted('word/foot%6Eotes.xml'), unlisted('word/m\u00e9dia.xml'), unlisted('word/media/Image2.png'), unlisted('Word/media/image2.png'), unlisted('docProps/app.xml/[0].last.piece'),
    ['a folder entry, word/', () => docx({ add: [{ name: 'word/', data: Buffer.alloc(0) }] })],
    ['a folder entry, word/media/', () => docx({ add: [{ name: 'word/media/', data: Buffer.alloc(0) }] })],
  ],
  'W-c': [
    ['a header typed as a footer', () => docx({ add: [part('word/header1.xml')], change: { [TYPES]: swap('header+xml', 'footer+xml') } })],
    ['the styles typed only by the Default for xml', () => docx({ change: { [TYPES]: swap(override('word/styles.xml', wordType('styles')), '') } })],
    ['a png typed image/jpeg by an Override', () => docx({ types: [override('word/media/image1.png', 'image/jpeg')] })],
    ['a Default for png that says image/jpeg', () => docx({ change: { [TYPES]: swap('image/png', 'image/jpeg') } })],
    ['no type for the png', () => docx({ change: { [TYPES]: swap(byDefault('png', 'image/png'), '') } })],
    ['the main type with a parameter (main+xml; v=1)', () => docx({ change: { [TYPES]: swap(MAIN, `${MAIN}; v=1`) } })],
    ['the main type in capitals', () => docx({ change: { [TYPES]: swap('document.main+xml', 'document.MAIN+xml') } })],
    ['the macro-enabled main type', () => docx({ change: { [TYPES]: swap(MAIN, 'application/vnd.ms-word.document.macroEnabled.main+xml') } })],
    ['the template main type', () => docx({ change: { [TYPES]: swap(MAIN, wordType('template.main')) } })],
    ['the main type for a header as well', () => docx({ add: [part('word/header1.xml')], change: { [TYPES]: swap(wordType('header'), MAIN) } })],
    ['a Default that gives every xml part the main type', () => docx({ change: { [TYPES]: swap(byDefault('xml', 'application/xml'), byDefault('xml', MAIN)) } })],
    ['a customXml item typed as a header', () => docx({ add: [part('customXml/item1.xml')], types: [override('customXml/item1.xml', wordType('header'))] })],
    ['a Default for svg, with no such part', () => docx({ types: [byDefault('svg', 'image/svg+xml')] })],
    ['a Default for bin that says vbaProject, with no such part', () => docx({ types: [byDefault('bin', 'application/vnd.ms-office.vbaProject')] })],
    ['an Override for a part that is not on the list of names, with no such part', () => docx({ types: [override('word/vbaProject.bin', 'application/vnd.ms-office.vbaProject')] })],
    ['an Override whose name holds a code (/word/m%61in.xml)', () => docx({ types: [override('word/m%61in.xml', MAIN)] })],
    ['an Override for a missing part, with another part\'s type', () => docx({ types: [override('word/header7.xml', wordType('footer'))] })],
    ['two Defaults for one ending', () => docx({ types: [byDefault('png', 'image/png')] })],
    ['two Overrides for one part', () => docx({ types: [override('word/styles.xml', wordType('styles'))] })],
    ['an element that is not Default or Override', () => docx({ types: ['<Note/>'] })],
    ['an attribute that is not one of theirs', () => docx({ change: { [TYPES]: swap('<Default Extension="png"', '<Default Note="a" Extension="png"') } })],
  ],
  'W-d': [
    // Lock check round 1.
    ...['webSettings', 'fontTable', 'endnotes', 'stylesWithEffects', 'commentsExtended', 'commentsIds', 'commentsExtensible', 'people', 'printerSettings'].map((x): File => { const [w, m] = linked(x, '../customXml/item1.xml', [part('customXml/item1.xml')]); return [`${w}`, m]; }),
    ...['core-properties', 'extended-properties', 'custom-properties', 'thumbnail'].map((x): File => [`a ${x} link to customXml/item1.xml`, () => docx({ add: [part('customXml/item1.xml')], change: { '_rels/.rels': swap('</Relationships>', `${link('rId9', x, 'customXml/item1.xml')}</Relationships>`) } })]),
    ['a customXmlProps link to a part that is no itemProps', () => docx({ add: [part('customXml/item1.xml'), part('customXml/_rels/item1.xml.rels', links([link('rId1', 'customXmlProps', 'item1.xml')]))] })],
    ['an outside template in _rels/.rels', () => docx({ change: { '_rels/.rels': swap('</Relationships>', `${link('rId9', 'attachedTemplate', 'https://templates.example/cv.dotm', 'External')}</Relationships>`) } })],
    ...['footer1', 'footnotes', 'endnotes', 'comments', 'numbering', 'fontTable'].map((x): File => [`a picture from the web in the links of ${x}`, () => docx({ add: [part(`word/${x}.xml`), part(`word/_rels/${x}.xml.rels`, links([link('rId1', 'image', 'https://img.example/a.png', 'External')]))] })]),
    ...['aFChunk', 'attachedTemplate', 'oleObject', 'package', 'control', 'subDocument', 'vbaProject', 'frame', 'glossaryDocument', 'chart', 'mailMergeSource'].map((x) => linked(x, 'media/image1.png')), linked('Styles', 'styles.xml'), linked('IMAGE', 'media/image1.png'),
    outside('image', 'https://img.example/a.png'), outside('attachedTemplate', 'https://templates.example/cv.dotm'), outside('header', 'https://x.example/header1.xml'), outside('customXml', 'https://x.example/item1.xml'), outside('oleObject', 'https://x.example/a.bin'),
    ...['file:///c:/a.docx', 'ftp://x.example/a', '\\\\server\\share\\a', '//server/share/a', 'javascript:alert(1)', 'a.docx', 'ms-word:ofe|u|https://x.example/a.docx', ' https://x.example/'].map((x) => outside('hyperlink', x)),
    outside('hyperlink', 'https://x.example/', 'external'), outside('hyperlink', 'https://x.example/', ' External '), outside('image', 'media/image1.png', 'Other'), outside('image', 'media/image1.png', ''),
    ['a hyperlink to the web with no TargetMode', () => docx({ link: [link('rId90', 'hyperlink', 'https://x.example/')] })],
    ['a hyperlink to a part in the file', () => docx({ link: [link('rId90', 'hyperlink', 'styles.xml')] })],
    linked('image', 'media/image9.png'), linked('header', 'header9.xml'), linked('image', 'media/image%31.png'), linked('image', '..\\word\\media\\image1.png'), linked('image', '../../word/media/image1.png'),
    linked('header', '../customXml/item1.xml', [part('customXml/item1.xml')]), linked('header', 'footer1.xml', [part('word/footer1.xml')]), linked('footer', 'header1.xml', [part('word/header1.xml')]), linked('footer', '../customXml/item1.xml', [part('customXml/item1.xml')]),
    linked('styles', 'settings.xml'), linked('settings', 'styles.xml'), linked('image', 'styles.xml'), linked('image', '../customXml/item1.xml', [part('customXml/item1.xml')]), linked('footnotes', '../customXml/item1.xml', [part('customXml/item1.xml')]),
    linked('comments', '../customXml/item1.xml', [part('customXml/item1.xml')]), linked('numbering', '../docProps/core.xml'), linked('theme', 'styles.xml'), linked('customXml', 'header1.xml', [part('word/header1.xml')]), linked('font', 'media/image1.png'),
    ['a second main document link, to word/document.xml', () => docx({ change: { '_rels/.rels': swap('</Relationships>', `${link('rId9', 'officeDocument', 'word/document.xml')}</Relationships>`) } })],
    ['a second main document link, in the document\'s own links', () => docx({ link: [link('rId90', 'officeDocument', 'document.xml')] })],
    ['no main document link', () => docx({ change: { '_rels/.rels': swap(link('rId1', 'officeDocument', 'word/document.xml'), '') } })],
    ['the main document link to a header', () => docx({ add: [part('word/header1.xml')], change: { '_rels/.rels': swap('Target="word/document.xml"', 'Target="word/header1.xml"') } })],
    ['the main document link to customXml/item1.xml', () => docx({ add: [part('customXml/item1.xml')], change: { '_rels/.rels': swap('Target="word/document.xml"', 'Target="customXml/item1.xml"') } })],
    ['an element that is not a Relationship', () => docx({ link: ['<Note/>'] })],
    ['an attribute that is not one of the four', () => docx({ link: [link('rId90', 'image', 'media/image1.png').replace('/>', ' Note="a"/>')] })],
    ['a picture from the web in a header\'s links', () => docx({ add: [part('word/header1.xml'), part('word/_rels/header1.xml.rels', links([link('rId1', 'image', 'https://img.example/a.png', 'External')]))] })],
    ['an outside template in a customXml item\'s links', () => docx({ add: [part('customXml/item1.xml'), part('customXml/_rels/item1.xml.rels', links([link('rId1', 'attachedTemplate', 'https://templates.example/cv.dotm', 'External')]))] })],
  ],
  'W-e': [
    ['a comment in the body', () => docx({ body: `<!-- note -->${p(t('x'))}` })],
    ['a comment between the declaration and the first tag', () => docx({ change: { [DOC]: swap('?>\r\n', '?>\r\n<!-- note -->') } })],
    ['a comment in customXml/item1.xml', () => docx({ add: [part('customXml/item1.xml', '<a><!-- note --></a>')] })],
    ['a comment in the document properties', () => docx({ change: { 'docProps/core.xml': swap('<dc:title>', '<!-- note --><dc:title>') } })],
    ['a comment in the content types', () => docx({ types: ['<!-- note -->'] })],
    ['a comment in the links', () => docx({ link: ['<!-- note -->'] })],
    ['a DOCTYPE', () => docx({ change: { [DOC]: swap('?>\r\n', '?>\r\n<!DOCTYPE document>') } })],
    ['a DOCTYPE with an ENTITY', () => docx({ change: { 'word/styles.xml': swap('?>\r\n', '?>\r\n<!DOCTYPE s [<!ENTITY a "DDE">]>') } })],
    ['a CDATA block', () => docx({ body: p('<w:r><w:t><![CDATA[x]]></w:t></w:r>') })],
    ['a processing instruction', () => docx({ body: `<?note x?>${p(t('x'))}` })],
    ['a processing instruction in customXml/item1.xml', () => docx({ add: [part('customXml/item1.xml', '<a><?mso-application progid="Word.Document"?></a>')] })],
    ['a second XML declaration', () => docx({ change: { [DOC]: swap('?>\r\n', '?>\r\n<?xml version="1.0"?>') } })],
    ['a space before the XML declaration', () => docx({ change: { [DOC]: (s) => ` ${s}` } })],
    ['a NUL in the text', () => docx({ body: p(t('a\x00b')) })],
    ['a tag with an attribute with no value', () => docx({ body: '<w:p a/>' })],
    ['a tag with an attribute with no quotes', () => docx({ body: '<w:p w:rsidR=1></w:p>' })],
    ['a tag with an attribute that never closes its quote', () => docx({ body: '<w:p w:rsidR="1></w:p>' })],
    ['a tag with no space between two attributes', () => docx({ body: '<w:p w:a="1"w:b="2"></w:p>' })],
    ['a tag that never closes', () => docx({ change: { 'word/styles.xml': (s) => s.replace(/>$/, '') } })],
    ['a < that starts no tag', () => docx({ body: p(t('a < b')) })],
    ...['&#68;', '&#100;', '&#068;', '&#48;', '&#x44;', '&#x64;', '&#x0044;', '&#x39;'].map((x): File => [`${x} (a letter or a digit as a code) in the text`, () => docx({ body: p(t(`x ${x} y`)) })]),
    ['a letter as a code in an attribute', () => docx({ body: '<w:p w:rsidR="&#65;"></w:p>' })],
    ['a letter as a code in customXml/item1.xml', () => docx({ add: [part('customXml/item1.xml', '<a>&#68;</a>')] })],
    ['a dash as a code in a link\'s address', () => docx({ link: [link('rId90', 'hyperlink', 'https://x.example/a&#45;b', 'External')] })],
    ['a dash as a code in the content types', () => docx({ change: { [TYPES]: swap('document.main+xml', 'document.main&#43;xml') } })],
    ['a space as a code in a field code', () => docx({ body: code(' PAGE&#32;') })],
    ['a space as a code in a w:fldSimple', () => docx({ body: simple('PAGE&#x20;') })],
    ['UTF-16 with its mark (document.xml)', () => docx({ add: [], write: { [DOC]: { data: Buffer.concat([Buffer.from([0xff, 0xfe]), utf16(partText(DOC).replace('UTF-8', 'UTF-16'))]), method: 8 } } })],
    ['UTF-16 with its mark (customXml/item1.xml, nothing refused in it)', () => docx({ add: [{ name: 'customXml/item1.xml', data: Buffer.concat([Buffer.from([0xff, 0xfe]), utf16('<?xml version="1.0" encoding="UTF-16"?><a/>')]), method: 8 }] })],
    ['big-endian UTF-16 with its mark', () => docx({ add: [{ name: 'customXml/item1.xml', data: Buffer.concat([Buffer.from([0xfe, 0xff]), utf16('<a/>').swap16()]), method: 8 }] })],
    ['UTF-16 with no mark', () => docx({ add: [{ name: 'customXml/item1.xml', data: utf16('<a/>'), method: 8 }] })],
    ['bytes that are not UTF-8', () => docx({ add: [{ name: 'customXml/item1.xml', data: L('<a>r\xe9sum\xe9</a>'), method: 8 }] })],
    ['a declaration that says ISO-8859-1', () => docx({ change: { 'word/styles.xml': swap('UTF-8', 'ISO-8859-1') } })],
    ['a declaration that says UTF-7', () => docx({ change: { [DOC]: swap('UTF-8', 'UTF-7') } })],
  ],
  'W-f': [
    ['w:val and r:val on one tag', () => docx({ body: p('<w:pPr><w:jc w:val="left" r:val="right"/></w:pPr>') })],
    ['the same attribute twice on one tag', () => docx({ body: p('<w:pPr><w:jc w:val="left" w:val="right"/></w:pPr>') })],
    ['val and w:val on one tag', () => docx({ body: p('<w:pPr><w:jc val="left" w:val="right"/></w:pPr>') })],
    ['w:fldCharType twice under two prefixes', () => docx({ body: code(' PAGE ').replace('w:fldCharType="begin"', 'w:fldCharType="begin" r:fldCharType="end"') })],
    ['w:instr and r:instr on one w:fldSimple', () => docx({ body: simple(' PAGE ').replace('w:instr=" PAGE "', `w:instr=" PAGE " r:instr=" ${DDE} "`) })],
    ['Target and r:Target on one link', () => docx({ link: [link('rId90', 'image', 'media/image1.png').replace('/>', ' r:Target="https://x.example/a.png"/>')] })], // breaks W-d too: only four attributes are allowed
    ['two attributes with one local name in customXml/item1.xml', () => docx({ add: [part('customXml/item1.xml', '<a xmlns:b="urn:b" n="1" b:n="2"/>')] })],
  ],
  'W-g': [
    ['the Word namespace bound to x as well', () => docx({ change: { [DOC]: swap(NS, `${NS} xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`) } })],
    ['the strict Word namespace bound to x', () => docx({ change: { [DOC]: swap(NS, `${NS} xmlns:x="http://purl.oclc.org/ooxml/wordprocessingml/main"`) } })],
    ['the Word namespace bound to x on an inner tag, in single quotes', () => docx({ body: `<w:p xmlns:x='http://schemas.openxmlformats.org/wordprocessingml/2006/main'><x:r><x:t>a</x:t></x:r></w:p>` })],
    ['the Word namespace as the default one', () => docx({ body: '<p xmlns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><r><t>a</t></r></p>' })],
    ['the Word namespace bound to x with its slashes written as codes', () => docx({ body: '<w:p xmlns:x="http:&#47;&#47;schemas.openxmlformats.org/wordprocessingml/2006/main"><x:r><x:t>a</x:t></x:r></w:p>' })],
    ['w bound to another namespace', () => docx({ body: '<w:p xmlns:w="urn:example:other"></w:p>' })],
    ['the Word namespace bound to x in a header', () => docx({ add: [part('word/header1.xml', partText('word/header1.xml').replace(NS, `${NS} xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`))] })],
    ['a DDEAUTO field written with the prefix x', () => docx({ change: { [DOC]: (s) => s.replace(NS, `${NS} xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`).replace('<w:sectPr>', `${code(` ${DDE} `).replaceAll('w:', 'x:')}<w:sectPr>`) } })],
  ],
  'W-h codes': [
    // Lock check round 1.
    ...['HYPERLINK \\l "a\\b"', 'HYPERLINK "https://x.example/" \\o "a\\b"'].map((c): File => { const [w, m] = badCode(c); return [`${w}`, m]; }),
    ...['page', 'Page', 'numpages', 'hyperlink "https://x.example/"', 'PAGE 2', 'PAGE \\# "0"', 'PAGE \\* 1', 'PAGE \\* "Arabic"', 'PAGE \\h', 'PAGENUMPAGES', 'PAGE NUMPAGES', 'PAGEREF _Toc1 \\h', 'NUMPAGES x', '\\* Arabic',
      'HYPERLINK', 'HYPERLINK https://x.example/', 'HYPERLINK"https://x.example/"', 'HYPERLINK "x.example/a"', 'HYPERLINK "file:///c:/a.docx"', 'HYPERLINK "ftp://x.example/a"', 'HYPERLINK "javascript:alert(1)"', 'HYPERLINK "\\\\\\\\server\\\\a"', 'HYPERLINK "//server/a"',
      'HYPERLINK "https://x.example/a\\b"', 'HYPERLINK "https://x.example/" \\l "Work"', 'HYPERLINK \\l "Work" "https://x.example/"', 'HYPERLINK "https://x.example/" "https://y.example/"', 'HYPERLINK "https://x.example/" \\x', 'HYPERLINK "https://x.example/" \\o tip', 'HYPERLINK \\l Work', 'HYPERLINK "https://x.example/',
      'TOC \\o "1-3" \\h', 'REF Work \\h', 'DATE', 'TIME', 'AUTHOR', 'FILENAME', 'SEQ Figure', 'FORMTEXT', 'MERGEFIELD Name', 'MACROBUTTON Run x', 'QUOTE "x"', 'IF 1 = 1 "a" "b"', 'SET a "b"', '= 1 + 1', 'EMBED Excel.Sheet.8', 'INCLUDEPICTURE "https://x.example/a.png"', 'INCLUDETEXT "https://x.example/a.docx"',
      'LINK Excel.Sheet.8 "c:\\\\a.xls"', 'IMPORT "c:\\\\a.png"', 'DATABASE \\d "a"', 'DDE excel "a" "b"', 'DDEAUTO excel "a" "b"', 'NOSUCHFIELD', 'PAGE DDEAUTO excel "a" "b"'].map(badCode),
    ['an empty field code', () => docx({ body: code('') })],
    ['a field with no code at all', () => docx({ body: field('') })],
  ],
  'W-h pieces': [
    // Lock check round 1.
    ...['endnotes', 'numbering', 'settings', 'webSettings', 'fontTable', 'stylesWithEffects', 'theme/theme1', 'commentsExtended', 'commentsIds'].map((x): File => [`a DDEAUTO field in word/${x}.xml`, () => { const n = `word/${x}.xml`; const body = `${DECLX}<w:x ${NS}>${code(` ${DDE} `)}</w:x>`; return n === 'word/settings.xml' ? docx({ change: { [n]: () => body } }) : docx({ add: [part(n, body)] }); }]),
    ['mc:AlternateContent inside the formatting of a run in the code part', () => docx({ change: { [DOC]: swap(NS, `${NS} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`) }, body: field(`<w:r><w:rPr><mc:AlternateContent/></w:rPr><w:instrText> PAGE </w:instrText></w:r>`) })],
    ['DDE and AUTO in two pieces', () => docx({ body: code(' DDE', 'AUTO excel &quot;a&quot; &quot;b&quot; ') })],
    ['PAGE in one piece and DDEAUTO in the next', () => docx({ body: code(' PAGE ', ` ${DDE} `) })],
    ['one piece of the code inside mc:AlternateContent', () => docx({ change: { [DOC]: swap(NS, `${NS} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`) }, body: field(`${piece(' HYPERLINK "')}<mc:AlternateContent><mc:Choice Requires="x">${piece('http://good.example/')}</mc:Choice><mc:Fallback/></mc:AlternateContent>${piece('http://x.example/a" ')}`) })],
    ['an empty mc:AlternateContent in the code part of a PAGE field', () => docx({ change: { [DOC]: swap(NS, `${NS} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`) }, body: field(`${piece(' PAGE ')}<mc:AlternateContent/>`) })],
    ['a tracked insertion around a piece of the code', () => docx({ body: field(`<w:ins w:id="9">${piece(' PAGE ')}</w:ins>`) })],
    ['shown text in the code part', () => docx({ body: field(`${piece(' PAGE ')}${t('x')}`) })],
    ['a tab in the code part', () => docx({ body: field(`${piece(' PAGE ')}<w:r><w:tab/></w:r>`) })],
    ['a new paragraph in the code part', () => docx({ body: field(`${piece(' PA')}</w:p><w:p>${piece('GE ')}`) })],
    ['a link around the code part', () => docx({ body: field(`<w:hyperlink w:anchor="a">${piece(' PAGE ')}</w:hyperlink>`) })],
    ['a tag inside w:instrText', () => docx({ body: field('<w:r><w:instrText> PA<w:t/>GE </w:instrText></w:r>') })],
    ['a self-closed w:instrText', () => docx({ body: field(`${piece(' PAGE ')}<w:r><w:instrText/></w:r>`) })],
    ['a w:instrText that is not in a run', () => docx({ body: field('<w:instrText> PAGE </w:instrText>') })],
    ['a w:instrText outside any field', () => docx({ body: p(piece(' PAGE ')) })],
    ['a w:instrText in the shown part', () => docx({ body: field(piece(' PAGE '), `${t('x')}${piece(' PAGE ')}`) })],
    ['a field whose begin holds something', () => docx({ body: code(' PAGE ').replace('<w:fldChar w:fldCharType="begin"/>', '<w:fldChar w:fldCharType="begin"><w:fldData>AAAA</w:fldData></w:fldChar>') })],
    ['a begin with no end', () => docx({ body: p(`${begin}${piece(' PAGE ')}${separate}${t('1')}`) })],
    ['a DDEAUTO field with no separate, its code in two pieces', () => docx({ body: p(`${begin}${piece(' DDE')}${piece('AUTO excel &quot;a&quot; &quot;b&quot; ')}${end}`) })],
    ['a begin with no separate and no end', () => docx({ body: p(`${begin}${piece(' PAGE ')}`) })],
    ['a separate with no begin', () => docx({ body: p(`${separate}${t('1')}`) })],
    ['an end with no begin', () => docx({ body: p(`${t('1')}${end}`) })],
    ['two separates', () => docx({ body: p(`${begin}${piece(' PAGE ')}${separate}${separate}${t('1')}${end}`) })],
    ['a field that begins in the document and ends in the footnotes', () => docx({ body: p(`${begin}${piece(' PAGE ')}${separate}${t('1')}`), add: [part('word/footnotes.xml', partText('word/footnotes.xml').replace('</w:footnotes>', `<w:footnote w:id="1">${p(end)}</w:footnote></w:footnotes>`))] })],
    ['a w:fldChar of no known kind', () => docx({ body: p(`${begin}${piece(' PAGE ')}<w:r><w:fldChar w:fldCharType="pause"/></w:r>${separate}${end}`) })],
    ['a w:fldChar with no kind', () => docx({ body: p(`<w:r><w:fldChar/></w:r>${t('1')}`) })],
    ['a field inside the code part of a field', () => docx({ body: field(`${piece(' PAGE ')}${begin}${piece(' PAGE ')}${separate}${t('1')}${end}`) })],
    ['a field inside the shown part of a field', () => docx({ body: field(piece(' PAGE '), `${begin}${piece(' PAGE ')}${separate}${t('1')}${end}`) })],
    ['a DDEAUTO field in a header', () => docx({ add: [part('word/header1.xml', partText('word/header1.xml').replace('</w:hdr>', `${code(` ${DDE} `)}</w:hdr>`))] })],
    ['a DDEAUTO field in the footnotes', () => docx({ add: [part('word/footnotes.xml', partText('word/footnotes.xml').replace('</w:footnotes>', `<w:footnote w:id="1">${code(` ${DDE} `)}</w:footnote></w:footnotes>`))] })],
    ['a DDEAUTO field in the styles', () => docx({ change: { 'word/styles.xml': swap('</w:styles>', `${code(` ${DDE} `)}</w:styles>`) } })],
    ['a DDEAUTO field in the comments', () => docx({ add: [part('word/comments.xml', partText('word/comments.xml').replace('</w:comments>', `<w:comment w:id="1">${code(` ${DDE} `)}</w:comment></w:comments>`))] })],
  ],
  'W-h simple': [
    ['a w:fldSimple with DDEAUTO', () => docx({ body: simple(` ${DDE} `) })],
    ['a w:fldSimple with INCLUDEPICTURE and a server address', () => docx({ body: simple(' INCLUDEPICTURE &quot;\\\\server\\share\\x&quot; ') })],
    ['a w:fldSimple with HYPERLINK to a file', () => docx({ body: simple(' HYPERLINK &quot;file:///c:/a.docx&quot; ') })],
    ['a w:fldSimple with page in small letters', () => docx({ body: simple(' page ') })],
    ['a w:fldSimple with an empty code', () => docx({ body: simple('') })],
    ['a w:fldSimple with no w:instr', () => docx({ body: p(`<w:fldSimple>${t('1')}</w:fldSimple>`) })],
    ['a w:fldSimple whose instr has no prefix', () => docx({ body: p(`<w:fldSimple instr=" PAGE ">${t('1')}</w:fldSimple>`) })],
    ['a w:fldSimple whose instr has another prefix', () => docx({ body: p(`<w:fldSimple r:instr=" ${DDE} ">${t('1')}</w:fldSimple>`) })],
    ['a self-closed w:fldSimple with DDEAUTO', () => docx({ body: p(`<w:fldSimple w:instr=" ${DDE} "/>`) })],
    ['a w:fldSimple in the code part of a field', () => docx({ body: field(`${piece(' PAGE ')}<w:fldSimple w:instr=" PAGE "/>`) })],
    ['a w:fldSimple in the shown part of a field', () => docx({ body: field(piece(' PAGE '), `<w:fldSimple w:instr=" PAGE ">${t('1')}</w:fldSimple>`) })],
    ['a w:fldSimple in a w:fldSimple', () => docx({ body: simple(' PAGE ', `<w:fldSimple w:instr=" PAGE ">${t('1')}</w:fldSimple>`) })],
    ['a field in pieces in a w:fldSimple', () => docx({ body: simple(' PAGE ', `${begin}${piece(' PAGE ')}${separate}${t('1')}${end}`) })],
    ['a w:fldSimple with DDEAUTO in a footer', () => docx({ add: [part('word/footer1.xml', partText('word/footer1.xml').replace('</w:ftr>', `${simple(` ${DDE} `)}</w:ftr>`))] })],
  ],
  'W-i': [
    ['w:delInstrText', () => docx({ body: p('<w:r><w:delInstrText> PAGE </w:delInstrText></w:r>') })],
    ['w:ffData', () => docx({ body: p('<w:r><w:ffData><w:name w:val="a"/></w:ffData></w:r>') })],
    ['w:altChunk', () => docx({ body: '<w:altChunk r:id="rIdA7"/>' })],
    ['w:subDoc', () => docx({ body: '<w:subDoc r:id="rIdA7"/>' })],
    ['w:object', () => docx({ body: p('<w:r><w:object w:dxaOrig="100" w:dyaOrig="100"></w:object></w:r>') })],
    ['w:control', () => docx({ body: p('<w:r><w:control r:id="rIdA7"/></w:r>') })],
    ['w:mailMerge in the settings', () => docx({ change: { 'word/settings.xml': swap('</w:settings>', '<w:mailMerge><w:mainDocumentType w:val="formLetters"/></w:mailMerge></w:settings>') } })],
    ['w:attachedTemplate in the settings', () => docx({ change: { 'word/settings.xml': swap('</w:settings>', '<w:attachedTemplate r:id="rId1"/></w:settings>') } })],
    ['w:altChunk in a header', () => docx({ add: [part('word/header1.xml', partText('word/header1.xml').replace('</w:hdr>', '<w:altChunk r:id="rId1"/></w:hdr>'))] })],
    ...(['src="https://x.example/a.png"', 'href="https://x.example/"', 'r:href="rIdA7"', 'o:href="https://x.example/a.png"', 'src="media/image1.png"'].map((a): File => [`an attribute ${a} on a picture`, () => docx({ body: p(`<w:r><w:pict xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><v:shape><v:imagedata ${a}/></v:shape></w:pict></w:r>`) })])),
    ['an href in a header', () => docx({ add: [part('word/header1.xml', partText('word/header1.xml').replace('</w:hdr>', '<w:p href="https://x.example/"/></w:hdr>'))] })],
  ],
  'W-j': [
    ['a part one byte shorter than it says', () => docx({ write: { 'word/styles.xml': { declared: Buffer.byteLength(partText('word/styles.xml')) + 1 } } })],
    ['a part one byte longer than it says', () => docx({ write: { 'word/styles.xml': { declared: Buffer.byteLength(partText('word/styles.xml')) - 1 } } })],
    ['a customXml part that is longer than it says', () => docx({ add: [part('customXml/item1.xml')], write: { 'customXml/item1.xml': { declared: 20 } } })],
    ['a stored part that says another size', () => docx({ write: { 'word/styles.xml': { method: 0, declared: 40 } } })],
    ['a part that does not unpack', () => docx({ write: { 'word/styles.xml': { raw: Buffer.alloc(300, 0xff) } } })],
    ['a links part that does not unpack', () => docx({ write: { [DOC_RELS]: { raw: Buffer.alloc(300, 0xff) } } })],
    ['17,600,000 bytes in the document alone', () => docx({ body: bakers(17_600_000) })],
    ['17,600,000 bytes over customXml items (no part under word/ is large)', () => docx({ add: Array.from({ length: 16 }, (_x, i) => part(`customXml/item${i + 1}.xml`, `<a>${bakers(2_200_000).replace(/<[^>]*>/g, '').slice(0, 1_100_000)}</a>`)) })],
  ],
};
function zip64Record(at: number, size: number, n: number): Buffer {
  return Buffer.concat([u32(0x06064b50), u32(44), u32(0), u16(45), u16(45), u32(0), u32(0), u32(n), u32(0), u32(n), u32(0), u32(size), u32(0), u32(at), u32(0)]);
}
function secondName(name: string): Buffer {
  return extra(0x7075, Buffer.concat([Buffer.from([1]), u32(0), Buffer.from(name)]));
}
/** `bytes` bytes of ordinary paragraphs that pack to about a tenth (each has a number of its own). */
function bakers(bytes: number): string {
  let x = 7; const out: string[] = []; let n = 0;
  while (n < bytes) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    const s = p(t(`Baker shift ${x.toString(36)}, Sunbird Bakery, Durban, early bread line, team of six`)); out.push(s); n += s.length;
  }
  return out.join('');
}

const EVERY = ['docProps/app.xml', 'docProps/custom.xml', 'docProps/thumbnail.jpeg', 'word/stylesWithEffects.xml', 'word/webSettings.xml', 'word/fontTable.xml', 'word/numbering.xml', 'word/footnotes.xml', 'word/endnotes.xml', 'word/comments.xml', 'word/commentsExtended.xml', 'word/commentsIds.xml',
  'word/header1.xml', 'word/header22.xml', 'word/footer333.xml', 'word/theme/theme1.xml', 'word/media/image2.jpeg', 'word/media/image3.jpg', 'word/media/image4.gif', 'word/media/image5.bmp', 'word/fonts/font1.odttf', 'word/fonts/Calibri-Bold_2.odttf', 'word/printerSettings/printerSettings1.bin',
  'word/_rels/header1.xml.rels', 'word/_rels/footer333.xml.rels', 'word/_rels/footnotes.xml.rels', 'word/_rels/endnotes.xml.rels', 'word/_rels/comments.xml.rels', 'word/_rels/numbering.xml.rels', 'customXml/item1.xml'];
/** AC-4b: .docx files that must save. */
export const WORD_SAVED: File[] = [
  ['the plain .docx every refused file here is made from', () => docx()],
  ['an ordinary CV: web, mail and phone links, PAGE in pieces and in one tag, NUMPAGES, header, footer, footnotes, theme, photo, customXml', () => docx({
    body: `${code(' HYPERLINK "https://portfolio.example/ayanda" ')}${p(`<w:hyperlink r:id="rId81">${t('mail')}</w:hyperlink>`)}`,
    link: [link('rId80', 'hyperlink', 'https://portfolio.example/ayanda', 'External'), link('rId81', 'hyperlink', 'mailto:ayanda.zulu@mail.example', 'External'), link('rId82', 'hyperlink', 'tel:+27825550101', 'External'), link('rId83', 'hyperlink', 'http://bakery.example/', 'External')],
    add: [
      part('word/header1.xml', partText('word/header1.xml').replace('</w:hdr>', `${code(' PA', 'GE ')}</w:hdr>`)), part('word/footer1.xml', partText('word/footer1.xml').replace('</w:ftr>', `${simple(' PAGE ')}${simple(' NUMPAGES   \\* MERGEFORMAT ')}${code('NUMPAGES')}</w:ftr>`)),
      part('word/footnotes.xml', partText('word/footnotes.xml').replace('</w:footnotes>', `<w:footnote w:id="1">${p(t('See the certificate.'))}</w:footnote></w:footnotes>`)), part('word/theme/theme1.xml'), part('customXml/item1.xml'), part('customXml/itemProps1.xml'),
      part('customXml/_rels/item1.xml.rels', links([link('rId1', 'customXmlProps', 'itemProps1.xml')])),
    ],
  })],
  ['every kind of part a Word file commonly has, each with its type and its link', () => docx({ add: [...EVERY.map((n) => part(n)), part('word/_rels/fontTable.xml.rels', links([link('rId1', 'font', 'fonts/font1.odttf')])), part('customXml/itemProps1.xml'), part('customXml/_rels/item1.xml.rels', links([link('rId1', 'customXmlProps', 'itemProps1.xml')]))] })],
  ...['PAGE', 'PAGE\\* Arabic', 'PAGE   \\* Arabic  \\* MERGEFORMAT', 'NUMPAGES \\*MERGEFORMAT', 'HYPERLINK "http://x.example/a?b=1&amp;c=2"', 'HYPERLINK "mailto:ayanda.zulu@mail.example"', 'HYPERLINK "tel:+27825550101"', 'HYPERLINK "https://x.example/" \\h', 'HYPERLINK "https://x.example/" \\o "My page" \\n \\t',
    'HYPERLINK \\l "Work"', 'HYPERLINK \\l "_Work 2" \\h', 'HYPERLINK\\l "Work"', 'HYPERLINK "https://x.example/"\\h', 'HYPERLINK &quot;https://x.example/&quot;'].map(goodCode),
  ['a field with no shown part', () => docx({ body: p(`${begin}${piece(' PAGE ')}${end}`) })],
  ['a w:fldSimple with HYPERLINK and nothing in it', () => docx({ body: p('<w:fldSimple w:instr=" HYPERLINK &quot;https://x.example/&quot; "/>') })],
  ['formatting, spelling marks and bookmarks in the code part of a field', () => docx({ body: field(`<w:bookmarkStart w:id="1" w:name="Work"/><w:r w:rsidR="00A1"><w:rPr><w:rFonts w:ascii="Arial"/><w:b/><w:color w:val="0563C1"/></w:rPr><w:instrText xml:space="preserve"> PA</w:instrText></w:r><w:proofErr w:type="spellStart"/>${piece('GE ')}<w:proofErr w:type="spellEnd"/><w:bookmarkEnd w:id="1"/>`) })],
  ['two fields one after the other, and formatting in the shown part', () => docx({ body: `${code(' PAGE ')}${field(piece(' NUMPAGES '), '<w:r><w:rPr><w:b/></w:rPr><w:tab/><w:t>2</w:t></w:r>')}` })],
  ['DDE, DDEAUTO and INCLUDETEXT in body text', () => docx({ body: p(t('Skills: DDE links, DDEAUTO, INCLUDETEXT and &quot;PAGE&quot; fields')) })],
  ['&amp;, &#8211;, &#x2014;, &#38; and a UTF-8 mark at the start of the part', () => docx({ body: p(t('Salt &amp; pepper &#8211; bread &#x2014; &#38; r\u00e9sum\u00e9')), change: { [DOC]: (s) => `\ufeff${s}` } })],
  ['utf-8 in small letters, and a part with no declaration', () => docx({ change: { [DOC]: swap('UTF-8', 'utf-8'), 'word/styles.xml': (s) => s.replace(/^<\?xml.*?\?>\r\n/, '') } })],
  ['the strict Word namespace on w, with strict link types', () => docx({ change: {
    [DOC]: swap('http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main'), [DOC_RELS]: (s) => s.replaceAll(REL_TYPE, 'http://purl.oclc.org/ooxml/officeDocument/relationships'),
    '_rels/.rels': (s) => s.replaceAll(REL_TYPE, 'http://purl.oclc.org/ooxml/officeDocument/relationships') } })],
  ['href in customXml/item1.xml (the rule is for parts under word/)', () => docx({ add: [part('customXml/item1.xml', '<a href="https://x.example/" src="b"/>')] })],
  ['.rels parts typed by an Override each, with no Default, and an Override for a part that is not there', () => docx({ change: { [TYPES]: swap(byDefault('rels', RELS_TYPE), '') }, types: [override('_rels/.rels', RELS_TYPE), override(DOC_RELS, RELS_TYPE), override('word/header9.xml', partType('word/header9.xml')!)] })],
  ['TargetMode Internal on a link to a part', () => docx({ link: [link('rId90', 'image', 'media/image1.png', 'Internal')] })],
  ['extra fields as Word writes them: padding in local headers only, a time in the directory only', () => docx({ write: { [TYPES]: { localExtra: extra(0xa220, Buffer.alloc(520)) }, 'word/styles.xml': { dirExtra: extra(0x5455, Buffer.alloc(5)) }, 'word/settings.xml': { localExtra: Buffer.concat([extra(0xa220, Buffer.alloc(4)), extra(0x5455, Buffer.alloc(9))]) } } })],
  ['sizes after the data (flag bit 3), with the mark', () => docx({ write: Object.fromEntries(BASE.map((n) => [n, { descriptor: 'marked' as const }])) })],
  ['sizes after the data (flag bit 3), without the mark', () => docx({ write: Object.fromEntries(BASE.map((n) => [n, { descriptor: 'unmarked' as const }])) })],
  ['flag bits 1, 2 and 11', () => docx({ write: { 'word/styles.xml': { flags: 6 }, 'word/settings.xml': { flags: 0x800 } } })],
  ['XML parts stored, not packed', () => docx({ write: { [DOC]: { method: 0 }, 'word/styles.xml': { method: 0 } } })],
  ['a photo that would not unpack (only XML parts are unpacked)', () => docx({ write: { 'word/media/image1.png': { method: 8, raw: Buffer.alloc(300, 0xff), declared: 900 } } })],
];

/** AC-5: .docx files of the shapes a check that tries a pattern again and again, or keeps what it reads, is slow or heavy on. */
export const SLOW_WORD_3: File[] = [
  ['16,000,000 bytes of ordinary paragraphs with a dash in the first', () => docx({ body: `${p(t('\u2013'))}${bakers(16_000_000)}` })],
  ['a field whose code is 60,000 pieces', () => docx({ body: field(Array.from({ length: 60_000 }, (_x, i) => piece(`P${i}`)).join('')) })],
  ['PAGE, 900,000 spaces and a letter', () => docx({ body: code(`PAGE${' '.repeat(900_000)}x`) })],
  ['PAGE and 60,000 switches, then a digit', () => docx({ body: code(`PAGE${' \\* Arabic'.repeat(60_000)} 1`) })],
  ['HYPERLINK with an address of 900,000 letters and no closing quote', () => docx({ body: code(`HYPERLINK "https://${'a'.repeat(900_000)}`) })],
  ['a tag with 60,000 attributes', () => docx({ body: `<w:p ${Array.from({ length: 60_000 }, (_x, i) => `w:a${i}="1"`).join(' ')}></w:p>` })],
  ['a tag with 900,000 spaces and no end', () => docx({ body: `<w:p${' '.repeat(900_000)}<w:p/>` })],
  ['900,000 letters of an attribute with no closing quote', () => docx({ body: `<w:p w:a="${'a'.repeat(900_000)}` })],
  ['300,000 < signs', () => docx({ body: '<'.repeat(300_000) })],
  ['300,000 &# signs', () => docx({ body: p(t('&#'.repeat(300_000))) })],
  ['30,000 fields one after the other', () => docx({ body: Array.from({ length: 30_000 }, (_x, i) => field(piece(' PAGE '), t(createHash('sha256').update(String(i)).digest('hex')))).join('') })],
];
