import { ON_DEV, expect, test } from './support/fixtures';
import { A, B, DOCX, K, bodyOf, cvOf, cvRow, deletedOf, everything, keyOf, obj, plain, s3Of, say, statusOf, writesOf, type Run } from './support/nh-321/world';
import { leaks, outcomes, world } from './support/nh-442/world';
import { cvDoc, docxOf } from './support/nh-446/files';
import { timedCall } from './support/nh-446.1/world';
import { ANY_CODE, HEAVY_ELSEWHERE, HEAVY_TAGS, HEAVY_VALUES, LARGE_TAGS_SAVED, LONG_CODES, LONG_VALUES_SAVED, PICTURES_SAVED, WEB_PICTURES } from './support/nh-446.5/files';

/**
 * NH-446.5, child lock on nh-446.3: three faults the build review of PR 894 found in the Word check (B-1, B-2, S-1). Spec:
 * onboarding-cards/specs/NH-446.md, section 5 (W-d, W-e, W-g, W-h, W-j) and AC-5. What must be caught, and what the tests pin beyond the
 * spec: cards/nh-446.5.md.
 *
 * Same set-up as nh-446.3.spec.ts (which is not changed): each call runs the real candidateCv handler once in a fresh Node process against
 * NH-321's fake AWS, once at 1280, before merge. Every call here, saved or refused, runs under the two bars of nh-446.1. Each test holds
 * files that must be refused; where a rule could be made too strict it also holds files that must save. Everything in the files is invented.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const NOT_A_CV = { error: 'Bad request', code: 'NOT_A_CV_FILE' };
/** The two bars of nh-446.1 and nh-446.2: how long one save may take, from the start of the Node process to its answer, and the heap it gets. */
const QUICK_MS = 10_000;
const HEAP_MB = 96;
const reads = (r: Run) => s3Of(r).filter((c) => c.op === 'GetObject');

const k0 = keyOf(A, K.main, 40);
const k = keyOf(A, K.main, 41);
const saved = cvRow(A, K.main, k0, 'v-keep');
const kOther = keyOf(A, K.stale, 42);
const kB = keyOf(B, K.b, 43);
/** As nh-446.spec.ts: a saved CV under k0, another candidate's and company B's files, and the upload k with an older version under it. */
const start = (bytes: Buffer) =>
  world([obj(k0, 'v-keep', cvDoc()), obj(kOther, 'v-other', cvDoc()), obj(kB, 'v-b', cvDoc()), obj(k, 'v-bad-older', docxOf(), DOCX), obj(k, 'v-bad', bytes, DOCX)], [saved]);
const body = { key: k, file_name: 'Ayanda Zulu CV.docx' };
const left = (r: Run) => everything(r).map((o) => `${o.Key === k0 ? 'saved' : o.Key === k ? 'upload' : o.Key === kOther ? 'other' : o.Key === kB ? 'b' : o.Key}@${o.VersionId}`).sort();
const oneWholeRead = (what: string, r: Run, size: number) =>
  expect.soft(reads(r).map((c) => [c.key, c.versionId, c.range]), `${what}: exactly one read, of the checked version, bytes=0-${size - 1}`).toEqual([[k, 'v-bad', `bytes=0-${size - 1}`]]);
const quiet = (what: string, r: Run) => expect.soft(leaks(r), `${what}: no log line holds a name, id, key, link, email, phone or error text`).toEqual([]);


/** One save under both bars: it must come to an answer, not crash, in one whole read, with nothing personal in a log line. */
function saveOf(what: string, bytes: Buffer): Run | undefined {
  const t = timedCall('r1', 'save', K.main, body, start(bytes), { heapMb: HEAP_MB });
  expect.soft(t.thrown, `${what}: the process ran to its answer (no crash, no out of memory, not stopped by the 90-second runner)`).toBeUndefined();
  expect.soft(t.ms, `${what}: answered in under ${QUICK_MS / 1000} seconds (took ${t.ms} ms)`).toBeLessThan(QUICK_MS);
  if (!t.run) return undefined;
  expect.soft(t.run.error, `${what}: the handler did not throw (${t.run.error?.message})`).toBeUndefined();
  oneWholeRead(what, t.run, bytes.length);
  quiet(what, t.run);
  return t.run;
}
/** As nh-446's refused(): 400 NOT_A_CV_FILE, only the checked version deleted, the row unchanged, no write, one CV_REFUSED. */
function isRefused(what: string, r: Run) {
  expect.soft(statusOf(r), `${what}: 400 (${say(r)})`).toBe(400);
  expect.soft(bodyOf(r), `${what}: the answer`).toEqual(NOT_A_CV);
  expect.soft(deletedOf(r), `${what}: exactly the checked version is deleted`).toEqual([`${k}@v-bad`]);
  expect.soft(left(r), `${what}: the older version of the upload, the saved CV and everybody else's files stay`).toEqual(['b@v-b', 'other@v-other', 'saved@v-keep', 'upload@v-bad-older']);
  expect.soft(cvOf(r.tables, K.main), `${what}: the CV row is unchanged`).toEqual(plain(saved));
  expect.soft(writesOf(r).map((c) => c.op), `${what}: no table write`).toEqual([]);
  expect.soft(outcomes(r).map((o) => o['message']), `${what}: one CV_REFUSED line`).toEqual(['CV_REFUSED']);
}
/** As nh-446's kept(): 200, and the row names the upload. */
function isKept(what: string, r: Run, size: number) {
  expect.soft(statusOf(r), `${what}: 200 (${say(r)})`).toBe(200);
  const row = cvOf(r.tables, K.main);
  expect.soft([row?.['key'], row?.['version_id'], row?.['size']], `${what}: the row names the upload`).toEqual([k, 'v-bad', size]);
}
const refused = (what: string, bytes: Buffer) => { const r = saveOf(what, bytes); if (r) isRefused(what, r); };
const kept = (what: string, bytes: Buffer) => { const r = saveOf(what, bytes); if (r) isKept(what, r, bytes.length); };
/** Saved or refused are both right, but whole: never something in between. */
const answered = (what: string, bytes: Buffer) => { const r = saveOf(what, bytes); if (r) { if (statusOf(r) === 200) isKept(what, r, bytes.length); else isRefused(what, r); } };

test.describe('NH-446.5 · Word: the build review of PR 894', () => {
  test('AC-4 W-g B-1 · a DDEAUTO field under another prefix, the Word namespace written with a code of 8, 9, 10, 20 or 40 digits: refused as NOT_A_CV_FILE', () => {
    once(); minutes(5);
    for (const [what, make] of LONG_CODES) refused(what, make());
  });
  test('AC-4 W-g B-1 · any & in an xmlns value of a part under word/: refused as NOT_A_CV_FILE', () => {
    once(); minutes(5);
    for (const [what, make] of ANY_CODE) refused(what, make());
  });
  test('AC-5 W-j B-2 tags · one tag with 2,000,000 attributes, or with 1,450,000 namespaces, is refused in under 10 seconds with the heap capped at 96 MB; a tag with 100 saves', () => {
    once(); minutes(5);
    for (const [what, make] of HEAVY_TAGS) refused(what, make());
    for (const [what, make] of LARGE_TAGS_SAVED) kept(what, make());
  });
  test('AC-5 W-j B-2 values · 15.5 MB of &lt; in one xmlns value, one field code or one picture\'s Id is refused in under 10 seconds with the heap capped at 96 MB; a field code or web address of 5,000 characters saves', () => {
    once(); minutes(5);
    for (const [what, make] of HEAVY_VALUES) refused(what, make());
    for (const [what, make] of LONG_VALUES_SAVED) kept(what, make());
  });
  test('AC-5 W-j B-2 other parts · the same in the links, the content types and customXml is answered in under 10 seconds with the heap capped at 96 MB', () => {
    once(); minutes(5);
    for (const [what, make] of HEAVY_ELSEWHERE) answered(what, make());
  });
  test('AC-4 W-d S-1 · a picture from the web whose link is called hyperlink, under any prefix, on any tag, in any part, its Id written with codes or not: refused as NOT_A_CV_FILE; pictures in the file, web links and a picture that opens a web page save', () => {
    once(); minutes(5);
    for (const [what, make] of WEB_PICTURES) refused(what, make());
    for (const [what, make] of PICTURES_SAVED) kept(what, make());
  });
});
