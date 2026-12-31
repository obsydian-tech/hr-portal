import { HEAD, rel, rels } from '../nh-463/word';
import { zip, type Part } from '../nh-463/word';

/**
 * NH-464: Excel files made part by part, in Excel's own form or in LibreOffice's (which writes the General format as a format of its own, id 164), and CSV files. Data only: the rules
 * live in nh-464.spec.ts. Every company, question and answer is invented.
 */
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CSV = 'text/csv';
const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const S = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
export const BOOK = `${S}sheet.main+xml`;
export const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\r/g, '&#13;');

/** A number format: a built-in one by its number, or one of the file's own by its code. */
export type Format = number | string;
export type Cell = string | null | {
  /** The cell's kind as the file names it (`t`); none is a number. */ t?: string; v?: string; f?: string; format?: Format;
  /** Text in several runs, in the shared texts. `aid` is a reading aid (rPh), which is not part of the text. */ runs?: string[]; aid?: string;
  /** Text written in the cell itself. */ inline?: string[]; /** No address on the cell. */ bare?: boolean; /** Raw style index. */ s?: number;
};
export type Row = { /** The number on the row; none: the row says nothing. */ r?: number | null; cells: Cell[]; hidden?: boolean };
export type Sheet = { name: string; state?: string; rows?: Row[]; chart?: boolean; more?: string };
export type Book = {
  sheets: Sheet[]; libre?: boolean; /** Swap, add (body) or leave out (null) a part. */ parts?: Record<string, string | Buffer | null>;
  noStyles?: boolean; /** The declared type of the workbook. */ main?: string; types?: string; /** More on the links of the workbook. */ links?: string; /** Names of the two found parts. */ stringsAt?: string; stylesAt?: string;
};
const column = (i: number): string => (i >= 26 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
export const row = (r: number, ...cells: Cell[]): Row => ({ r, cells });
/** A sheet with rows 1, 2, 3… */
export const rowsOf = (...rows: Cell[][]): Row[] => rows.map((cells, i) => ({ r: i + 1, cells }));
export const HEADS: Cell[] = ['Question', 'Answer', 'Topic'];

export function partsOf(b: Book): Part[] {
  const texts: string[] = []; const shared = (x: string) => { const at = texts.indexOf(x); return at < 0 ? texts.push(x) - 1 : at; };
  const plain = b.libre ? 'General' : 0;
  const styles: Format[] = [plain]; const style = (f: Format) => { const at = styles.indexOf(f); return at < 0 ? styles.push(f) - 1 : at; };
  const si = (t: string) => `<t xml:space="preserve">${t}</t>`;
  const cell = (c: Cell, at: string): string => {
    if (c === null) return '';
    const o = typeof c === 'string' ? { runs: [c] } : c;
    const where = o.bare ? '' : ` r="${at}"`; const s = o.s ?? style(o.format ?? plain); const st = s || b.libre ? ` s="${s}"` : '';
    if (o.runs) return `<c${where}${st} t="s"><v>${shared(o.runs.length === 1 && o.aid === undefined ? si(esc(o.runs[0]!)) : `${o.runs.map((x) => `<r><rPr><b/></rPr>${si(esc(x))}</r>`).join('')}${o.aid === undefined ? '' : `<rPh sb="0" eb="1">${si(esc(o.aid))}</rPh>`}`)}</v></c>`;
    if (o.inline) return `<c${where}${st} t="inlineStr"><is>${o.inline.length === 1 ? si(esc(o.inline[0]!)) : o.inline.map((x) => `<r>${si(esc(x))}</r>`).join('')}</is></c>`;
    return `<c${where}${st}${o.t === undefined ? '' : ` t="${o.t}"`}>${o.f === undefined ? '' : `<f>${esc(o.f)}</f>`}${o.v === undefined ? '' : `<v>${esc(o.v)}</v>`}</c>`;
  };
  const files = b.sheets.map((s, n) => {
    if (s.chart) return `${HEAD}<chartsheet xmlns="${M}"><sheetViews><sheetView workbookViewId="0"/></sheetViews></chartsheet>`;
    let last = 0;
    const rows = (s.rows ?? []).map((r) => { last = r.r ?? last + 1; return `<row${r.r == null ? '' : ` r="${r.r}"`}${r.hidden ? ' hidden="1"' : ''}${b.libre ? ' customFormat="false" ht="15"' : ' spans="1:3"'}>${r.cells.map((c, i) => cell(c, `${column(i)}${last}`)).join('')}</row>`; });
    return `${HEAD}<worksheet xmlns="${M}" xmlns:r="${R}"><sheetViews><sheetView ${n ? '' : 'tabSelected="1" '}workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData>${rows.join('')}</sheetData>${s.more ?? ''}</worksheet>`;
  });
  const own = styles.filter((f): f is string => typeof f === 'string'); const id = (f: Format) => (typeof f === 'number' ? f : 164 + own.indexOf(f));
  const stringsAt = b.stringsAt ?? 'xl/sharedStrings.xml'; const stylesAt = b.stylesAt ?? 'xl/styles.xml';
  const nameOf = (s: Sheet, i: number) => (s.chart ? `chartsheets/sheet${i + 1}.xml` : `worksheets/sheet${i + 1}.xml`);
  const over = (name: string, type: string) => `<Override PartName="/${name}" ContentType="${type}"/>`;
  const all: Record<string, string | Buffer | null> = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${over('xl/workbook.xml', b.main ?? BOOK)}${b.sheets.map((s, i) => over(`xl/${nameOf(s, i)}`, `${S}${s.chart ? 'chartsheet' : 'worksheet'}+xml`)).join('')}${over(stringsAt, `${S}sharedStrings+xml`)}${b.noStyles ? '' : over(stylesAt, `${S}styles+xml`)}${b.types ?? ''}</Types>`,
    '_rels/.rels': rels(rel('rId1', 'officeDocument', 'xl/workbook.xml')),
    // the sheets' links do not stand in the order of the sheets: a reader must go by the id
    'xl/_rels/workbook.xml.rels': rels(...b.sheets.map((s, i) => rel(`rId${i + 10}`, s.chart ? 'chartsheet' : 'worksheet', nameOf(s, i))).reverse(), rel('rId1', 'sharedStrings', `/${stringsAt}`), ...(b.noStyles ? [] : [rel('rId2', 'styles', stylesAt.replace(/^xl\//, ''))]), b.links ?? ''),
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${M}" xmlns:r="${R}"><bookViews><workbookView/></bookViews><sheets>${b.sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : b.libre ? ' state="visible"' : ''} r:id="rId${i + 10}"/>`).join('')}</sheets></workbook>`,
    ...Object.fromEntries(b.sheets.map((s, i) => [`xl/${nameOf(s, i)}`, files[i]!])),
    [stringsAt]: `${HEAD}<sst xmlns="${M}" count="${texts.length}" uniqueCount="${texts.length}">${texts.map((x) => `<si>${x}</si>`).join('')}</sst>`,
    ...(b.noStyles ? {} : { [stylesAt]: `${HEAD}<styleSheet xmlns="${M}">${own.length ? `<numFmts count="${own.length}">${own.map((c, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(c)}"/>`).join('')}</numFmts>` : ''}<fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="9"/></cellStyleXfs><cellXfs count="${styles.length}">${styles.map((f) => `<xf numFmtId="${id(f)}" fontId="0" fillId="0" borderId="0" xfId="0"/>`).join('')}</cellXfs></styleSheet>` }),
    ...b.parts,
  };
  return Object.entries(all).filter((e): e is [string, string | Buffer] => e[1] !== null).map(([name, body]) => ({ name, body }));
}
export const excel = (b: Book): Buffer => zip(partsOf(b));
/** One sheet with these rows, in Excel's form. */
export const book = (rows: Row[], more: Partial<Book> = {}): Buffer => excel({ sheets: [{ name: 'FAQ', rows }], ...more });
/** The three headings, then one row for each. */
export const listed = (...rows: Cell[][]): Buffer => book(rowsOf(HEADS, ...rows));
const field = (sep: string) => (x: string) => (new RegExp(`["\r\n${sep}]`).test(x) ? `"${x.replace(/"/g, '""')}"` : x);
export const csv = (rows: string[][], sep = ',', end = '\r\n'): string => rows.map((r) => r.map(field(sep)).join(sep) + end).join('');
/** The letters of Windows-1252, as Excel's ordinary "CSV" writes them. */
export const windows = (t: string): Buffer => Buffer.from([...t].map((c) => ({ '€': 0x80, '’': 0x92, '“': 0x93, '”': 0x94, '–': 0x96, Š: 0x8a } as Record<string, number>)[c] ?? c.charCodeAt(0)));
