import { ON_DEV, expect, test } from './support/fixtures';
import { A, B, DOCX, K, PDF, bodyOf, cvOf, cvRow, deletedOf, everything, keyOf, obj, plain, s3Of, say, statusOf, writesOf, type Run } from './support/nh-321/world';
import { leaks, outcomes, world } from './support/nh-442/world';
import { cvDoc, docxOf } from './support/nh-446/files';
import { call } from './support/nh-446/world';
import { timedCall } from './support/nh-446.1/world';
import { PDF_REFUSED, PDF_SAVED, SLOW_PDF_3, SLOW_WORD_3, WORD_REFUSED, WORD_SAVED } from './support/nh-446.3/files';

/**
 * NH-446.3, child lock on nh-446.2: "refuse risky files", step 1. Only plain, simple PDF and Word files save; anything that could hide
 * content is refused. Spec: onboarding-cards/specs/NH-446.md, sections 3, 5 and 10 (AC-3 to AC-5). What must be caught, and what the tests
 * pin beyond the spec: cards/nh-446.3.md. AC-1, AC-2 and AC-6 are in nh-446.spec.ts, on the plain files of this step.
 *
 * Same set-up as nh-446.2.spec.ts: each call runs the real candidateCv handler once in a fresh Node process against NH-321's fake AWS, once
 * at 1280, before merge. One test per rule, so a failure names its rule. Every person, company, file and address is invented, and every test
 * file is made byte by byte in support/nh-446.3/. PDFs saved from Word (AC-7) are step 2's: no file here has that exact ending.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const NOT_A_CV = { error: 'Bad request', code: 'NOT_A_CV_FILE' };
/** The two bars of nh-446.1 and nh-446.2: how long one save may take, from the start of the Node process to its answer, and the heap it gets. */
const QUICK_MS = 10_000;
const HEAP_MB = 96;
const nameFor = (type: string) => (type === PDF ? 'Ayanda Zulu CV.pdf' : 'Ayanda Zulu CV.docx');
const reads = (r: Run) => s3Of(r).filter((c) => c.op === 'GetObject');

const k0 = keyOf(A, K.main, 40);
const k = keyOf(A, K.main, 41);
const saved = cvRow(A, K.main, k0, 'v-keep');
const kOther = keyOf(A, K.stale, 42);
const kB = keyOf(B, K.b, 43);
/** As nh-446.spec.ts: a saved CV under k0, another candidate's and company B's files, and the upload k with an older version under it. */
const start = (bytes: Buffer, type: string) =>
  world([obj(k0, 'v-keep', cvDoc()), obj(kOther, 'v-other', cvDoc()), obj(kB, 'v-b', cvDoc()), obj(k, 'v-bad-older', type === PDF ? cvDoc() : docxOf(), type), obj(k, 'v-bad', bytes, type)], [saved]);
const body = (type: string) => ({ key: k, file_name: nameFor(type) });
const left = (r: Run) => everything(r).map((o) => `${o.Key === k0 ? 'saved' : o.Key === k ? 'upload' : o.Key === kOther ? 'other' : o.Key === kB ? 'b' : o.Key}@${o.VersionId}`).sort();
const oneWholeRead = (what: string, r: Run, size: number) =>
  expect.soft(reads(r).map((c) => [c.key, c.versionId, c.range]), `${what}: exactly one read, of the checked version, bytes=0-${size - 1}`).toEqual([[k, 'v-bad', `bytes=0-${size - 1}`]]);
const quiet = (what: string, r: Run) => expect.soft(leaks(r), `${what}: no log line holds a name, id, key, link, email, phone or error text`).toEqual([]);

/** As nh-446's refused(): 400 NOT_A_CV_FILE, only the checked version deleted, the row unchanged, no write, one whole read, one CV_REFUSED. */
function refused(what: string, bytes: Buffer, type: string) {
  const r = call('r1', 'save', K.main, body(type), start(bytes, type));
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(statusOf(r), `${what}: 400 (${say(r)})`).toBe(400);
  expect.soft(bodyOf(r), `${what}: the answer`).toEqual(NOT_A_CV);
  expect.soft(deletedOf(r), `${what}: exactly the checked version is deleted`).toEqual([`${k}@v-bad`]);
  expect.soft(left(r), `${what}: the older version of the upload, the saved CV and everybody else's files stay`).toEqual(['b@v-b', 'other@v-other', 'saved@v-keep', 'upload@v-bad-older']);
  expect.soft(cvOf(r.tables, K.main), `${what}: the CV row is unchanged`).toEqual(plain(saved));
  expect.soft(writesOf(r).map((c) => c.op), `${what}: no table write`).toEqual([]);
  oneWholeRead(what, r, bytes.length);
  expect.soft(outcomes(r).map((o) => o['message']), `${what}: one CV_REFUSED line`).toEqual(['CV_REFUSED']);
  quiet(what, r);
}
/** As nh-446's kept(): 200, the row names the upload, one whole read. */
function kept(what: string, bytes: Buffer, type: string) {
  const r = call('r1', 'save', K.main, body(type), start(bytes, type));
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(statusOf(r), `${what}: 200 (${say(r)})`).toBe(200);
  expect.soft([cvOf(r.tables, K.main)?.['key'], cvOf(r.tables, K.main)?.['version_id'], cvOf(r.tables, K.main)?.['size']], `${what}: the row names the upload`).toEqual([k, 'v-bad', bytes.length]);
  oneWholeRead(what, r, bytes.length);
  quiet(what, r);
}
/** As nh-446.1 (D-446.1.4): the save answers, 200 or 400 NOT_A_CV_FILE, without crashing, in one whole read, under both bars. */
function answered(what: string, bytes: Buffer, type: string, status?: number) {
  const t = timedCall('r1', 'save', K.main, body(type), start(bytes, type), { heapMb: HEAP_MB });
  expect.soft(t.thrown, `${what}: the process ran to its answer (no crash, no out of memory, not stopped by the 90-second runner)`).toBeUndefined();
  expect.soft(t.ms, `${what}: answered in under ${QUICK_MS / 1000} seconds (took ${t.ms} ms)`).toBeLessThan(QUICK_MS);
  if (!t.run) return;
  const r = t.run;
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(status ? [status] : [200, 400], `${what}: ${status ?? '200 or 400'} (${say(r)})`).toContain(statusOf(r));
  if (statusOf(r) === 400) {
    expect.soft(bodyOf(r), `${what}: a refusal is NOT_A_CV_FILE`).toEqual(NOT_A_CV);
    expect.soft(deletedOf(r), `${what}: a refusal deletes exactly the checked version`).toEqual([`${k}@v-bad`]);
  }
  oneWholeRead(what, r, bytes.length);
  quiet(what, r);
}

test.describe('NH-446.3 · PDF: refused, one test per rule', () => {
  test('AC-3 P1 · the start: version 1.0 to 1.7 at byte 0, then at most one short comment line of high bytes: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P1']!) refused(what, make(), PDF); });
  test('AC-3 P2 · objects back to back, each header in its one spelling, each number once: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P2']!) refused(what, make(), PDF); });
  test('AC-3 P3 · values: name keys, no key twice, plain numbers, one spelling of a reference, at most 50 levels: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P3']!) refused(what, make(), PDF); });
  test('AC-3 P4 · a letter or digit written as a code in a name: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P4']!) refused(what, make(), PDF); });
  test('AC-3 P5 · stream data has one end, whichever way it is found: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P5']!) refused(what, make(), PDF); });
  test('AC-3 P6 · stream filters: none, Flate or photo, one, written directly; no outside data and no /First: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P6']!) refused(what, make(), PDF); });
  test('AC-3 P7 · no packed objects and no packed table: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P7']!) refused(what, make(), PDF); });
  test('AC-3 P8 · one table that matches every object: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P8']!) refused(what, make(), PDF); });
  test('AC-3 P9 · one trailer, one ending, nothing after it: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P9']!) refused(what, make(), PDF); });
  test('AC-3 P10 · words that could start an object or a table, in stream data and in text: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P10']!) refused(what, make(), PDF); });
  test('AC-3 P11 · active content names outside stream data: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of PDF_REFUSED['P11']!) refused(what, make(), PDF); });
});

test.describe('NH-446.3 · PDF: saved, and quick', () => {
  test('AC-3b · Plain PDFs save: the shapes of LibreOffice, Google Docs, Chrome, Mac and Print to PDF, bookmarks, web links, a form with no scripts, a 4 MB photo, everyday words', () => { once(); minutes(4); for (const [what, make] of PDF_SAVED) kept(what, make(), PDF); });
  test('AC-5 PDF · Files near 5 MB made to be slow or heavy are answered in under 10 seconds with the heap capped at 96 MB; 40,000 small objects save', () => { once(); minutes(15); for (const [i, [what, make]] of SLOW_PDF_3.entries()) answered(what, make(), PDF, i === 0 ? 200 : undefined); });
});

test.describe('NH-446.3 · Word: refused, one test per rule', () => {
  test('AC-4 W-a · the zip: parts back to back, local headers that agree, no Zip64, no second name: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-a']!) refused(what, make(), DOCX); });
  test('AC-4 W-b · part names that are not on the list: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-b']!) refused(what, make(), DOCX); });
  test('AC-4 W-c · content types: each part its one exact type: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-c']!) refused(what, make(), DOCX); });
  test('AC-4 W-d · links: known kinds, each to its own kind of part, outside only for plain web, mail and phone links: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-d']!) refused(what, make(), DOCX); });
  test('AC-4 W-e · plain UTF-8 XML: no comment, DOCTYPE, CDATA or instruction, no letter or digit as a code: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-e']!) refused(what, make(), DOCX); });
  test('AC-4 W-f · two attributes with one local name on one tag: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-f']!) refused(what, make(), DOCX); });
  test('AC-4 W-g · the w prefix and the Word namespaces belong only to each other: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-g']!) refused(what, make(), DOCX); });
  test('AC-4 W-h codes · field codes: only plain PAGE, NUMPAGES and HYPERLINK, whole code matched: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-h codes']!) refused(what, make(), DOCX); });
  test('AC-4 W-h pieces · fields in pieces: the pieces joined, nothing else in the code part, no field in a field: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-h pieces']!) refused(what, make(), DOCX); });
  test('AC-4 W-h simple · w:fldSimple: the same list, no missing instr, no field in or around it: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-h simple']!) refused(what, make(), DOCX); });
  test('AC-4 W-i · elements and attributes that name something outside: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-i']!) refused(what, make(), DOCX); });
  test('AC-4 W-j · size: each part exactly its declared size, all XML at most 16 MB: refused as NOT_A_CV_FILE', () => { once(); minutes(5); for (const [what, make] of WORD_REFUSED['W-j']!) refused(what, make(), DOCX); });
});

test.describe('NH-446.3 · Word: saved, and quick', () => {
  test('AC-4b · Ordinary Word files save: links, page numbers in each form, header, footer, footnotes, theme, photo, customXml, DDE as plain words', () => { once(); minutes(4); for (const [what, make] of WORD_SAVED) kept(what, make(), DOCX); });
  test('AC-5 Word · Files made to be slow or heavy are answered in under 10 seconds with the heap capped at 96 MB; 16,000,000 bytes of ordinary paragraphs save', () => { once(); minutes(15); for (const [i, [what, make]] of SLOW_WORD_3.entries()) answered(what, make(), DOCX, i === 0 ? 200 : undefined); });
});
