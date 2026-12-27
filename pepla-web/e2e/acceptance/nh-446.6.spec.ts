import { ON_DEV, expect, test } from './support/fixtures';
import { A, B, DOCX, K, PDF, bodyOf, cvOf, cvRow, deletedOf, everything, keyOf, obj, plain, s3Of, say, statusOf, writesOf, type Run } from './support/nh-321/world';
import { leaks, outcomes, world } from './support/nh-442/world';
import { cvDoc, docxOf } from './support/nh-446/files';
import { timedCall } from './support/nh-446.1/world';
import { EVERY_TRAILER, FAR_TRAILER, HIDDEN_ENDING, NO_VIDEO_ELSEWHERE_SAVED, NO_VIDEO_SAVED, TRAILER_DATA_SAVED, TRAILER_IN_DATA, TRAILER_IN_TEXT, TRAILER_TEXT_SAVED, VIDEO_ELSEWHERE, VIDEO_IN_BODY, type File } from './support/nh-446.6/files';

/**
 * NH-446.6, child lock on nh-446.5: two faults the security review of PR 894 found in the CV content check (S-1 in PDFs, S-2 in Word files).
 * Spec: onboarding-cards/specs/NH-446.md, section 3 (P10) and section 5 (W-i). What must be caught, and what the tests pin beyond the spec:
 * cards/nh-446.6.md.
 *
 * Same set-up as nh-446.5.spec.ts (which is not changed): each call runs the real candidateCv handler once in a fresh Node process against
 * NH-321's fake AWS, once at 1280, before merge. Every call here, saved or refused, runs under the two bars of nh-446.1. Each test holds
 * files that must be refused, and where a rule could be made too strict also files that must save. Everything in the files is invented.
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
const start = (bytes: Buffer, type: string) =>
  world([obj(k0, 'v-keep', cvDoc()), obj(kOther, 'v-other', cvDoc()), obj(kB, 'v-b', cvDoc()), obj(k, 'v-bad-older', type === PDF ? cvDoc() : docxOf(), type), obj(k, 'v-bad', bytes, type)], [saved]);
const body = (type: string) => ({ key: k, file_name: type === PDF ? 'Ayanda Zulu CV.pdf' : 'Ayanda Zulu CV.docx' });
const left = (r: Run) => everything(r).map((o) => `${o.Key === k0 ? 'saved' : o.Key === k ? 'upload' : o.Key === kOther ? 'other' : o.Key === kB ? 'b' : o.Key}@${o.VersionId}`).sort();
const oneWholeRead = (what: string, r: Run, size: number) =>
  expect.soft(reads(r).map((c) => [c.key, c.versionId, c.range]), `${what}: exactly one read, of the checked version, bytes=0-${size - 1}`).toEqual([[k, 'v-bad', `bytes=0-${size - 1}`]]);
const quiet = (what: string, r: Run) => expect.soft(leaks(r), `${what}: no log line holds a name, id, key, link, email, phone or error text`).toEqual([]);

/** One save under both bars: it must come to an answer, not crash, in one whole read, with nothing personal in a log line. */
function saveOf(what: string, bytes: Buffer, type: string): Run | undefined {
  const t = timedCall('r1', 'save', K.main, body(type), start(bytes, type), { heapMb: HEAP_MB });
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
const refused = (type: string, files: File[]) => { for (const [what, make] of files) { const r = saveOf(what, make(), type); if (r) isRefused(what, r); } };
const kept = (type: string, files: File[]) => { for (const [what, make] of files) { const bytes = make(); const r = saveOf(what, bytes, type); if (r) isKept(what, r, bytes.length); } };

test.describe('NH-446.6 · the security review of PR 894', () => {
  test('AC-3 P10 S-1 stream data · trailer, then a form feed or a NUL (alone, or with other white space), then < or %: refused as NOT_A_CV_FILE; before a word, or at the end, it saves', () => {
    once(); minutes(5);
    refused(PDF, TRAILER_IN_DATA);
    kept(PDF, TRAILER_DATA_SAVED);
  });
  test('AC-3 P10 S-1 text · the same in text: refused as NOT_A_CV_FILE; before a word, or at the end, it saves', () => {
    once(); minutes(5);
    refused(PDF, TRAILER_IN_TEXT);
    kept(PDF, TRAILER_TEXT_SAVED);
  });
  test('AC-3 P10 S-1 every trailer · the first or the last of several, white space of any length, and a hidden ending that a repairing reader follows: refused as NOT_A_CV_FILE', () => {
    once(); minutes(5);
    refused(PDF, [...HIDDEN_ENDING, ...EVERY_TRAILER, ...FAR_TRAILER]);
  });
  test('AC-4 W-i S-2 body · Word\'s online video tag (webVideoPr), under any prefix or none: refused as NOT_A_CV_FILE; ordinary pictures and the word webVideoPr save', () => {
    once(); minutes(5);
    refused(DOCX, VIDEO_IN_BODY);
    kept(DOCX, NO_VIDEO_SAVED);
  });
  test('AC-4 W-i S-2 other parts · the same tag in a header, a footer, a footnote, an endnote or a comment: refused as NOT_A_CV_FILE; pictures and the word save there', () => {
    once(); minutes(5);
    refused(DOCX, VIDEO_ELSEWHERE);
    kept(DOCX, NO_VIDEO_ELSEWHERE_SAVED);
  });
});
