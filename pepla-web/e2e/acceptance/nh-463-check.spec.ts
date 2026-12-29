import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { A, B } from './support/nh-458/world';
import { LEAVE, L, MB, SICK, drawn, noise, pdf, policy } from './support/nh-463/pdf';
import {
  BAD_ADDRESSES, BAD_BLOCKS, BAD_FILTERS, BAD_HEADERS, BAD_HIDDEN, BAD_NAMES, BAD_PLACES, BAD_STREAMS, BAD_TRAILERS, BAD_WHOLE, GOOD_PDF, HANDBOOK, LINE, LOCKED, SCANS, bigLook, emptyMiddle, pageBreaks, slowLook, slowWords, squeezedTwice, wordy,
  type Bad, type Good,
} from './support/nh-463/pdf-cases';
import { saved } from './support/nh-463/saved';
import { body, line, word } from './support/nh-463/word';
import { DECOYS, GOOD_FIELDS, GOOD_WORD, RULE1, RULE10, RULE2, RULE3, RULE4, RULE5, RULE6, RULE7, RULE8, RULE9, SHORT_WORD, SLOW_WORD, longWord, oneWord } from './support/nh-463/word-cases';
import { DOCX, PDF, SECRETS, answerOf, check, flat, partsOf, said, sha, textOf, type Answer, type Ask, type Checked, type Run } from './support/nh-463/world';

/**
 * NH-463 (HD-06, red), first part: the safety check of a policy document. Spec onboarding-cards/specs/NH-463.md, sections 2 to 5 and AC-2 to AC-8; what these tests
 * pin beyond it is in cards/nh-463.md (T-463.n). The card's other criteria come in nh-463.spec.ts, once NH-460, NH-461 and NH-462 are in develop.
 *
 * Every file goes through the real call, `POST /v1/help-desk/uploads/{id}/check`, of the function as the build script makes it, with the real PDF library. AWS is a
 * stand-in that refuses what the function's role would refuse. The tests look at the answer, the kept file and the rows; how the check is written inside is free.
 * They run once, at 1280, before merge, with no browser. On AWS itself the card's one dev test proves the rest (AC-17).
 */
const CODES = ['NOT_PDF_OR_WORD', 'PASSWORD', 'RISKY', 'BROKEN'];
const MEMORY = 1769 * MB;
const LONGEST = 29_000;
test.beforeEach(() => { test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the function on made-up files.'); test.setTimeout(240_000); });

// ================================================================================================ what is true of every check

/** Nobody's file, name, words or key in the log; nothing the role may not do; no network. */
function always(r: Run, problems: string[]): void {
  for (const secret of ['Zanele-private', 'help-desk-incoming/', `help-desk/${A}`, `help-desk/${B}`, 'Marigold', 'twenty one days', 'before seven in the morning', 'canary-of-nh463']) if (r.printed.includes(secret)) problems.push(`the log holds "${secret}": ${r.printed.slice(Math.max(0, r.printed.indexOf(secret) - 100)).slice(0, 250)}`);
  for (const c of r.stray) problems.push(`a request outside any call: ${c}`);
  for (const c of r.checked) {
    for (const a of c.answers) {
      for (const k of a.calls) if (k.error && !/Condition|Cancel/.test(k.error)) problems.push(`${c.ask.name}: ${k.service} ${k.op} ${String(k.key)} failed: ${k.error}`); else if (!['dynamodb', 's3'].includes(k.service)) problems.push(`${c.ask.name}: asked ${k.service} for ${k.op}`);
      if (a.ms > LONGEST) problems.push(`${c.ask.name}: took ${Math.round(a.ms)} ms`);
      if (a.value && !/no-store/i.test(JSON.stringify(a.value.headers ?? {}))) problems.push(`${c.ask.name}: the answer may be stored`);
    }
  }
}
function refused(c: Checked, want: Bad['want'], problems: string[]): void {
  const allowed = want === undefined ? CODES : [want].flat() as string[];
  const a = c.answers[0]!; const bad = (why: string) => problems.push(`${c.ask.name}: ${why}`);
  if (!allowed.includes(said(a))) { bad(`${said(a)}, not ${allowed.join(' or ')}`); return; }
  if (JSON.stringify(Object.keys(answerOf(a)).sort()) !== '["code","state"]') bad(`the answer says more: ${a.value!.body}`);
  if (c.row['state'] !== 'REFUSED' || c.row['code'] !== said(a) || c.row['file']) bad(`the row says ${JSON.stringify(c.row)}`);
  if (c.files.length || a.calls.some((k) => k.service === 's3' && k.write)) bad('a refused file was written');
  if (c.words.length) bad('words of a refused file were written');
}
function good(c: Checked, want: Partial<Good>, problems: string[]): void {
  const bad = (why: string) => problems.push(`${c.ask.name}: ${why}`);
  const a = c.answers[0]!; const has = want.hasWords ?? true;
  if (said(a) !== 'READY') { bad(said(a)); return; }
  const isPdf = c.type === PDF; const pages = answerOf(a).file?.pages;
  const file = { name: c.called, type: c.type, size: c.size, ...(isPdf ? { pages: want.pages ?? pages } : {}), has_words: has };
  const same = (x: unknown, y: unknown) => { try { expect(x).toEqual(y); return true; } catch { return false; } };
  if (!same(answerOf(a), { state: 'READY', file }) || (isPdf && !(pages > 0))) bad(`answered ${a.value!.body}, not ${JSON.stringify(file)}`);
  const [kept] = c.files;
  if (c.files.length !== 1 || !kept) { bad(`${c.files.length} files kept`); return; }
  if (kept.sha !== sha(c.ask.bytes!) || kept.type !== c.type || kept.tag !== 'helpdesk=unused') bad(`the kept file is not the checked one, or is marked wrongly: ${JSON.stringify(kept)}`);
  const id = kept.key.slice(`help-desk/${c.tenant}/`.length);
  if (!kept.key.startsWith(`help-desk/${c.tenant}/`) || id.includes('/') || id.length < 16 || id.includes(c.id) || kept.key.includes('Zanele')) bad(`kept at ${kept.key}`);
  if (c.row['state'] !== 'READY' || !same(c.row['file'], { ...file, file_id: id, key: kept.key })) bad(`the row says ${JSON.stringify(c.row)}`);
  for (const k of ['maker_sub', 'for', 'name', 'type', 'size', 'created_at', 'expires_at', 'tenant_id', 'upload_id']) if (c.row[k] === undefined) bad(`the row lost its ${k}`);
  if (c.row['parts'] !== c.words.length) bad(`${c.words.length} parts, the row says ${c.row['parts']}`);
  if (!has) { if (c.words.length || c.row['words_bytes']) bad('words were kept'); return; }
  const text = textOf(c); const f = flat(text);
  if (c.row['words_bytes'] !== Buffer.byteLength(text)) bad(`the row says ${c.row['words_bytes']} bytes of words, there are ${Buffer.byteLength(text)}`);
  if (c.words.some((w) => w.expires_at !== c.row['expires_at'] || w.tenant_id !== c.tenant)) bad('a row of words has no company or does not go away with its upload');
  // eslint-disable-next-line no-control-regex
  if (/[\0-\x08\x0b\x0e-\x1f\x7f]/.test(text)) bad('control characters in the words');
  if (text.split('\f').length !== (isPdf ? pages : 1)) bad(`${text.split('\f').length - 1} page breaks in ${pages ?? 'a Word file'}`);
  let at = 0;
  for (const w of want.words ?? []) { const i = f.indexOf(w, at); if (i < 0) bad(`"${w}" is not in the words, or not in its place: ${JSON.stringify(f.slice(0, 300))}`); else at = i; }
  for (const w of want.none ?? []) if (f.includes(w)) bad(`"${w}" is in the words`);
  const parts = partsOf(c); let from = 0; let breaks = 0;
  parts.forEach((p, i) => {
    const mine = p.bytes.toString('utf8');
    if (p.n !== i + 1) bad(`part ${i + 1} has number ${p.n}`);
    if (mine.includes('\ufffd')) bad(`part ${p.n} was cut inside a letter`);
    if (i < parts.length - 1) {
      if (p.bytes.length < 90_000 || p.bytes.length > 100_000) bad(`part ${p.n} is ${p.bytes.length} bytes`);
      const near = Buffer.from(text).subarray(from + 90_001, from + 99_999).toString('latin1');
      if (/[ \n\f]/.test(near) && !/\s$/.test(mine) && !/^\s/.test(parts[i + 1]!.bytes.toString('utf8'))) bad(`part ${p.n} was cut inside a word`);
    } else if (p.bytes.length > 100_000 || !p.bytes.length) bad(`the last part is ${p.bytes.length} bytes`);
    const lead = /^\s*/.exec(mine)![0]; const first = 1 + breaks + lead.split('\f').length - 1;
    if (isPdf ? p.first !== first && lead.length < mine.length : p.first !== undefined) bad(`part ${p.n} says page ${p.first}, its first word is on ${isPdf ? first : 'none'}`);
    from += p.bytes.length; breaks += mine.split('\f').length - 1;
  });
}
const typeOf = (name: string) => (/\.docx$/.test(name) ? DOCX : PDF);
/** Checks every file and says everything that is wrong, one line each. */
async function allGood(list: Good[], type: string): Promise<void> {
  const problems: string[] = [];
  const r = await check(list.map((g) => ({ name: g.name, bytes: g.bytes(), type })));
  r.checked.forEach((c, i) => good(c, list[i]!, problems));
  always(r, problems);
  expect(problems).toEqual([]);
}
async function allRefused(list: Bad[], type: string): Promise<void> {
  const problems: string[] = [];
  const r = await check(list.map((b) => ({ name: b.name, bytes: b.bytes(), type })));
  r.checked.forEach((c, i) => refused(c, list[i]!.want, problems));
  always(r, problems);
  expect(problems).toEqual([]);
}

// ================================================================================================ AC-2, AC-3

test('AC-2 a good PDF is ready, with its pages, size and words, and the kept copy is byte for byte the checked one', async () => {
  await allGood([...GOOD_PDF, { name: 'page breaks and a bell among the words', bytes: pageBreaks, pages: 2, words: ['The first page', 'The second page has ordinary words only.'] }], PDF);
});

test('AC-2 the PDF library is installed from the function\'s own lock file, at one exact version', () => {
  const file = (n: string) => JSON.parse(readFileSync(join(REPO, 'lambda/helpDeskReader', n), 'utf8')) as any;
  const asked = { ...file('package.json').dependencies } as Record<string, string>;
  expect(asked['unpdf'] ?? 'not there', 'an exact version, not a range').toMatch(/^\d+\.\d+\.\d+$/);
  expect(file('package-lock.json').packages['node_modules/unpdf']?.version).toBe(asked['unpdf']);
});

test('AC-3 a good Word file is ready, with no pages, and without the words of comments and deleted text', async () => {
  await allGood([...GOOD_WORD, ...GOOD_FIELDS, { name: 'the decoy of the spec check, its other part clean: the words Word shows', bytes: () => saved().get('check-2/decoy-clean.docx')!, none: ['DDE'] }], DOCX);
});

// ================================================================================================ AC-4

test('AC-4 every refused name, written plainly, with a # code, in a packed block and in a later edit', async () => { await allRefused(BAD_NAMES, PDF); });
test('AC-4 refused names in brackets, comments and odd places; a password to open or only against printing', async () => { await allRefused([...BAD_PLACES, ...LOCKED], PDF); });
test('AC-4 objects and trailers hidden in stream data, brackets, < > and comments', async () => { await allRefused([...BAD_HIDDEN, ...BAD_HEADERS, ...BAD_TRAILERS, ...BAD_STREAMS], PDF); });
test('AC-4 bad addresses, blocks that cannot be unpacked or are far too big, and broken files', async () => { await allRefused([...BAD_ADDRESSES, ...BAD_BLOCKS, ...BAD_FILTERS, ...BAD_WHOLE], PDF); });
test('AC-4, AC-5 the trick files that earlier checks and reviews kept', async () => {
  const list = [...saved()].filter(([n]) => !['check/bomb.pdf', 'check-2/decoy-clean.docx', 'check-2/ctl-plain.pdf'].includes(n));
  expect(list.length).toBeGreaterThan(70);
  const problems: string[] = [];
  const r = await check(list.map(([name, bytes]) => ({ name, bytes, type: typeOf(name) })));
  // the two looks: this one is clean to our own reading and a script to a PDF reader
  r.checked.forEach((c) => refused(c, /predictor/.test(c.ask.name) ? 'BROKEN' : /launch|gotor|uri-file|K1\.pdf/.test(c.ask.name) ? 'RISKY' : undefined, problems));
  always(r, problems);
  expect(problems).toEqual([]);
});

// ================================================================================================ AC-5

test('AC-5 refused Word files, rules 1 to 5: the zip, its parts, what they say they are, and the one main document', async () => { await allRefused([...RULE1, ...RULE2, ...RULE3, ...RULE4, ...RULE5], DOCX); });
test('AC-5 refused Word files, rules 6 to 8: how the code is written, and links to outside', async () => { await allRefused([...RULE6, ...RULE7, ...RULE8], DOCX); });
test('AC-5 refused Word files, rules 9 and 10: embedded things and field codes', async () => { await allRefused([...RULE9, ...RULE10], DOCX); });
test('AC-5 refused Word files: harmless code, addresses and types that Word skips, in front of the real ones', async () => { await allRefused(DECOYS, DOCX); });
test('AC-5 Word files made to be slow only have to end in time', async () => {
  const problems: string[] = [];
  const r = await check(SLOW_WORD.map(([name, bytes]) => ({ name, bytes: bytes(), type: DOCX })), 1);
  for (const c of r.checked) {
    if (!['READY', ...CODES].includes(said(c.answers[0]!))) problems.push(`${c.ask.name}: ${said(c.answers[0]!)}`);
    if (c.after!.kids) problems.push(`${c.ask.name}: a program was left running`);
  }
  if (r.peak > MEMORY) problems.push(`the function reached ${Math.round(r.peak / MB)} MB`);
  always(r, problems);
  expect(problems).toEqual([]);
});

// ================================================================================================ AC-6

test('AC-6 a file whose name, type or size is not what its bytes are is refused', async () => {
  const page = L('<!doctype html><html><body>%PDF-1.7 Leave policy</body></html>');
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), noise(2000, 4)]);
  const p = policy(); const w = word();
  const list: (Ask & { want?: Bad['want'] })[] = [
    { name: 'a Word file named .pdf', bytes: w, type: PDF }, { name: 'a PDF named .docx', bytes: p, type: DOCX },
    ...[PDF, DOCX].flatMap((type) => [
      { name: `a picture as ${type}`, bytes: png, type, want: 'NOT_PDF_OR_WORD' as const }, { name: `a web page as ${type}`, bytes: page, type, want: 'NOT_PDF_OR_WORD' as const }, { name: `text as ${type}`, bytes: L('Leave policy'), type, want: 'NOT_PDF_OR_WORD' as const },
      { name: `an empty file as ${type}`, bytes: Buffer.alloc(0), size: 10, type }, { name: `an empty file as ${type}, asked for as 0 bytes`, bytes: Buffer.alloc(0), size: 0, type },
    ]),
    { name: 'a PDF one byte longer than asked for', bytes: p, size: p.length - 1 }, { name: 'a PDF one byte shorter', bytes: p, size: p.length + 1 }, { name: 'a Word file one byte longer', bytes: w, type: DOCX, size: w.length - 1 }, { name: 'a Word file one byte shorter', bytes: w, type: DOCX, size: w.length + 1 },
    { name: 'a PDF with something in front', bytes: Buffer.concat([L('\n'), p]), want: 'NOT_PDF_OR_WORD' },
  ];
  const problems: string[] = [];
  const r = await check(list);
  r.checked.forEach((c, i) => refused(c, list[i]!.want, problems));
  always(r, problems);
  expect(problems).toEqual([]);
});

// ================================================================================================ AC-7

/** Two files of one size: one page and two, with other words. */
function twins(): [Buffer, Buffer] {
  const one = policy({ pages: [['The first file speaks about ovens and about bread.']] }); const two = policy({ pages: [['The second file speaks about aprons and shoes.'], ['Its other page speaks about soap and clean hands.']] });
  const size = Math.max(one.length, two.length) + 10;
  const fill = (b: Buffer) => Buffer.concat([b, L(`%${'-'.repeat(size - b.length - 2)}\n`)]);
  return [fill(one), fill(two)];
}
test('AC-7 the kept file is the checked one, also when the incoming file is swapped after it was read', async () => {
  const [one, two] = twins(); const risky = Buffer.concat([one.subarray(0, one.length - 40), L(`\n%/JavaScript ${'-'.repeat(26)}\n`)]);
  const w1 = word({ main: body(line('The first file speaks about ovens and about bread.')) });
  const problems: string[] = [];
  const list: Ask[] = [
    { name: 'a good PDF, then another', bytes: one, swap: two }, { name: 'a good PDF, then a risky one', bytes: one, swap: risky }, { name: 'a good PDF, then nothing of use', bytes: one, swap: L('x') }, { name: 'a good Word file, then a PDF', bytes: w1, type: DOCX, swap: two },
    { name: 'a risky PDF, then a good one', bytes: risky, swap: one },
  ];
  const r = await check(list);
  r.checked.slice(0, 4).forEach((c) => good(c, { words: ['speaks about ovens'], none: ['aprons', 'soap'], ...(c.type === PDF ? { pages: 1 } : {}) }, problems));
  refused(r.checked[4]!, 'RISKY', problems);
  always(r, problems);
  expect(problems).toEqual([]);
});

test('AC-7 two checks at once give one result and one answer; checking again reads and changes nothing', async () => {
  const [one, two] = twins(); const risky = policy({ catalog: '/OpenAction<</S/JavaScript/JS(1)>>' });
  const same = Buffer.concat([policy(), L(`%${'-'.repeat(200)}\n`)]).subarray(0, risky.length);
  const file = { file_id: 'fil_made0000000000000000000000000001', name: 'Zanele-private.pdf', type: PDF, size: 10, pages: 6, has_words: true, key: `help-desk/${A}/fil_made0000000000000000000000000001` };
  const list: Ask[] = [
    ...[1, 2, 3, 4].map((n) => ({ name: `two at once, round ${n}`, bytes: n % 2 ? one : two, swap: n % 2 ? two : one, together: 2 })),
    ...[1, 2].map((n) => ({ name: `two at once, one of them risky, round ${n}`, bytes: n % 2 ? same : risky, swap: n % 2 ? risky : same, together: 2 })),
    { name: 'a good one, checked three times', bytes: one, swap: two, again: 3 }, { name: 'a refused one, checked twice', bytes: risky, swap: one, again: 2 },
    { name: 'one that is ready', bytes: two, called: file.name, again: 2, row: { state: 'READY', file, parts: 0, words_bytes: 0 } }, { name: 'one that is used', bytes: two, called: file.name, again: 2, row: { state: 'READY', file, parts: 0, words_bytes: 0, used_by: 'i-1' } },
    { name: 'one that was refused', bytes: two, again: 2, row: { state: 'REFUSED', code: 'PASSWORD' } },
  ];
  const problems: string[] = [];
  const r = await check(list, 2);
  const text = (a: Answer) => (a.threw ? `threw ${a.threw}` : `${a.value?.statusCode} ${a.value?.body}`);
  for (const c of r.checked) {
    const bad = (why: string) => problems.push(`${c.ask.name}: ${why}`);
    for (const a of c.answers) if (text(a) !== text(c.answers[0]!)) bad(`two answers: ${text(c.answers[0]!)} and ${text(a)}`);
    if (c.ask.together) { // whichever file was first: the answer, the row, the kept file and the words are all of that one
      const file = c.row['file'];
      if (c.row['state'] === 'REFUSED') { if (c.words.length || said(c.answers[0]!) !== c.row['code']) bad(`the row says ${JSON.stringify(c.row)}`); continue; }
      const kept = c.files.find((f) => f.key === file?.key);
      if (!kept) { bad('the row names a file that was not kept'); continue; }
      const mine = [c.ask.bytes!, c.ask.swap!].find((b) => sha(b) === kept.sha)!;
      good({ ...c, ask: { ...c.ask, bytes: mine }, files: [kept] }, mine === one ? { pages: 1, words: ['ovens'], none: ['aprons'] } : mine === two ? { pages: 2, words: ['aprons', 'soap'], none: ['ovens'] } : { pages: 2 }, problems);
      if (new Set(c.files.map((f) => f.key)).size !== c.files.length || c.files.some((f) => f.tag !== 'helpdesk=unused')) bad('a file was written over, or marked as in use');
      continue;
    }
    const later = c.ask.row ? c.answers : c.answers.slice(1);
    if (later.some((a) => a.calls.some((k) => k.service === 's3' || k.write))) bad('checking again read or wrote something');
    if (c.ask.row?.['file']) { const { file_id: _i, key: _k, ...shown } = file; try { expect(answerOf(c.answers[0]!)).toEqual({ state: 'READY', file: shown }); } catch { bad(`answered ${text(c.answers[0]!)}`); } }
    else if (c.ask.row) { if (said(c.answers[0]!) !== 'PASSWORD') bad(`answered ${text(c.answers[0]!)}`); }
    else if (c.ask.bytes === one) good(c, { pages: 1, words: ['ovens'], none: ['aprons'] }, problems); else refused(c, 'RISKY', problems);
  }
  always(r, problems);
  expect(problems).toEqual([]);
});

test('AC-7 two companies whose uploads have the same id: each file and its words stay with their own company, whatever the request says', async () => {
  const [one, two] = twins(); const problems: string[] = [];
  const says = (tenant: string) => ({ headers: { 'x-tenant-id': tenant, 'x-company-id': tenant }, query: { tenant_id: tenant, company: tenant }, body: { tenant_id: tenant, company_id: tenant } });
  const list: Ask[] = [{ name: 'company A\'s', bytes: one, id: 'upl_same', send: says(B) }, { name: 'company B\'s', bytes: two, id: 'upl_same', ofB: true, send: says(A) }];
  const r = await check(list, 2);
  good(r.checked[0]!, { pages: 1, words: ['ovens'], none: ['aprons'] }, problems);
  good(r.checked[1]!, { pages: 2, words: ['aprons', 'soap'], none: ['ovens'] }, problems);
  always(r, problems);
  expect(problems).toEqual([]);
});

// ================================================================================================ AC-8

test('AC-8 scans and mostly scanned files are ready without words', async () => {
  await allGood(SCANS, PDF);
  await allGood(SHORT_WORD, DOCX);
});

test('AC-8 long documents: the parts, their pages, and the most words we keep', async () => {
  const many = pdf({ objs: [ // short and empty pages between long ones, so that parts start on every kind of place
    { n: 1, text: '<</Type/Catalog/Pages 2 0 R>>' }, { n: 2, text: `<</Type/Pages/Count 90/Kids[${Array.from({ length: 90 }, (_x, i) => `${10 + 2 * i} 0 R`).join(' ')}]>>` }, { n: 3, text: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>' },
    ...Array.from({ length: 90 }, (_x, i) => [
      { n: 10 + 2 * i, text: `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${11 + 2 * i} 0 R>>` },
      { n: 11 + 2 * i, dict: '<<>>', data: L(drawn(i % 5 === 3 ? [] : Array.from({ length: i % 5 === 1 ? 2 : 60 }, (_y, k) => `Page ${i + 1} line ${k}: caf\xe9 \xa9 na\xefve ${noise(20, i * 100 + k + 1).toString('hex')}`)).replace(' 14 TL', ' 12 TL')) },
    ]).flat(),
  ] });
  const problems: string[] = [];
  const list: [Ask, Partial<Good>][] = [
    [{ name: 'a long PDF with accents and empty pages', bytes: many }, { pages: 90, words: ['Page 1 line 0: café © naïve', 'Page 1 line 59', 'Page 2 line 1', 'Page 90 line 59'] }],
    [{ name: 'a PDF with empty pages where a part ends', bytes: emptyMiddle() }, { pages: 274 }],
    [{ name: 'a long Word file', bytes: longWord(17_000), type: DOCX }, { words: ['Line 0 né –', 'Line 16999 né'] }],
    [{ name: 'a Word file that is one word of 300,000 letters', bytes: oneWord(300_000), type: DOCX }, {}],
    [{ name: 'a PDF just under the most words', bytes: wordy(300, 129) }, { pages: 300, words: [LINE.slice(0, 20)] }], [{ name: 'a PDF just over the most words', bytes: wordy(300, 133) }, { pages: 300, hasWords: false }],
    [{ name: 'a Word file just under the most words', bytes: word({ main: body(line('x'.repeat(39)).repeat(78_000)) }), type: DOCX }, {}], [{ name: 'a Word file just over the most words', bytes: word({ main: body(line('x'.repeat(39)).repeat(81_000)) }), type: DOCX }, { hasWords: false }],
  ];
  const r = await check(list.map(([a]) => a), 2);
  r.checked.forEach((c, i) => good(c, list[i]![1], problems));
  expect(r.checked.map((c) => c.words.length).filter((n) => n > 10).length, 'documents of more than ten parts').toBeGreaterThanOrEqual(3);
  always(r, problems);
  expect(problems).toEqual([]);
});

test('AC-8 a 300-page PDF is ready inside the function\'s own time and memory', async () => {
  const problems: string[] = [];
  const r = await check([{ name: 'the handbook', bytes: policy({ pages: HANDBOOK, packed: true }) }], 1);
  const [c] = r.checked as [Checked];
  good(c, { pages: 300, words: [1, 2, 9, 10, 99, 100, 299, 300].map((n) => `endmark${n}z`) }, problems);
  if (!problems.length) textOf(c).split('\f').forEach((t, i) => { if (!flat(t).includes(`Page number ${i + 1} of`) || !t.includes(`endmark${i + 1}z`)) problems.push(`page ${i + 1} has not its own words`); });
  if (r.peak > MEMORY) problems.push(`the function reached ${Math.round(r.peak / MB)} MB`);
  always(r, problems);
  expect(problems).toEqual([]);
});

test('AC-8 a file that eats all memory: an answer, the function stays inside its own, and the next file is checked as usual', async () => {
  const problems: string[] = [];
  const next: Ask = { name: 'an ordinary PDF straight after', bytes: policy() };
  const r = await check([{ name: 'bomb.pdf', bytes: saved().get('check/bomb.pdf')! }, next, { name: 'memory gone while the file is opened', bytes: bigLook(await squeezedTwice(2300)) }, { ...next, name: 'an ordinary PDF after that' }], 1);
  const [bomb, after, look, last] = r.checked as [Checked, Checked, Checked, Checked];
  good(bomb, { hasWords: false }, problems);
  for (const c of [after, last]) good(c, { pages: 2, words: ['twenty one days', 'note from the clinic'] }, problems);
  refused(look, 'BROKEN', problems);
  if (r.peak > MEMORY) problems.push(`the function reached ${Math.round(r.peak / MB)} MB of its ${MEMORY / MB}`);
  for (const c of r.checked) { if (c.after!.rss > 500 * MB) problems.push(`${c.ask.name}: the function stayed at ${Math.round(c.after!.rss / MB)} MB`); if (c.after!.kids) problems.push(`${c.ask.name}: a program was left running`); }
  // the program that reads the file gets nothing of the function's settings (LD_LIBRARY_PATH may be needed to start it)
  if (!r.environs.length) problems.push('the check did not run in a program of its own');
  for (const e of r.environs) { const got = e.filter((k) => Object.keys(SECRETS).includes(k) || /^(AWS_|HELP_DESK_|TENANTS_|UPLOAD_|LEGACY_|HOME$|PATH$)/.test(k)); if (got.length) problems.push(`the program was given ${got.join(', ')}`); }
  always(r, problems);
  expect(problems).toEqual([]);
});

for (const [what, bytes, want] of [['taking the words out: ready, without words', slowWords, null], ['looking: refused', slowLook, 'BROKEN']] as const) {
  test(`AC-8 a reader stopped by time while ${what}`, async () => {
    const problems: string[] = [];
    const r = await check([{ name: 'a slow one', bytes: bytes() }, { name: 'an ordinary PDF straight after', bytes: policy() }], 1);
    const [slow, after] = r.checked as [Checked, Checked];
    if (want) refused(slow, want, problems); else good(slow, { pages: 300, hasWords: false }, problems);
    good(after, { pages: 2, words: [LEAVE[1]!.slice(18, 34), SICK[1]!.slice(0, 11)] }, problems);
    if (slow.after!.kids) problems.push('a program was left running');
    always(r, problems);
    expect(problems).toEqual([]);
  });
}

test('AC-8 a reader that dies by itself: refused while looking, ready without words while taking them out, and never a fault', async () => {
  const problems: string[] = [];
  const [look, words] = await Promise.all([slowLook, slowWords].map((bytes) => check([{ name: `killed while ${bytes === slowLook ? 'looking' : 'taking the words out'}`, bytes: bytes() }], 1, 6000)));
  refused(look!.checked[0]!, 'BROKEN', problems);
  good(words!.checked[0]!, { pages: 300, hasWords: false }, problems);
  for (const r of [look!, words!]) { if (r.checked[0]!.answers[0]!.ms > 15_000) problems.push(`${r.checked[0]!.ask.name}: the answer came only after ${Math.round(r.checked[0]!.answers[0]!.ms)} ms`); always(r, problems); }
  expect(problems).toEqual([]);
});
