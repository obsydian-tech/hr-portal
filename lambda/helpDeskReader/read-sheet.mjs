/** NH-464: takes the words out of an .xlsx or .csv (spec section 4). Any doubt is a refusal or an empty cell. */
import { Refused, unzip, xml } from '../shared/help-desk/files.mjs';
import { tidyLine, tidyLong } from '../shared/help-desk/sheet-words.mjs';

const no = (code, columns) => { const e = new Refused(code); if (columns) e.columns = columns; throw e; };
const HEADINGS = ['Question', 'Answer', 'Topic'];
const MOST_ROWS = 500; const LAST_ROW = 1_048_576; const MOST_WORDS = 2_097_152;
const WORKBOOK = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';

// ---------------------------------------------------------------- Excel
const get = (a, n) => a.find(([k]) => k === n)?.[1];
const folder = (p) => p.slice(0, p.lastIndexOf('/') + 1);
const pathOf = (from, target) => {
  const out = target.startsWith('/') ? [] : folder(from).split('/').filter(Boolean);
  for (const x of target.split('/')) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); }
  return out.join('/').toLowerCase();
};
const codes = (s) => s.replace(/_x([0-9a-fA-F]{4})_/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));

function xlsx(b) {
  const parts = new Map([...unzip(b)].map(([n, d]) => [n.toLowerCase(), d]));
  const linksOf = (part) => {
    const raw = parts.get(`${folder(part)}_rels/${part.slice(folder(part).length)}.rels`);
    const out = [];
    if (raw) for (const [k, n, a] of xml(raw)) if (k === 's' && n === 'Relationship' && get(a, 'TargetMode') !== 'External') out.push({ id: get(a, 'Id'), kind: (get(a, 'Type') ?? '').split('/').at(-1), to: pathOf(part, get(a, 'Target') ?? '') });
    return out;
  };
  const kinds = new Map(); const own = new Map();
  const types = parts.get('[content_types].xml');
  if (!types) no('NOT_A_SHEET');
  for (const [k, n, a] of xml(types)) {
    if (k !== 's') continue;
    const type = (get(a, 'ContentType') ?? '').trim();
    if (/vbaProject/i.test(type)) no('NOT_A_SHEET');
    if (n === 'Override') own.set((get(a, 'PartName') ?? '').replace(/^\//, '').toLowerCase(), type);
    if (n === 'Default') kinds.set((get(a, 'Extension') ?? '').toLowerCase(), type);
  }
  const mains = linksOf('').filter((l) => l.kind === 'officeDocument');
  if (mains.length !== 1) no('NOT_A_SHEET');
  const book = mains[0].to;
  if ((own.get(book) ?? kinds.get(book.split('.').at(-1))) !== WORKBOOK) no('NOT_A_SHEET');
  const partOf = (l) => parts.get(l.to) ?? no('BROKEN');
  const links = linksOf(book);
  let sheet = null;
  for (const [k, n, a] of xml(partOf(mains[0]))) {
    if (sheet || k !== 's' || n !== 'sheet' || /hidden/i.test(get(a, 'state') ?? '')) continue;
    const id = a.find(([x]) => /:id$/.test(x))?.[1];
    const l = links.find((x) => x.id === id) ?? no('BROKEN');
    if (l.kind === 'worksheet') sheet = l;
  }
  if (!sheet) no('BROKEN');

  const texts = [];
  const shared = links.find((l) => l.kind === 'sharedStrings');
  if (shared) {
    let now = ''; let on = false; let aid = 0;
    for (const [k, n] of xml(partOf(shared))) {
      if (k === 't') { if (on && !aid) now += n; } else if (k === 's') { if (n === 'si') now = ''; if (n === 't') on = true; if (n === 'rPh') aid += 1; } else { if (n === 'si') texts.push(codes(now)); if (n === 't') on = false; if (n === 'rPh') aid -= 1; }
    }
  }
  const formats = []; // for each cell style: 'any' (as it stands), 'whole' (format 0), or null (shown in some other way)
  const styles = links.find((l) => l.kind === 'styles');
  if (styles) {
    const mine = new Map(); const inside = [];
    for (const [k, n, a] of xml(partOf(styles))) {
      if (k === 'e') { inside.pop(); continue; }
      if (k !== 's') continue;
      if (n === 'numFmt' && inside.at(-1) === 'numFmts') mine.set(Number(get(a, 'numFmtId')), get(a, 'formatCode'));
      if (n === 'xf' && inside.at(-1) === 'cellXfs') formats.push(Number(get(a, 'numFmtId') ?? 0));
      inside.push(n);
    }
    const plain = (code) => (/^(general|@)$/i.test(code) ? 'any' : code === '0' ? 'whole' : null);
    formats.forEach((f, i) => { formats[i] = mine.has(f) ? plain(mine.get(f)) : { 0: 'any', 1: 'whole', 49: 'any' }[f] ?? null; });
  }
  const number = (raw, style) => {
    const how = styles ? formats[style] : 'any';
    const v = Number(Number(raw).toPrecision(15));
    if (!how || raw.trim() === '' || !Number.isFinite(v) || (how === 'whole' && !Number.isInteger(v))) return '';
    const s = String(v);
    return s.includes('e') ? '' : s;
  };

  const rows = new Map(); let row = 0; let col = 0; let c = null; let on = ''; let aid = 0;
  for (const [k, n, a] of xml(partOf(sheet))) {
    if (k === 't') { if (c && on && !aid) c[on] += n; continue; }
    if (k === 's') {
      if (n === 'row') { row = Number(get(a, 'r') ?? row + 1); col = 0; } else if (n === 'c') {
        const r = /^([A-Z]+)\d+$/.exec(get(a, 'r') ?? '');
        col = r ? [...r[1]].reduce((x, ch) => x * 26 + ch.charCodeAt(0) - 64, 0) : col + 1;
        c = { kind: get(a, 't') ?? 'n', style: Number(get(a, 's') ?? 0), v: '', t: '' };
      } else if (n === 'rPh') aid += 1; else if (c && (n === 'v' || n === 't')) on = n;
      continue;
    }
    if (n === 'rPh') aid -= 1;
    if (n === 'v' || n === 't') on = '';
    if (n !== 'c' || !c) continue;
    let x = '';
    if (c.kind === 's') x = c.v === '' ? '' : texts[Number(c.v)] ?? no('BROKEN');
    else if (c.kind === 'str') x = codes(c.v);
    else if (c.kind === 'inlineStr') x = codes(c.t);
    else if (c.kind === 'b') x = c.v === '' ? '' : c.v.trim() === '1' ? 'TRUE' : 'FALSE';
    else if (c.kind === 'n') x = number(c.v, c.style);
    if (x.trim()) { if (!rows.has(row)) rows.set(row, []); rows.get(row)[col - 1] = x; }
    c = null;
  }
  return [...rows].sort((p, q) => p[0] - q[0]);
}

// ---------------------------------------------------------------- CSV
const HIGH = '\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178';
/** Written out: Node's own decoder of Windows-1252 gives control characters for 80 to 9F in some versions. */
const windows = (b) => b.toString('latin1').replace(/[\x80-\x9f]/g, (c) => HIGH[c.charCodeAt(0) - 128]);
const empty = (cells) => !cells.some((x) => x?.trim());
const nameOf = (x) => tidyLine(x ?? '').replace(/\s*\*$/, '').toLowerCase();

function cut(text, sep, firstOnly) {
  const rows = []; let row = []; let from = 0; let i = 0;
  const n = text.length;
  while (i <= n) {
    let f;
    if (text[i] === '"') {
      let e = i + 1; f = '';
      for (;;) {
        const q = text.indexOf('"', e);
        if (q < 0) return firstOnly ? rows : no('BROKEN');
        f += text.slice(e, q);
        if (text[q + 1] !== '"') { i = q + 1; break; }
        f += '"'; e = q + 2;
      }
    } else f = '';
    from = i;
    while (i < n && text[i] !== sep && text[i] !== '\n' && text[i] !== '\r') i += 1;
    row.push(f + text.slice(from, i));
    if (i < n && text[i] === sep) { i += 1; continue; }
    rows.push(row);
    if (firstOnly && !empty(row)) return rows;
    row = [];
    if (i >= n) break;
    i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1;
    if (i >= n) break;
  }
  return rows;
}
function csv(b) {
  const start = b.toString('latin1', 0, 4);
  if (b.includes(0) || /^(PK\x03\x04|%PDF|\xff\xfe|\xfe\xff|\xd0\xcf\x11\xe0)/.test(start)) no('NOT_A_SHEET');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { text = windows(b); }
  text = text.replace(/^\ufeff/, '');
  let sep;
  const said = /^sep=([;,])(\r\n|\n|\r|$)/.exec(text);
  if (said) { sep = said[1]; text = text.slice(said[0].length); } else {
    const found = [',', ';'].map((s) => { const names = (cut(text, s, true).find((r) => !empty(r)) ?? []).map(nameOf); return HEADINGS.filter((h) => names.includes(h.toLowerCase())).length; });
    sep = found[1] > found[0] ? ';' : ',';
  }
  return cut(text, sep).map((r, i) => [i + 1, r]).filter(([, r]) => !empty(r));
}

// ---------------------------------------------------------------- both
export function readSheet(b, type) {
  const isText = type === 'text/csv';
  if (!isText && !(b.length > 3 && b.readUInt32LE(0) === 0x04034b50)) no('NOT_A_SHEET');
  const found = isText ? csv(b) : xlsx(b);
  if (!found.length) no('NO_ROWS');
  const head = Array.from(found[0][1], (x) => tidyLine(x ?? ''));
  const names = head.map(nameOf);
  const at = HEADINGS.map((h) => names.indexOf(h.toLowerCase()));
  const missing = HEADINGS.filter((_h, i) => at[i] < 0);
  if (missing.length) no('NO_COLUMN', missing);
  const rows = []; let bytes = 0;
  for (const [row, cells] of found.slice(1)) {
    const [question, answer, topic] = at.map((i) => cells[i] ?? '');
    const r = { row, question: tidyLine(question), answer: tidyLong(answer), topic: tidyLine(topic) };
    if (!r.question && !r.answer && !r.topic) continue;
    bytes += Buffer.byteLength(r.question) + Buffer.byteLength(r.answer) + Buffer.byteLength(r.topic);
    if (rows.push(r) > MOST_ROWS || row > LAST_ROW || bytes > MOST_WORDS) no('TOO_BIG');
  }
  if (!rows.length) no('NO_ROWS');
  return { rows, unread: head.filter((x, i) => x && !at.includes(i)).slice(0, 20).map((x) => x.slice(0, 60)) };
}
