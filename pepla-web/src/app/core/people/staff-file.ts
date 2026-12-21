/** NH-375 (D-375.3, D-375.4): the staff file read in the browser. A small CSV reader, no package. */
export const COLUMNS = [
  ['first_name', 'First name'], ['last_name', 'Last name'], ['preferred_name', 'Preferred name'], ['email', 'Email'], ['job_title', 'Job title'],
  ['department', 'Department'], ['manager_email', 'Manager email'], ['location', 'Location'], ['work_type', 'Work type'], ['start_date', 'Start date'],
  ['phone', 'Phone'], ['personal_email', 'Personal email'], ['address', 'Address'], ['emergency_name', 'Emergency contact name'],
  ['emergency_relationship', 'Emergency contact relationship'], ['emergency_phone', 'Emergency contact phone'], ['staff_number', 'Staff number'],
] as const;
export type ColumnKey = (typeof COLUMNS)[number][0];
export const REQUIRED: ColumnKey[] = ['first_name', 'last_name', 'email', 'start_date'];
export const MAX_ROWS = 1000;
export const MAX_BYTES = 1024 * 1024;
export const columnWord = (k: string): string => COLUMNS.find((c) => c[0] === k)?.[1] ?? k;
export type StaffRow = { row: number } & Partial<Record<ColumnKey, string>>;
export type StaffFile = { rows: StaffRow[]; unread: string[]; sensitive: boolean; missing: string[]; tooMany: boolean };

const SENSITIVE = /id number|identity|passport|tax|bank|account|branch|salary|pay/i;
const norm = (h: string) => h.trim().replace(/\*$/, '').trim().toLocaleLowerCase('en');

/** The template file: the headers, UTF-8 with a byte-order mark, CRLF (D-375.20). */
export function templateCsv(): string { return `\ufeff${COLUMNS.map((c) => c[1]).join(',')}\r\n`; }

/** Splits CSV text into records, each with the line it starts on (RFC 4180 quotes, CRLF or LF). */
function records(text: string, sep: string): { line: number; cells: string[] }[] {
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = []; let cell = ''; let quoted = false; let line = 1; let start = 1; let i = 0;
  const end = () => { cells.push(cell); out.push({ line: start, cells }); cells = []; cell = ''; };
  while (i < text.length) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; }
      if (ch === '\n') line++;
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { quoted = true; i++; continue; }
    if (ch === sep) { cells.push(cell); cell = ''; i++; continue; }
    if (ch === '\r' && text[i + 1] === '\n') { i++; continue; }
    if (ch === '\n') { end(); line++; start = line; i++; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || cells.length) end();
  return out;
}

const unguard = (v: string) => (/^'[=+\-@]/.test(v) ? v.slice(1) : v);

export function readStaffFile(raw: string): StaffFile {
  const text = raw.replace(/^\ufeff/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  const recs = records(text, sep);
  const header = recs.shift()?.cells ?? [];
  const map: (ColumnKey | null)[] = header.map((h) => COLUMNS.find((c) => c[1].toLocaleLowerCase('en') === norm(h))?.[0] ?? null);
  const unread = header.map((h, i) => (map[i] ? null : h.trim())).filter((h): h is string => !!h);
  const missing = REQUIRED.filter((k) => !map.includes(k)).map(columnWord);
  const rows: StaffRow[] = [];
  for (const r of recs) {
    if (r.cells.every((c) => c.trim() === '')) continue;
    const row: StaffRow = { row: r.line };
    r.cells.forEach((c, i) => { const k = map[i]; if (k && c.trim() !== '') row[k] = unguard(c.trim()); });
    rows.push(row);
  }
  return { rows, unread, sensitive: unread.some((h) => SENSITIVE.test(h)), missing, tooMany: rows.length > MAX_ROWS };
}
