import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as readYaml } from 'js-yaml';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { WORLD, type Row as DeskRow } from './support/nh-458/world';
import { A, B, DESK, IN_A_YEAR, NOW, WHO, bodyOf, create, faq, get, itemRow, list, made, publish, put, raw, searchRows, staff, statusOf, topicsRow, unpublish, versionRows, writes, type Played, type Step } from './support/nh-461/world';
import { policy } from './support/nh-463/pdf';
import { DOCX, PDF } from './support/nh-463/world';
import { line as wordLine, body as wordBody, word as wordFile, zip } from './support/nh-463/word';
import { CSV, HEADS, XLSX, book, csv, excel, listed, partsOf, row, rowsOf, windows, type Cell } from './support/nh-464/sheet';
import { CHECK, READ, SAVE, UPLOAD, ask, check, counts, file, first, itemsOf, judge, line, many, play, reads, said, save, titlesOf, upload, verdicts, word, type Line } from './support/nh-464/world';

/**
 * NH-464 (HD-07, amber): HR adds many questions and answers from a spreadsheet. This file holds the server: the upload link, the reader, the two sheet calls (AC-1 to AC-13). The page
 * (AC-14 to AC-16) and the one test on the test system (AC-17) are in nh-464-pages.spec.ts. Spec onboarding-cards/specs/NH-464.md; what the tests pin beyond it is in cards/nh-464.md.
 *
 * Every sheet goes through the real "check it" call of the function as it goes to AWS, every row through the real sheet calls, on NH-458's stand-in AWS with the roles' own rules.
 * They run once, at 1280, before merge. All companies, names and words are invented.
 */
test.beforeEach(() => { test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions, with no browser.'); test.setTimeout(240_000); });

const okWrites = (r: Played) => writes(r).filter((c) => !c.error);
/** What holds for every answer of the sheet calls. `secret` words may be in no log line. */
function always(results: Played[], secret: string[] = []): void {
  const bad: string[] = [];
  const look = (r: Played): void => {
    const code = r.value?.statusCode;
    if (code !== undefined && Object.entries(r.value.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${code}`);
    for (const c of r.calls) {
      if (c.ai || c.service === 'network') bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
      if (/Delete/.test(c.op)) bad.push(`deletes: ${c.op}`);
    }
    if (code >= 400 && okWrites(r).length) bad.push(`a refused call (${code}) wrote`);
    for (const l of r.lines) for (const m of ['Question number', 'Answer to number', 'payday', '25th', 'Zanele', '@nh458', ...secret]) if (l.text.includes(m)) bad.push(`a log line holds "${m}": ${l.text.slice(0, 200)}`);
    if (r.crossed) look(r.crossed);
  };
  results.forEach(look);
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}

// ================================================================================================ AC-1

test.describe('AC-1: the link to send the sheet', () => {
  const linkOf = (r: Played): any => r.calls.find((c) => c.op === 'link:PutObject')?.input;
  const uploads = (r: Played, tenant = A): any[] => r.rows.filter((x) => x.pk === `TENANT#${tenant}#UPLOADS`);
  test('Excel and CSV: a link for exactly that type and size, in the company\'s own incoming folder, and the row the reader needs', () => {
    const asks = [file(), file({ name: 'Answers.CSV', type: CSV, size: 1 }), file({ name: `${'a'.repeat(195)}.xlsx`, size: 2_097_152 })];
    const r = play([...asks.map((b) => upload(b)), upload(file({ tenant_id: A, state: 'READY', maker_sub: 'sub-hr-a' }), WHO.hrB)]);
    expect(r.map(said)).toEqual(['201', '201', '201', '201']);
    always(r, ['Answers']);
    r.forEach((x, i) => {
      const b = asks[i] ?? asks[0]!; const tenant = i === 3 ? B : A; const got = bodyOf(x); const l = linkOf(x);
      expect(got, `answer ${i}`).toEqual({ upload_id: expect.stringMatching(/^upl_[A-Za-z0-9]{26}$/), url: expect.stringMatching(/^https:\/\//), headers: { 'Content-Type': b.type }, expires_in: 900 });
      expect(l, `link ${i}`).toMatchObject({ Key: `help-desk-incoming/${tenant}/${got.upload_id}`, ContentType: b.type, ContentLength: b.size, seconds: 900 });
      expect(l.signed, `link ${i}: the sender is held to the type and the size`).toEqual(expect.arrayContaining(['content-length', 'content-type']));
      const mine = uploads(x, tenant).find((u) => u.upload_id === got.upload_id);
      expect(mine, `row ${i}`).toMatchObject({ tenant_id: tenant, maker_sub: i === 3 ? 'sub-hr-b' : 'sub-hr-a', for: 'sheet', name: b.name, type: b.type, size: b.size, state: 'WAITING', created_at: NOW, expires_at: Date.parse(NOW) / 1000 + 86_400 });
    });
  });
  test('what does not fit is refused by its field, and nothing is written', () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ name: 'Answers.xls', type: 'application/vnd.ms-excel' }, 'name|type'], [{ name: 'Answers.xlsm' }, 'name'], [{ name: 'Answers.pdf', type: PDF }, 'name|type'], [{ name: 'Answers.docx', type: DOCX }, 'name|type'], [{ name: 'Answers' }, 'name'],
      [{ name: 'Answers.csv' }, 'name|type'], [{ type: CSV }, 'name|type'], [{ type: 'text/plain' }, 'type'], [{ type: undefined }, 'type'], [{ name: '' }, 'name'], [{ name: undefined }, 'name'], [{ name: 7 }, 'name'], [{ name: `${'a'.repeat(196)}.xlsx` }, 'name'],
      [{ name: 'An\u202eswers.xlsx' }, 'name'], [{ name: 'An\nswers.xlsx' }, 'name'], [{ size: 0 }, 'size'], [{ size: 2_097_153 }, 'size'], [{ size: 1.5 }, 'size'], [{ size: '4096' }, 'size'], [{ size: undefined }, 'size'], [{ request_id: undefined }, 'request_id'], [{ request_id: 'short' }, 'request_id'], [{ for: 'sheets' }, 'for'], [{ for: undefined }, 'for'],
    ];
    const r = play(cases.map(([b]) => upload(file(b))));
    always(r);
    expect(r.map((x, i) => (new RegExp(`^400 INVALID_FIELD (${cases[i]![1]})$`).test(said(x)) && !uploads(x).length && !linkOf(x) ? 'ok' : `${JSON.stringify(cases[i]![0])}: ${said(x)}`)).filter((x) => x !== 'ok')).toEqual([]);
  });
  test('the same request again: the same upload with a fresh link; changed, checked or a day old: REQUEST_USED', () => {
    const b = file();
    const r = play([upload(b), upload(b), upload({ ...b, size: 5 }), upload({ ...b, name: 'Other.xlsx' }), upload(b, WHO.hr2), upload(b, WHO.hrTwin)]);
    expect(r.map(said)).toEqual(['201', '200', '409 REQUEST_USED', '409 REQUEST_USED', '201', '201']);
    const ids = r.map((x) => bodyOf(x).upload_id);
    expect(ids[1]).toBe(ids[0]); expect(new Set([ids[0], ids[4], ids[5]]).size, 'another person and another company get their own').toBe(3);
    expect(linkOf(r[1]!).Key).toBe(`help-desk-incoming/${A}/${ids[0]}`);
    expect(uploads(r[1]!), 'one row').toHaveLength(1);
    const later = play([upload(b), upload(b, WHO.hr, { now: '2027-01-09T09:00:01.000Z' })]);
    expect(later.map(said), 'the day after').toEqual(['201', '409 REQUEST_USED']);
    const same = play([upload(b, WHO.hr, { cross: upload(b) })]);
    expect([said(same[0]!), said(same[0]!.crossed!), uploads(same[0]!).length], 'two at the same moment').toEqual(['200', '201', 1]);
  });
  test('a document still gets its link; a file with a reply gets one too since NH-468 (nh-464.2)', () => {
    const r = play([upload(file({ for: 'document', name: 'Leave policy.pdf', type: PDF, size: 10_485_760 })), upload(file({ for: 'document' })), upload(null)], WORLD.tables.help_desk as DeskRow[]);
    expect([said(r[0]!), said(r[1]!), said(r[2]!)]).toEqual(['201', expect.stringMatching(/^400 INVALID_FIELD (name|type)$/), '201']);
    expect(uploads(r[2]!).filter((u) => u.upload_id.length === 30).map((u) => u.for).sort()).toEqual(['document', 'reply']);
  });
});

// ================================================================================================ AC-2 to AC-7: reading the sheet

type Case = { name: string; bytes: Buffer | string; rows: Line[]; unread?: string[] };
/** Reads the files and compares the rows and the names of the other columns. */
async function readAll(cases: Case[]): Promise<void> {
  const r = await check(cases.map((c) => ask(c.name, c.bytes)));
  expect(r.checked.map((c, i) => ({ name: c.ask.name, said: word(c.answers[0]!), rows: first(c)?.rows, unread: first(c)?.unread })), 'what each file says')
    .toEqual(cases.map((c) => ({ name: c.name, said: 'READY', rows: c.rows, unread: c.unread ?? [] })));
  expect(reads(r, ['payday', 'Friday before'])).toEqual([]);
}
async function refuseAll(cases: [string, Buffer | string, string, Partial<Parameters<typeof ask>[2]>?][]): Promise<void> {
  const r = await check(cases.map(([name, bytes, , more]) => ask(name, bytes, more)));
  const wrong = r.checked.map((c, i) => (new RegExp(`^(${cases[i]![2]})$`).test(word(c.answers[0]!)) && !('rows' in first(c)) ? '' : `${c.ask.name}: ${word(c.answers[0]!)}, not ${cases[i]![2]}`)).filter(Boolean);
  expect(wrong, 'files with another answer').toEqual([]);
  expect(reads(r)).toEqual([]);
}
const PAYDAY: Cell[] = ['When is payday?', 'On the 25th.\nOr the Friday before.', 'Pay'];
const payday = (r = 2) => line(r, 'When is payday?', 'On the 25th.\nOr the Friday before.');
const one = (answer: Cell, more: Parameters<typeof book>[1] = {}) => book(rowsOf(HEADS, ['Q?', answer, 'Pay']), more);

test.describe('AC-2: a good Excel file', () => {
  test('in Excel\'s form and in one saved by LibreOffice: rows, numbers of rows, line breaks and letters', async () => {
    await readAll([
      { name: 'excel form', bytes: listed(PAYDAY, ['Zoë’s “leave”?', 'Ja, seker – môre', 'Leave']), rows: [payday(), line(3, 'Zoë’s “leave”?', 'Ja, seker – môre', 'Leave')] },
      { name: 'written with General as a format of its own', bytes: excel({ libre: true, sheets: [{ name: 'FAQ', rows: rowsOf(HEADS, PAYDAY, ['How many days?', { v: '25' }, 'Leave']) }] }), rows: [payday(), line(3, 'How many days?', '25', 'Leave')] },
      { // made with openpyxl and saved by LibreOffice 24.2, with a hidden first sheet
        name: 'saved by LibreOffice itself', bytes: readFileSync(join(__dirname, 'support', 'nh-464', 'libreoffice.xlsx')), rows: [
          payday(), line(3, 'How many days?', '25', 'Leave'), line(4, 'Naïve Zoë’s question', 'Yes, “dankie”', 'Leave'), line(5, '=1+1 is what?', 'x'), line(6, 'What day is it?', '', 'Leave'), line(7, 'How much of it?', ''),
          line(8, 'What does it cost?', ''), line(9, 'Is it so?', 'TRUE'), line(10, 'What is the sum?', '25'), line(11, 'What is broken?', ''), line(12, 'How long?', '0.1', 'Leave'),
        ],
      },
    ]);
  });
  test('headings: any order, capitals, a star, not on the first row, other columns named', async () => {
    const wide = Array.from({ length: 26 }, (_x, i) => `Column ${i + 1} ${'x'.repeat(70)}`);
    await readAll([
      { name: 'another order with others between', bytes: book(rowsOf(['Owner', 'Topic', 'Answer', 'Date', 'Question'], ['Sam', 'Pay', 'On the 25th.', 'x', 'When is payday?'])), rows: [line(2, 'When is payday?', 'On the 25th.')], unread: ['Owner', 'Date'] },
      { name: 'capitals, spaces and stars', bytes: book(rowsOf(['QUESTION*', ' answer ', 'Topic *'], PAYDAY)), rows: [payday()] },
      { name: 'a column with no heading is not named', bytes: book(rowsOf(['Question', '', 'Answer', null, 'Topic', 'Owner'], ['When is payday?', 'x', 'On the 25th.', 'y', 'Pay', 'z'])), rows: [line(2, 'When is payday?', 'On the 25th.')], unread: ['Owner'] },
      { name: 'on row 4, after empty ones', bytes: book([row(1), row(2, '  ', null), row(4, ...HEADS), row(5, ...PAYDAY)]), rows: [payday(5)] },
      { name: 'two with one name: the first', bytes: book(rowsOf(['Question', 'Answer', 'Topic', 'answer'], [...PAYDAY, 'Not this one'])), rows: [payday()], unread: expect.anything() as never },
      { name: 'on both sides of column Z', bytes: book(rowsOf([...wide.slice(1), ...HEADS], [...wide.slice(1).map(() => 'x'), ...PAYDAY])), rows: [payday()], unread: wide.slice(1, 21).map((w) => w.slice(0, 60)) },
      { name: 'past column Z, twenty names at most, each cut at sixty', bytes: book(rowsOf([...wide, ...HEADS], [...wide.map(() => 'x'), ...PAYDAY])), rows: [payday()], unread: wide.slice(0, 20).map((w) => w.slice(0, 60)) },
    ]);
  });
  test('which sheet: the first that is not hidden, by its own link; a chart sheet is stepped over', async () => {
    const wrong = rowsOf(HEADS, ['Wrong sheet?', 'Wrong', 'Pay']);
    const good = { name: 'FAQ', rows: rowsOf(HEADS, PAYDAY) };
    await readAll([
      { name: 'the first of two', bytes: excel({ sheets: [good, { name: 'Two', rows: wrong }] }), rows: [payday()] },
      { name: 'hidden', bytes: excel({ sheets: [{ name: 'Old', state: 'hidden', rows: wrong }, good, { name: 'Three', rows: wrong }] }), rows: [payday()] },
      { name: 'very hidden', bytes: excel({ sheets: [{ name: 'Old', state: 'veryHidden', rows: wrong }, good] }), rows: [payday()] },
      { name: 'chart sheet first', bytes: excel({ sheets: [{ name: 'Chart', chart: true }, good] }), rows: [payday()] },
      { name: 'texts and formats under other names', bytes: book(rowsOf(HEADS, [...PAYDAY.slice(0, 1), { v: '46372', format: 14 }, 'Pay']), { stringsAt: 'xl/words/t1.xml', stylesAt: 'xl/looks.xml' }), rows: [line(2, 'When is payday?', '')] },
    ]);
  });
  test('rows and cells: empty ones between, hidden ones, ones with no address, words in several runs', async () => {
    await readAll([
      { name: 'an empty row between, and one of spaces', bytes: book([row(1, ...HEADS), row(2, ...PAYDAY), row(3, null, ' ', '\n'), row(9, 'Nine?', 'Yes', 'Leave')]), rows: [payday(), line(9, 'Nine?', 'Yes', 'Leave')] },
      { name: 'rows with something in another column only do not count, not even towards 500', bytes: book(rowsOf([...HEADS, 'Owner'], ...Array.from({ length: 501 }, (): Cell[] => [null, ' ', null, 'Sam']), [...PAYDAY, 'Sam'])), rows: [payday(503)], unread: ['Owner'] },
      { name: 'a hidden row', bytes: book([row(1, ...HEADS), { ...row(2, ...PAYDAY), hidden: true }, row(3, 'Three?', 'Yes', 'Pay')]), rows: [payday(), line(3, 'Three?', 'Yes')] },
      { name: 'no addresses', bytes: book([{ cells: [{ runs: ['Question'], bare: true }, { runs: ['Answer'], bare: true }, { runs: ['Topic'], bare: true }] }, { r: 5, cells: [...PAYDAY] }, { cells: [{ runs: ['Six?'], bare: true }, { v: '6', bare: true }, { runs: ['Pay'], bare: true }] }]), rows: [payday(5), line(6, 'Six?', '6')] },
      { name: 'a cell left out', bytes: listed(['Only a question?', null, 'Pay'], [null, 'Only an answer', null], [null, null, 'Pay']), rows: [line(2, 'Only a question?', ''), line(3, '', 'Only an answer', ''), line(4, '', '')] },
      { name: 'runs, in the shared texts and in the cell', bytes: listed([{ runs: ['When is ', 'pay', 'day?'] }, { inline: ['On ', 'the 25th.'] }, { inline: ['Pay'] }]), rows: [line(2, 'When is payday?', 'On the 25th.')] },
      { name: 'a reading aid is no part of the text', bytes: listed([{ runs: ['東京?'], aid: 'トウキョウ' }, 'Yes', 'Pay']), rows: [line(2, '東京?', 'Yes')] },
      { name: 'codes for characters', bytes: listed(['Two_x0020_words?', 'One_x000D_\nTwo _x005F_x0041_', 'Pay']), rows: [line(2, 'Two words?', 'One\nTwo _x0041_')] },
    ]);
  });
  test('tidying: one kind of line break, no control characters, no spaces at the ends; one line for the question and the topic', async () => {
    const want = [line(2, 'When is payday?', 'One\n\n  Two  spaces\tand a tab\nThree four', 'Leave and sick days')];
    await readAll([
      { name: 'excel', bytes: listed(['  When\nis \t payday?  ', '\n One\r\n\r\n  Two  spaces\tand a tab\rThree_x0007_four \n', ' Leave  and\nsick days ']), rows: want },
      { name: 'csv', bytes: csv([['Question', 'Answer', 'Topic'], ['  When\nis \t payday?  ', '\n One\r\n\r\n  Two  spaces\tand a tab\rThree\x07four \n', ' Leave  and\nsick days ']]), rows: want },
    ]);
  });
});

test.describe('AC-3 and AC-4: what a cell says', () => {
  /** Each cell as the answer of a row of its own. */
  const cells = async (list: [string, Cell, string][], more: Parameters<typeof book>[1] = {}, name = 'cells') => {
    const r = await check([ask(name, book(rowsOf(HEADS, ...list.map(([, c], i): Cell[] => [`Q${i}?`, c, 'Pay'])), more))]);
    expect(word(r.checked[0]!.answers[0]!)).toBe('READY');
    expect(first(r.checked[0]!).rows.map((x: Line, i: number) => [list[i]![0], x.answer])).toEqual(list.map(([n, , want]) => [n, want]));
  };
  test('text that starts with = + - @ stays as it is; a real formula gives the result Excel saved, never its code', async () => {
    await cells([
      ...['=1+1', '+27 11 000 0000', '- first\n- second', '@home', '=HYPERLINK("https://made.example","x")', "'=1+1", '<b>&amp;</b>'].flatMap((t): [string, Cell, string][] => [[`shared ${t}`, t, t], [`in the cell ${t}`, { inline: [t] }, t]]),
      ['a formula with a number', { f: '20+5', v: '25' }, '25'], ['with a text', { f: 'A1&"x"', t: 'str', v: '=still text' }, '=still text'], ['with TRUE', { f: 'TRUE()', t: 'b', v: '1' }, 'TRUE'],
      ['with nothing saved', { f: 'SUM(A1:A9)' }, ''], ['with nothing saved, a text', { f: 'CONCAT(A1)', t: 'str' }, ''], ['with a date', { f: 'TODAY()', v: '46372', format: 14 }, ''], ['with an error', { f: '1/0', t: 'e', v: '#DIV/0!' }, ''], ['with a long sum', { f: '0.1+0.2', v: '0.30000000000000004' }, '0.3'],
    ]);
  });
  test('plain numbers as Excel shows them; every other form is empty, never the number behind it', async () => {
    const plain: [string, Cell, string][] = [['25', '25'], ['0.1', '0.1'], ['0.30000000000000004', '0.3'], ['-12.50', '-12.5'], ['0', '0'], ['1E3', '1000'], ['1.1000000000000001', '1.1'], ['12345678901234567', '12345678901234600']].flatMap(([v, want]): [string, Cell, string][] =>
      ([0, 49, 'General', '@', 'GENERAL'] as const).map((format) => [`${v} as ${format}`, { v: v!, format }, want!]));
    const other: [string, Cell, string][] = [9, 10, 14, 15, 20, 22, 2, 3, 4, 11, 'yyyy\\-mm\\-dd', '0%', '"R"#,##0.00', '0.00', '#,##0', '0" days"', 'General" days"', '[$-409]d mmm yyyy'].map((format) => [`46372 as ${format}`, { v: '46372', format }, '']);
    await cells([...plain, ...other,
      ['whole, format 1', { v: '25', format: 1 }, '25'], ['whole, own format 0', { v: '25', format: '0' }, '25'], ['4.5 shown as 5', { v: '4.5', format: 1 }, ''], ['4.5 shown as 5, own format', { v: '4.5', format: '0' }, ''],
      ['too large', { v: '1E+21' }, ''], ['too small', { v: '1E-7' }, ''], ['a date of its own kind', { t: 'd', v: '2026-12-16' }, ''], ['TRUE', { t: 'b', v: '1' }, 'TRUE'], ['FALSE', { t: 'b', v: '0' }, 'FALSE'],
      ['an error', { t: 'e', v: '#REF!' }, ''], ['no value', { format: 14 }, ''], ['a number said to be one', { t: 'n', v: '7' }, '7'],
    ]);
    await cells([['no formats part at all', { v: '46372' }, '46372']], { noStyles: true });
  });
  test('the same words through every step: read, checked, saved', async () => {
    const texts = ['=1+1', '+27 11 000 0000', '-5 days?', '@home', '=cmd|\' /C calc\'!A0'];
    const cells_ = texts.map((t): Cell[] => [`${t} q`, `${t}\n${t}`, 'Pay']);
    const r = await check([ask('excel', listed(...cells_)), ask('csv', csv([['Question', 'Answer', 'Topic'], ...cells_ as string[][]]))]);
    for (const c of r.checked) {
      const rows = first(c).rows as Line[];
      const done = play([judge(rows), save(rows)]);
      expect(done.map(said), c.ask.name).toEqual(['200', '200 added 5 already 0']);
      expect(verdicts(done[0]!)).toEqual(rows.map((x) => `${x.row}: ready`));
      const items = itemsOf(done[1]!);
      expect(items.map((i) => [i.title, versionRows(done[1]!, i.item_id)[0].words]).sort()).toEqual(texts.map((t) => [`${t} q`, `${t}\n${t}`]).sort());
    }
  });
});

test('AC-5: CSV files: separator, letters, quotes, and the numbers of the rows', async () => {
  const H = ['Question', 'Answer', 'Topic']; const pay = ['When is payday?', 'On the 25th.\nOr the Friday before.', 'Pay'];
  const letters = [['Zoë’s “leave”?', 'Ja – €5', 'Leave']]; const wantLetters = [line(2, 'Zoë’s “leave”?', 'Ja – €5', 'Leave')];
  await readAll([
    { name: 'comma', bytes: csv([H, pay, ['A, or b?', 'Say "yes"; or no', 'Leave']]), rows: [payday(), line(3, 'A, or b?', 'Say "yes"; or no', 'Leave')] },
    { name: 'semicolon', bytes: csv([H, pay, ['A; or b?', 'Say "yes", or no', 'Leave']], ';'), rows: [payday(), line(3, 'A; or b?', 'Say "yes", or no', 'Leave')] },
    { name: 'semicolon after empty rows', bytes: `;;\r\n\r\n${csv([H, pay], ';')}`, rows: [payday(4)] },
    { name: 'semicolon, more commas than semicolons', bytes: 'Question, or ask;Question;Answer;Topic\nx;Why?;a,b,c,d,e,f;Pay\n', rows: [line(2, 'Why?', 'a,b,c,d,e,f')], unread: ['Question, or ask'] },
    { name: 'sep=; is obeyed and is no row', bytes: `sep=;\r\n${csv([H, pay], ';')}`, rows: [payday()] },
    { name: 'sep=, is obeyed and is no row', bytes: `sep=,\r\n${csv([H, pay])}`, rows: [payday()] },
    { name: 'the mark of UTF-8, then sep=;', bytes: `\ufeffsep=;\r\n${csv([H, pay], ';')}`, rows: [payday()] },
    { name: 'the mark of UTF-8, then a heading in quotes', bytes: `\ufeff"Question","Answer","Topic"\r\n${csv([pay])}`, rows: [payday()] },
    { name: 'UTF-8 with its mark', bytes: `\ufeff${csv([H, ...letters])}`, rows: wantLetters },
    { name: 'UTF-8 without', bytes: csv([H, ...letters]), rows: wantLetters },
    { name: 'Windows-1252', bytes: windows(csv([H, ...letters], ';')), rows: wantLetters },
    { name: 'a quote in the middle is a character', bytes: 'Question;Answer;Topic\r\nWhen?;He said,"wait;Pay\r\nAnd then?;Go;Leave\r\n', rows: [line(2, 'When?', 'He said,"wait'), line(3, 'And then?', 'Go', 'Leave')] },
    { name: 'letters after a closing quote stay', bytes: 'Question,Answer,Topic\r\nSick?,"Sick" leave is separate,Pay\r\nNext?,"a ""b"" c, d",Pay\r\n', rows: [line(2, 'Sick?', 'Sick leave is separate'), line(3, 'Next?', 'a "b" c, d')] },
    { name: 'rows are counted, not lines', bytes: csv([H, ['One?', 'a\nb\nc', 'Pay'], ['', '', ''], ['Four?', 'd\r\n\r\ne', 'Pay'], ['Five?', 'f', 'Pay']]), rows: [line(2, 'One?', 'a\nb\nc'), line(4, 'Four?', 'd\n\ne'), line(5, 'Five?', 'f')] },
    { name: 'an empty line is a row', bytes: 'Question,Answer,Topic\n\nThree?,x,Pay', rows: [line(3, 'Three?', 'x')] },
    { name: 'rows end at CR alone', bytes: csv([H, ['One?', 'x', 'Pay'], ['Two?', 'y', 'Pay']], ',', '\r'), rows: [line(2, 'One?', 'x'), line(3, 'Two?', 'y')] },
    { name: 'formulas are words', bytes: csv([H, ['=1+1', '+5', '-x'], ["'=1", '@a', 'Pay']]), rows: [line(2, '=1+1', '+5', '-x'), line(3, "'=1", '@a')] },
    { name: 'a row with fewer and one with more fields', bytes: 'Question,Answer,Topic\nShort?\nLong?,x,Pay,,more\n', rows: [line(2, 'Short?', '', ''), line(3, 'Long?', 'x')] },
    { name: 'the letters PK at the start are no zip', bytes: csv([['PK list', ...H], ['1', 'Why?', 'So', 'Pay']]), rows: [line(2, 'Why?', 'So')], unread: ['PK list'] },
    { name: 'headings in capitals, another order', bytes: 'TOPIC;Owner;QUESTION*;answer\r\nPay;Sam;Why?;So\r\n', rows: [line(2, 'Why?', 'So')], unread: ['Owner'] },
  ]);
});

test.describe('AC-6: refused, each with its code', () => {
  const good = rowsOf(HEADS, PAYDAY);
  test('not a sheet', async () => {
    const macro = (main: string) => book(good, { main });
    await refuseAll([
      ['a PDF', policy(), 'NOT_A_SHEET', { type: XLSX }], ['a PDF as CSV', policy(), 'NOT_A_SHEET', { type: CSV }], ['a Word file', wordFile({ document: wordBody(wordLine('Question Answer Topic')) } as never), 'NOT_A_SHEET', { type: XLSX }],
      ['an old or locked Excel file', Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(600)]), 'NOT_A_SHEET', { type: XLSX }], ['the same as CSV', Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(600)]), 'NOT_A_SHEET', { type: CSV }],
      ['a macro workbook', macro('application/vnd.ms-excel.sheet.macroEnabled.main+xml'), 'NOT_A_SHEET'], ['a template', macro('application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml'), 'NOT_A_SHEET'], ['a workbook of another kind', macro('application/xml'), 'NOT_A_SHEET'],
      ['an ordinary workbook with a macro part', book(good, { types: '<Override PartName="/xl/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/>', parts: { 'xl/vbaProject.bin': 'x' } }), 'NOT_A_SHEET'],
      ['a macro part by its ending', book(good, { types: '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>', parts: { 'xl/vbaProject.bin': 'x' } }), 'NOT_A_SHEET'],
      ['a zip of something else', zip([{ name: 'notes.txt', body: 'Question,Answer,Topic' }]), 'NOT_A_SHEET|BROKEN', { type: XLSX }], ['an Excel file as CSV', book(good), 'NOT_A_SHEET', { type: CSV }],
      ['the start of a zip, without a zero character', Buffer.from('PK\x03\x04,Question,Answer,Topic\nx,Why?,So,Pay\n'), 'NOT_A_SHEET', { type: CSV }], ['a zero character', Buffer.from('Question,Answer,Topic\nWhy?,a\0b,Pay\n'), 'NOT_A_SHEET'], ['UTF-16', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Question,Answer,Topic', 'utf16le')]), 'NOT_A_SHEET', { type: CSV }], ['UTF-16 the other way', Buffer.from([0xfe, 0xff, 0x51, 0x51]), 'NOT_A_SHEET', { type: CSV }],
    ]);
  });
  test('broken', async () => {
    const whole = book(good); const parts = partsOf({ sheets: [{ name: 'FAQ', rows: good }] });
    const sheet = String(parts.find((p) => p.name === 'xl/worksheets/sheet1.xml')!.body);
    const swap = (name: string, body: string | null) => book(good, { parts: { [name]: body } });
    await refuseAll([
      ['cut off', whole.subarray(0, whole.length - 40), 'BROKEN'], ['a zip bomb', book(good, { parts: { 'xl/media/image1.png': Buffer.alloc(70 * 1024 * 1024, 65) } }), 'BROKEN'], ['a bomb in the sheet itself', swap('xl/worksheets/sheet1.xml', sheet.replace('</sheetData>', `${' '.repeat(70 * 1024 * 1024)}</sheetData>`)), 'BROKEN'],
      ['a text that is not there', one({ t: 's', v: '999' }), 'BROKEN'], ['no texts part', swap('xl/sharedStrings.xml', null), 'BROKEN'], ['no sheet part', swap('xl/worksheets/sheet1.xml', null), 'BROKEN'], ['the sheet cut in the middle', swap('xl/worksheets/sheet1.xml', sheet.slice(0, -40)), 'BROKEN'],
      ['an entity of its own', swap('xl/worksheets/sheet1.xml', sheet.replace('<worksheet', '<!DOCTYPE x [<!ENTITY a "b">]><worksheet')), 'BROKEN'], ['a quoted field that never closes', 'Question,Answer,Topic\nWhy?,"So,Pay\nAnd?,x,Pay\n', 'BROKEN'],
      ['not the size that was said', csv([['Question', 'Answer', 'Topic'], ['Why?', 'So', 'Pay']]), '[A-Z_]+', { size: 20 }],
    ]);
  });
  test('headings, no rows, too much', async () => {
    const rows = (n: number) => Array.from({ length: n }, (_x, i): Cell[] => [`Q${i}?`, 'x', 'Pay']);
    await refuseAll([
      ['no Topic', book(rowsOf(['Question', 'Answer', 'Topics'], PAYDAY)), 'NO_COLUMN Topic'], ['two missing', 'Topic,Vraag\nPay,Wanneer?\n', 'NO_COLUMN Question Answer'], ['headings not in the first row with words', book(rowsOf(['Our questions'], HEADS, PAYDAY)), 'NO_COLUMN Question Answer Topic'],
      ['headings only', listed(), 'NO_ROWS'], ['headings and empty rows', csv([['Question', 'Answer', 'Topic'], ['', ' ', ''], ['', '', '']]), 'NO_ROWS'], ['nothing at all', book([]), 'NO_ROWS'], ['only line breaks', '\r\n\r\n', 'NO_ROWS'],
      ['501 rows', listed(...rows(501)), 'TOO_BIG'], ['501 rows of CSV', csv([['Question', 'Answer', 'Topic'], ...rows(501) as string[][]]), 'TOO_BIG'], ['past the last row of Excel', book([row(1, ...HEADS), row(1_048_577, ...PAYDAY)]), 'TOO_BIG'],
    ]);
  });
  test('500 rows and exactly 2,097,152 bytes of words are fine; one byte more is not', async () => {
    const big = (extra: number) => { const list = Array.from({ length: 500 }, (_x, i): Cell[] => [`Q${String(i).padStart(3, '0')}?`, 'é'.repeat(2_000), 'Pay']); const used = 500 * (5 + 4_000 + 3); list[0]![1] = `${list[0]![1] as string}${'b'.repeat(2_097_152 - used + extra)}`; return listed(...list); };
    const r = await check([ask('just fits', big(0)), ask('one byte more', big(1)), ask('empty rows do not count', book([row(1, ...HEADS), ...Array.from({ length: 500 }, (_x, i) => row(2 + i * 2, `Q${i}?`, 'x', 'Pay')), row(1_048_576, ' ')]))], 1);
    expect(r.checked.map((c) => word(c.answers[0]!))).toEqual(['READY', 'TOO_BIG', 'READY']);
    expect([first(r.checked[0]!).rows.length, first(r.checked[2]!).rows.at(-1).row]).toEqual([500, 1000]);
    expect(reads(r)).toEqual([]);
  });
  test('after bad files, a good one in the same function is read', async () => {
    const r = await check([ask('bad', 'Question,"'), ask('bomb', book(good, { parts: { 'xl/media/image1.png': Buffer.alloc(70 * 1024 * 1024, 65) } })), ask('good', listed(PAYDAY))], 1);
    expect(r.checked.map((c) => word(c.answers[0]!))).toEqual(['NO_COLUMN Question Answer Topic', 'BROKEN', 'READY'].map((w, i) => (i === 0 ? expect.stringMatching(/^(BROKEN|NO_COLUMN)/) : w)));
    expect(first(r.checked[2]!).rows).toEqual([payday()]);
  });
});

test('AC-7: reading saves nothing, however often: no copy, no words, and the upload\'s row stays as it was', async () => {
  const day = (h: number) => new Date(Date.parse(NOW) - h * 3_600_000).toISOString();
  const r = await check([
    ask('good, three times', listed(PAYDAY), { again: 3 }), ask('good, twice at once', csv([['Question', 'Answer', 'Topic'], ['Why?', 'So', 'Pay']]), { together: 2 }), ask('refused, twice', 'Question,Answer\nx,y\n', { again: 2 }),
    ask('no file yet', listed(PAYDAY), { bytes: null, size: 5_000 }), ask('older than a day', listed(PAYDAY), { row: { created_at: day(24.1) } }), ask('almost a day old', listed(PAYDAY), { row: { created_at: day(23.9) } }),
    ask('company B', listed(PAYDAY), { ofB: true }), ask('another HR person\'s', listed(PAYDAY), { send: { claims: { sub: 'sub-hr2-a' } } }),
  ]);
  expect(r.checked.map((c) => c.answers.map(word))).toEqual([['READY', 'READY', 'READY'], ['READY', 'READY'], ['NO_COLUMN Topic', 'NO_COLUMN Topic'], ['409 NO_FILE'], ['409 UPLOAD_GONE'], ['READY'], ['READY'], [expect.stringMatching(/^404/)]]);
  expect(new Set(r.checked[0]!.answers.map((a) => a.value!.body)).size, 'the same answer each time').toBe(1);
  expect(r.checked[0]!.answers.map((a) => a.calls.filter((c) => c.op === 'GetObject').length), 'the file is read again each time').toEqual([1, 1, 1]);
  const rest = { ...r, checked: r.checked.filter((c) => c.ask.name !== 'no file yet') }; // the store says "access denied" for a file that is not there
  expect(reads(rest, ['When is payday'])).toEqual([]);
  expect(r.checked[3]!.answers[0]!.calls.filter((c) => c.write && !counts(c)), 'no file yet: nothing written but the day\'s count (NH-505)').toEqual([]);
  expect(r.checked[3]!.answers[0]!.calls.filter(counts).length, 'and that once at most').toBeLessThanOrEqual(1);
  expect(r.printed).toContain('HELP_DESK_FILE_NOT_READ');
});

// ================================================================================================ AC-8

test.describe('AC-8: what is wrong with a row', () => {
  test('every rule alone and two together, in the order sent, and nothing is written', () => {
    const rows: [Line, string][] = [
      [line(9, 'Good?', 'Yes'), 'ready'], [line(2, '', 'x'), 'question REQUIRED'], [line(3, ' \n ', 'x'), 'question REQUIRED'], [line(4, 'q'.repeat(200), 'x'), 'ready'], [line(5, 'r'.repeat(201), 'x'), 'question TOO_LONG'], [line(6, `  ${'s'.repeat(200)}\n`, 'x'), 'ready'],
      [line(7, 'Seven?', ''), 'answer REQUIRED'], [line(8, 'Eight?', '\n\t '), 'answer REQUIRED'], [line(10, 'Ten?', 'a'.repeat(20_000)), 'ready'], [line(11, 'Eleven?', 'a'.repeat(20_001)), 'answer TOO_LONG'],
      [line(12, 'Twelve?', 'x', ''), 'topic NOT_FOUND'], [line(13, 'Thirteen?', 'x', 'Old topic'), 'topic NOT_FOUND'], [line(14, 'Fourteen?', 'x', 'Something private'), 'topic NOT_FOUND'], [line(15, 'Fifteen?', 'x', 'Parking'), 'topic NOT_FOUND'], [line(16, 'Sixteen?', 'x', 'leave'), 'ready'],
      [line(17, 'Seventeen?', 'x', '  ONLY   at a '), 'ready'], [line(18, 'Eighteen?', 'x', 't-only-a'), 'topic NOT_FOUND'], [line(19, '', '', ''), 'answer REQUIRED, question REQUIRED, topic NOT_FOUND'], [line(20, 'r'.repeat(201), 'x', 'Old topic'), 'question TOO_LONG, topic NOT_FOUND'],
      [line(1_048_576, 'Last?', '=1+1'), 'ready'], [line(1, 'First?', 'x'), 'ready'],
    ];
    const r = play([judge(rows.map(([x]) => x))]);
    expect(said(r[0]!)).toBe('200');
    expect(verdicts(r[0]!)).toEqual(rows.map(([x, want]) => `${x.row}: ${want}`));
    expect(bodyOf(r[0]!).room).toBe(1000);
    expect(Object.keys(bodyOf(r[0]!)).sort()).toEqual(['room', 'rows']);
    expect(writes(r[0]!), 'checking writes nothing').toEqual([]);
    always(r);
  });
  test('the same question twice: the first good one stays ready, one with a problem blocks nobody', () => {
    const e = 'Caf\u00e9 open?'; const apart = 'Cafe\u0301 open?';
    const rows: [Line, string][] = [
      [line(2, 'When is payday?', ''), 'answer REQUIRED'], [line(3, 'When is payday?', 'On the 25th.'), 'ready'], [line(4, 'WHEN  is\npayday? ', 'Friday'), 'question TWICE'], [line(5, 'when is payday?', '', 'Parking'), 'answer REQUIRED, question TWICE, topic NOT_FOUND'], [line(6, 'When is payday', 'x'), 'ready'],
      [line(7, e, 'x'), 'ready'], [line(8, apart, 'x'), 'question TWICE'], [line(9, '', 'x'), 'question REQUIRED'], [line(10, '', 'x'), 'question REQUIRED'],
    ];
    const r = play([judge(rows.map(([x]) => x)), judge([rows[2]![0], rows[1]![0]])]);
    expect(verdicts(r[0]!)).toEqual(rows.map(([x, want]) => `${x.row}: ${want}`));
    expect(verdicts(r[1]!), 'above is above in the order sent').toEqual(['4: ready', '3: question TWICE']);
  });
  test('already there: a question with that title in any state, whatever else is wrong; an article with it is not', () => {
    const there = [made({ id: 'q-1', kind: 'question', title: 'When  is Payday?' }), made({ id: 'q-2', kind: 'question', title: 'A draft?', state: 'DRAFT' }), made({ id: 'q-3', kind: 'question', title: 'Taken off?', state: 'OFF' }), made({ id: 'a-1', kind: 'article', title: 'An article?' }), made({ id: 'b-1', tenant: B, kind: 'question', title: 'Only at B?' })].flat();
    const rows = [line(2, ' when IS   payday?', ''), line(3, 'A draft?', 'x', 'Parking'), line(4, 'Taken off?', 'x'), line(5, 'Taken off?', 'x'), line(6, 'An article?', 'x'), line(7, 'Only at B?', 'x')];
    const r = play([judge(rows), save(rows)], [...DESK, ...there]);
    expect(verdicts(r[0]!)).toEqual(['2: exists', '3: exists', '4: exists', '5: exists', '6: ready', '7: ready']);
    expect(bodyOf(r[0]!).room).toBe(996);
    expect([said(r[1]!), itemsOf(r[1]!).length]).toEqual(['200 added 2 already 4', 6]);
  });
  test('the topics are the company\'s own, and the standard ones when nothing is saved', () => {
    const r = play([judge([line(2, 'Only at A?', 'x', 'Only at A')], WHO.hrB), judge([line(2, 'Q?', 'x', 'Only at A')], WHO.hr, { put: [topicsRow(A, ['t-only-a'])] })]);
    expect(r.flatMap(verdicts)).toEqual(['2: topic NOT_FOUND', '2: topic NOT_FOUND']);
    const std = play([list(), judge([line(2, 'Q?', 'x', 'Pay and payslips'), line(3, 'R?', 'x', 'Pay')])], DESK.filter((x) => !(x.sk === 'TOPICS#ACTIVE')));
    expect(verdicts(std[1]!)).toEqual(['2: ready', '3: topic NOT_FOUND']);
  });
  test('rows of the wrong shape: 400 on both calls', () => {
    const ok = line(2, 'Q?', 'x'); const fill = (n: number, each: string) => Array.from({ length: n }, (_x, i) => line(2 + i, `Q${String(i).padStart(3, '0')}?`, each));
    const cases: [string, unknown][] = [
      ['no rows', undefined], ['none', []], ['not a list', { 0: ok }], ['a text', 'x'], ['501', many(501)], ['a row that is a text', ['x']], ['null', [null]], ['a list', [[2, 'Q?', 'x', 'Pay']]], ['two with one number', [ok, line(2, 'R?', 'x')]], ['row 0', [line(0, 'Q?', 'x')]], ['row 1.5', [line(1.5, 'Q?', 'x')]], ['row past the last', [line(1_048_577, 'Q?', 'x')]],
      ['row as a text', [{ ...ok, row: '2' }]], ['no row', [{ ...ok, row: undefined }]], ['no question', [{ ...ok, question: undefined }]], ['answer null', [{ ...ok, answer: null }]], ['answer a number', [{ ...ok, answer: 25 }]], ['topic a list', [{ ...ok, topic: ['Pay'] }]], ['one bad among good', [ok, { row: 3 }]],
      ['too many bytes', fill(80, 'é'.repeat(20_000))],
    ];
    const r = play(cases.flatMap(([, rows]) => [judge(rows), save(rows)]));
    expect(r.map((x, i) => (said(x) === '400 INVALID_FIELD rows' ? '' : `${cases[Math.floor(i / 2)]![0]}: ${said(x)}`)).filter(Boolean)).toEqual([]);
    always(r);
    const list_ = fill(500, 'é'.repeat(3_000)); const used = 500 * (5 + 6_000 + 3);
    list_[0]!.answer += 'b'.repeat(3_145_728 - used);
    const edge = play([judge(list_), judge(list_.map((x, i) => (i ? x : { ...x, answer: `${x.answer}b` }))), judge(many(500))].map((s) => ({ ...s, quiet: true })));
    expect(edge.map(said), 'exactly 3,145,728 bytes, one more, and 500 rows').toEqual(['200', '400 INVALID_FIELD rows', '200']);
  });
});

// ================================================================================================ AC-9 to AC-12: saving

test.describe('AC-9: saving makes ordinary drafts', () => {
  test('22 rows make 22 drafts; each holds what a question typed by hand holds; staff see none, and nothing is in search', () => {
    const rows = many(22);
    const r = play([save(rows)]);
    expect(said(r[0]!)).toBe('200 added 22 already 0');
    always(r);
    expect(titlesOf(r[0]!)).toEqual(rows.map((x) => x.question).sort());
    expect(searchRows(r[0]!)).toEqual([]);
    const items = itemsOf(r[0]!);
    // the same content typed by hand: the two may differ in the id only
    const typed = play([create(faq({ title: rows[0]!.question, words: rows[0]!.answer, topic_id: 'pay', review_on: IN_A_YEAR }))]);
    const hand = itemsOf(typed[0]!)[0]!; const mine = items.find((i) => i.title === rows[0]!.question)!;
    const bare = ({ item_id: _i, sk: _s, pk: _p, ...x }: any) => x;
    expect(bare(mine), 'the item row').toEqual(bare(hand));
    expect(versionRows(r[0]!, mine.item_id).map(bare), 'its versions').toEqual(versionRows(typed[0]!, hand.item_id).map(bare));
    for (const i of items) {
      const from = rows.find((x) => x.question === i.title)!;
      expect(i.item_id).toMatch(/^itm_[A-Za-z0-9]{26}$/);
      expect(i).toMatchObject({ tenant_id: A, state: 'DRAFT', kind: 'question', topic_id: from.topic === 'Pay' ? 'pay' : 'leave', audience: { kind: 'all' }, review_on: IN_A_YEAR, version: 1, rev: 1, created_by: 'sub-hr-a' });
      expect(i.confirmed_at ?? null).toBeNull();
      expect(versionRows(r[0]!, i.item_id)).toHaveLength(1);
      expect(versionRows(r[0]!, i.item_id)[0].words).toBe(from.answer);
    }
    const seen = play([save(rows), ...items.flatMap((i) => staff(i.item_id, WHO.packing))]);
    expect(new Set(seen.slice(1).map(statusOf)), 'an employee').toEqual(new Set([404]));
  });
  test('one of them is opened, changed and published like any other', () => {
    const made1 = play([save(many(2))]); const id = itemsOf(made1[0]!).find((i) => i.title === 'Question number 2?')!.item_id;
    const r = play([save(many(2)), get(id), put(id, 1, faq({ title: 'Question number 2?', words: 'New words' })), publish(id, 2), ...staff(id, WHO.packing)]);
    expect(r.slice(0, 4).map(statusOf)).toEqual([200, 200, 200, 200]);
    expect(bodyOf(r[1]!)).toMatchObject({ kind: 'question', title: 'Question number 2?', words: 'Answer to number 2.', state: 'DRAFT', version: 1, published_version: null });
    expect(itemRow(r[3]!, id)).toMatchObject({ state: 'PUBLISHED', published_version: 2 });
    // Child lock nh-464.1 (NH-464): the staff call for a file is 404 for every question, as NH-463 built it; only the calls that open the answer and mark it helped are judged.
    expect([r[4]!, r[6]!].some((x) => statusOf(x) === 404), 'staff can open it now').toBe(false);
  });
  test('the review day: one year on, by the South African date; 29 February becomes 28', () => {
    const days = [['2028-02-29T09:00:00.000Z', '2029-02-28'], ['2027-03-09T22:30:00.000Z', '2028-03-10'], ['2027-03-09T21:59:00.000Z', '2028-03-09'], ['2027-02-28T22:30:00.000Z', '2028-03-01'], ['2027-12-31T22:00:00.000Z', '2029-01-01']] as const;
    expect(days.map(([now]) => itemsOf(play([save([line(2, 'Q?', 'x')], WHO.hr, { now })])[0]!)[0].review_on)).toEqual(days.map(([, want]) => want));
  });
  test('the words are kept tidied, and what else is sent along changes nothing', () => {
    const more = { tenant_id: B, id: 'itm_mine', item_id: 'itm_mine', state: 'PUBLISHED', audience: { kind: 'hr' }, maker_sub: 'x', created_by: 'x', kind: 'article', topic_id: 'leave', review_on: '2027-02-02', exists: true, problems: [] };
    const r = play([save([{ ...line(2, ' When\nis   payday? ', '\r\nOne\r\n\r\nTwo  x\x07y\t.\n', ' pay '), ...more }], WHO.hr, {}, { body: { rows: [{ ...line(2, ' When\nis   payday? ', '\r\nOne\r\n\r\nTwo  x\x07y\t.\n', ' pay '), ...more }], ...more } })]);
    expect(said(r[0]!)).toBe('200 added 1 already 0');
    const [i, ...none] = itemsOf(r[0]!);
    expect(none).toEqual([]); expect(itemsOf(r[0]!, B)).toEqual([]);
    expect(i).toMatchObject({ title: 'When is payday?', topic_id: 'pay', audience: { kind: 'all' }, state: 'DRAFT', kind: 'question', review_on: IN_A_YEAR, created_by: 'sub-hr-a' });
    expect(i.item_id).not.toBe('itm_mine');
    expect(versionRows(r[0]!, i.item_id)[0].words).toBe('One\n\nTwo  x y\t.');
  });
  test('the library and the topics are read once, not once for each row, and a library of several pages is read to the end', () => {
    const lib = Array.from({ length: 130 }, (_x, n) => made({ id: `q-${String(n).padStart(3, '0')}`, kind: 'question', title: `Known ${n}?`, state: 'DRAFT' })).flat();
    const rows = [line(2, 'Known 0?', 'x'), line(3, 'Known 129?', 'x'), ...many(20, 4)];
    const r = play([judge(rows, WHO.hr, { pageSize: 50 }), save(rows, WHO.hr, { pageSize: 50 })], [...DESK, ...lib]);
    expect(verdicts(r[0]!).slice(0, 3)).toEqual(['2: exists', '3: exists', '4: ready']);
    expect(bodyOf(r[0]!).room).toBe(870);
    expect(said(r[1]!)).toBe('200 added 20 already 2');
    for (const x of r) {
      const asked = x.calls.filter((c) => !c.write && c.service === 'dynamodb').map((c) => JSON.stringify(c.input));
      expect(asked.filter((t) => t.includes('#ITEMS')).length, 'reads of the library: three pages').toBeLessThanOrEqual(4);
      expect(asked.filter((t) => t.includes('#SETTINGS')).length, 'reads of the settings').toBeLessThanOrEqual(3);
    }
  });
});

test.describe('AC-10: never twice', () => {
  const rows = many(3);
  test('the same sheet again, by anyone, in any letters, adds nothing', () => {
    const cafe = line(9, 'Is the Caf\u00e9 open?', 'Yes');
    const all = [...rows, cafe];
    const other = [...rows.map((x) => ({ ...x, question: `  ${x.question.toUpperCase().replace(/ /g, '  ')}`, answer: 'Other words' })), { ...cafe, question: 'is the cafe\u0301 open?' }];
    const r = play([save(all), judge(all), save(all), save(all, WHO.hr2), save(other, WHO.hr2), judge(other)]);
    expect(r.filter((_x, i) => ![1, 5].includes(i)).map(said)).toEqual(['200 added 4 already 0', '200 added 0 already 4', '200 added 0 already 4', '200 added 0 already 4']);
    expect([...verdicts(r[1]!), ...verdicts(r[5]!)].every((v) => v.endsWith(': exists'))).toBe(true);
    expect(itemsOf(r[5]!), 'still what the first one saved').toEqual(itemsOf(r[0]!));
    expect(okWrites(r[2]!)).toEqual([]);
  });
  test('after the answer changed, the question was reworded, it was published, and taken off', () => {
    const ids = play([save(rows)]); const [a, b, c] = rows.map((x) => itemsOf(ids[0]!).find((i) => i.title === x.question)!.item_id as string);
    const r = play([save(rows), put(a!, 1, faq({ title: rows[0]!.question, words: 'Changed' })), put(b!, 1, faq({ title: 'Quite another question?' })), publish(c!, 1), save(rows), publish(b!, 2), unpublish(c!, 1), judge(rows), save(rows.map((x) => ({ ...x, question: x.question.toUpperCase() })), WHO.hr2)]);
    expect(r.map(statusOf)).toEqual(Array(9).fill(200));
    expect([said(r[4]!), said(r[8]!)]).toEqual(['200 added 0 already 3', '200 added 0 already 3']);
    expect(verdicts(r[7]!)).toEqual(['2: exists', '3: exists', '4: exists']);
    expect(itemsOf(r[8]!)).toEqual(itemsOf(r[6]!));
    expect(itemRow(r[8]!, b!).title, 'the reworded one stays').toBe('Quite another question?');
  });
  test('two at the same moment: one of each', () => {
    const r = play([save(rows, WHO.hr, { cross: save([...rows].reverse(), WHO.hr2) })]);
    const both = [bodyOf(r[0]!), bodyOf(r[0]!.crossed!)];
    expect([statusOf(r[0]!), statusOf(r[0]!.crossed!)]).toEqual([200, 200]);
    expect([both[0].added + both[0].already, both[1].added + both[1].already, both[0].added + both[1].added], 'each says what became of its three rows; together they made three').toEqual([3, 3, 3]);
    expect(itemsOf(r[0]!).map((i) => [i.version, versionRows(r[0]!, i.item_id).length])).toEqual([[1, 1], [1, 1], [1, 1]]);
    always(r);
  });
  test('"conflict" from the database: there is it already; not there is tried once more; twice is a fault', () => {
    const busy = (more: Record<string, unknown> = {}) => ({ op: 'TransactWriteItems', reasons: ['TransactionConflict', 'None'], ...more });
    const r1 = play([save(rows.slice(0, 1), WHO.hr, { cross: save(rows.slice(0, 1), WHO.hr2), fail: busy({ once: true, skip: 1 }) })]);
    // the other person's call is the first to write; the failure is for the call after it
    expect([said(r1[0]!), said(r1[0]!.crossed!), itemsOf(r1[0]!).length]).toEqual(['200 added 0 already 1', '200 added 1 already 0', 1]);
    const r2 = play([save(rows, WHO.hr, { fail: busy({ once: true }) })]);
    expect([said(r2[0]!), itemsOf(r2[0]!).length], 'nothing there yet: tried again').toEqual(['200 added 3 already 0', 3]);
    const r3 = play([save(rows.slice(0, 1), WHO.hr, { fail: busy() })]);
    expect([statusOf(r3[0]!), itemsOf(r3[0]!).length]).toEqual([expect.stringMatching(/^threw /), 0]);
    expect(writes(r3[0]!).length, 'tried twice, not more').toBe(2);
    always([...r1, ...r2, ...r3]);
  });
  test('company B with the same sheet: its own set, and no sign of A\'s; the same sign-in id in both does not matter', () => {
    const r = play([save(rows), judge(rows, WHO.hrTwin), save(rows, WHO.hrTwin), save(rows, WHO.hrB), save(rows)]);
    expect(verdicts(r[1]!)).toEqual(['2: ready', '3: ready', '4: ready']);
    expect(bodyOf(r[1]!).room).toBe(1000);
    expect([2, 3, 4].map((i) => said(r[i]!))).toEqual(['200 added 3 already 0', '200 added 0 already 3', '200 added 0 already 3']);
    const ids = [...itemsOf(r[4]!), ...itemsOf(r[4]!, B)].map((i) => i.item_id);
    expect(new Set(ids).size, 'six items with six ids').toBe(6);
  });
  test('a question typed by hand before is left out, and the rest is added', () => {
    const r = play([create(faq({ title: rows[1]!.question, words: 'By hand' })), save(rows)]);
    expect(said(r[1]!)).toBe('200 added 2 already 1');
    expect(titlesOf(r[1]!)).toEqual(rows.map((x) => x.question).sort());
  });
});

test.describe('AC-11: all or nothing', () => {
  test('a row that is not good any more: 409, nothing written, and every row with its new result', () => {
    const rows = many(4); const hide: DeskRow = topicsRow(A, ['t-old', 'leave']);
    const r = play([judge(rows), save(rows, WHO.hr, { put: [hide] }), save([...rows, line(9, '', 'x')], WHO.hr, { put: [topicsRow()] }), save([rows[0]!, { ...rows[0]!, row: 8 }])]);
    expect(r.slice(1).map(said)).toEqual(['409 ROWS_CHANGED', '409 ROWS_CHANGED', '409 ROWS_CHANGED']);
    expect(verdicts(r[1]!)).toEqual(['2: ready', '3: topic NOT_FOUND', '4: ready', '5: topic NOT_FOUND']);
    expect(verdicts(r[2]!)).toEqual(['2: ready', '3: ready', '4: ready', '5: ready', '9: question REQUIRED']);
    expect(verdicts(r[3]!)).toEqual(['2: ready', '8: question TWICE']);
    expect(bodyOf(r[1]!).room).toBe(1000);
    expect(r.flatMap(writes)).toEqual([]);
    expect(itemsOf(r[3]!)).toEqual([]);
  });
  test('too little room: 409 and nothing written; exactly enough fits; what is there already takes no room; never below 0', () => {
    const lib = (n: number) => Array.from({ length: n }, (_x, i) => made({ id: `x-${String(i).padStart(4, '0')}`, kind: i % 3 ? 'article' : 'link', state: ['PUBLISHED', 'DRAFT', 'OFF'][i % 3]!, title: `Item ${i}` })[0]!);
    const known = made({ id: 'q-1', kind: 'question', title: many(1)[0]!.question });
    const full = (n: number, steps: Step[]) => play(steps.map((s) => ({ ...s, pageSize: 400 })), [...DESK, ...lib(n), ...known, ...made({ id: 'b-1', tenant: B })]);
    const r = full(997, [judge(many(4)), save(many(4)), save(many(3)), judge(many(4)), save(many(4))]);
    expect(bodyOf(r[0]!).room, '998 there').toBe(2);
    expect([said(r[1]!), bodyOf(r[1]!).room, itemsOf(r[1]!).length], 'three new, two places').toEqual(['409 LIBRARY_FULL', 2, 998]);
    expect([said(r[2]!), itemsOf(r[2]!).length], 'two new, two places').toEqual(['200 added 2 already 1', 1000]);
    expect([bodyOf(r[3]!).room, said(r[4]!)]).toEqual([0, '409 LIBRARY_FULL']);
    expect(bodyOf(full(1003, [judge(many(1))])[0]!).room).toBe(0);
  });
});

test.describe('AC-12: faults', () => {
  const half = (r: Played) => itemsOf(r).filter((i) => versionRows(r, i.item_id).length !== 1).length + r.rows.filter((x) => /^V#/.test(x.sk) && !itemsOf(r).some((i) => x.pk.endsWith(`#ITEM#${i.item_id}`))).length;
  test('the database fails on row 12 of 60: the call fails, starts no more, leaves nothing half, and the next press adds the rest', () => {
    const rows = many(60);
    for (const fail of [{ op: 'TransactWriteItems', skip: 11, once: true, secret: 'Zanele' }, { op: 'TransactWriteItems', skip: 11, once: true, reasons: ['None', 'ProvisionedThroughputExceeded'] }]) {
      const r = play([save(rows, WHO.hr, { fail }), save(rows)]);
      expect(statusOf(r[0]!), 'never a tidy answer').toMatch(/^threw /);
      expect(r[0]!.lines.filter((l) => /error/i.test(l.level) || /"ERROR"/.test(l.text)), 'one log line').toHaveLength(1);
      expect(writes(r[0]!).length, 'none started after the failure: ten at a time at most').toBeLessThanOrEqual(22);
      expect(itemsOf(r[0]!).length).toBeGreaterThanOrEqual(1);
      expect([half(r[0]!), half(r[1]!)]).toEqual([0, 0]);
      expect([statusOf(r[1]!), itemsOf(r[1]!).length, bodyOf(r[1]!).added + bodyOf(r[1]!).already]).toEqual([200, 60, 60]);
      always(r);
    }
  });
  test('any one read that fails is a fault, never "all ready" or "all new"', () => {
    const lib = made({ id: 'q-1', kind: 'question', title: 'Question number 2?' });
    for (const s of [judge, save]) {
      const rows = many(2);
      const clean = play([s(rows)], [...DESK, ...lib])[0]!;
      expect(statusOf(clean)).toBe(200);
      // the reads of this card: the help desk's own table. Who may call is judged before them, by HD-01's code.
      const asked = clean.calls.filter((c) => !c.write && /help-desk/.test(JSON.stringify(c.input.TableName))).map((c) => c.op);
      expect(asked.length).toBeGreaterThan(1);
      const steps = asked.map((op, i) => s(rows, WHO.hr, { fail: { op, table: 'help_desk', skip: asked.slice(0, i).filter((x) => x === op).length, once: true, secret: 'Zanele' } }));
      for (const [i, step] of steps.entries()) {
        const r = play([step], [...DESK, ...lib])[0]!;
        // reading again after a failure is allowed; leaving something out is not
        expect(String(statusOf(r)).startsWith('threw') ? 'fault' : r.value.body, `read ${i + 1} (${asked[i]}) fails`).toEqual(String(statusOf(r)).startsWith('threw') ? 'fault' : clean.value.body);
        if (String(statusOf(r)).startsWith('threw')) expect(writes(r)).toEqual([]);
        always([r]);
      }
    }
  });
});

// ================================================================================================ AC-13

test('AC-13: only HR of the company; a paused company is refused; a body that is not JSON is 400', () => {
  const calls: [string, (by: (typeof WHO)[keyof typeof WHO]) => Step][] = [['uploads', (by) => upload(file(), by)], ['check', (by) => judge(many(1), by)], ['save', (by) => save(many(1), by)]];
  const no = [WHO.emp, WHO.manager, WHO.named, WHO.admin];
  const r = play(calls.flatMap(([, f]) => [...no.map(f), f(WHO.paused)]));
  expect(r.map((x, i) => (i % 5 === 4 ? (statusOf(x) as number) >= 400 && (statusOf(x) as number) < 500 : statusOf(x)))).toEqual(calls.flatMap(() => [403, 403, 403, 403, true]));
  expect(r.flatMap(writes)).toEqual([]);
  always(r);
  const yes = play(calls.flatMap(([, f]) => [f(WHO.hr), f(WHO.hrAdmin)]));
  expect(yes.map(statusOf)).toEqual([201, 201, 200, 200, 200, 200]);
  always(yes);
  const odd = play([UPLOAD, CHECK, SAVE].flatMap((c) => ['{"rows":', '[]', 'null', '"x"', undefined].map((b) => raw(c, WHO.hr, '', b))));
  expect(new Set(odd.map(statusOf))).toEqual(new Set([400]));
  always(odd);
});

test('api/openapi.yaml says what the four calls now answer', () => {
  const paths = (readYaml(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as { paths: Record<string, Record<string, { requestBody?: unknown; responses?: Record<string, unknown> }>> }).paths;
  const codes = (c: typeof UPLOAD) => Object.keys(paths[c.path]?.[c.method.toLowerCase()]?.responses ?? {});
  expect.soft(codes(UPLOAD), 'the link').toEqual(expect.arrayContaining(['200', '201', '400', '409']));
  expect.soft(codes(READ), 'the reader').toEqual(expect.arrayContaining(['200', '409']));
  expect.soft(codes(CHECK), 'the check').toEqual(expect.arrayContaining(['200', '400']));
  expect.soft(codes(SAVE), 'the save').toEqual(expect.arrayContaining(['200', '400', '409']));
  for (const c of [CHECK, SAVE]) expect.soft(codes(c), c.path).not.toContain('501');
});
