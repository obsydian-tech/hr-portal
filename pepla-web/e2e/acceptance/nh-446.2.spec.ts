import { ON_DEV, expect, test } from './support/fixtures';
import { A, B, K, PDF, bodyOf, cvOf, cvRow, deletedOf, everything, keyOf, obj, plain, s3Of, say, statusOf, writesOf, type Run } from './support/nh-321/world';
import { leaks, outcomes, world } from './support/nh-442/world';
import { cvDoc, docxOf } from './support/nh-446/files';
import { call } from './support/nh-446/world';
import { BAD_PDF_2, GOOD_PDF_2, SLOW_PDF_2 } from './support/nh-446.2/files';
import { timedCall } from './support/nh-446.1/world';

/**
 * NH-446.2, child lock on nh-446.1: the NH-446 security recheck and build recheck of PR 894 at 68a2806 ("Recheck" sections of
 * onboarding-cards/nh-446/NH-446-security-review.md and NH-446-build-review.md). Spec: onboarding-cards/specs/NH-446.md, section
 * "NH-446.2". What the tests pin beyond the spec: cards/nh-446.2.md.
 *
 * Same set-up as nh-446.1.spec.ts (which is not changed): each call runs the real candidateCv handler once in a fresh Node process
 * against NH-321's fake AWS, once at 1280, before merge. The 5 MB files are timed. Every person, company, file and address is invented,
 * and every test file is made byte by byte in support/nh-446.2/files.ts.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const NOT_A_CV = { error: 'Bad request', code: 'NOT_A_CV_FILE' };
/** How long one save may take, start of the Node process to its answer, on the 5 MB files: a third of the function's 30-second limit. */
const QUICK_MS = 10_000;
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
/** As nh-446.1 (D-446.1.4): the save answers, 200 or 400 NOT_A_CV_FILE, without crashing, in one whole read (and quickly, when timed). */
function answered(what: string, bytes: Buffer, type: string, o: { quick?: boolean }) {
  const t = timedCall('r1', 'save', K.main, body(type), start(bytes, type));
  expect.soft(t.thrown, `${what}: the process ran to its answer (no crash, no out of memory, not stopped by the 90-second runner)`).toBeUndefined();
  if (o.quick) expect.soft(t.ms, `${what}: answered in under ${QUICK_MS / 1000} seconds (took ${t.ms} ms)`).toBeLessThan(QUICK_MS);
  if (!t.run) return;
  const r = t.run;
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft([200, 400], `${what}: 200 or 400 (${say(r)})`).toContain(statusOf(r));
  if (statusOf(r) === 400) {
    expect.soft(bodyOf(r), `${what}: a refusal is NOT_A_CV_FILE`).toEqual(NOT_A_CV);
    expect.soft(deletedOf(r), `${what}: a refusal deletes exactly the checked version`).toEqual([`${k}@v-bad`]);
  }
  oneWholeRead(what, r, bytes.length);
  quiet(what, r);
}

test.describe('NH-446.2 · PDF: hidden objects read by their obj word, object streams inside object streams, 5 MB files', () => {
  test('AC-3 PDFs with a hidden object whose header pdf.js reads (5 - obj, 5 + obj, 5 0obj, 5-0 0 obj, 5 0- obj and fresh spellings: two signs, a bare dot, a dot before obj, a leading zero, a comment line before obj), and object streams packed inside object streams, are refused as NOT_A_CV_FILE', () => {
    once(); minutes(4);
    for (const [what, make] of BAD_PDF_2) refused(what, make(), PDF);
  });
  test('AC-3 Ordinary PDFs still save: obj inside ordinary words in stream data, a comment line before a line of words, names that only start with First in the object stream', () => {
    once(); minutes(2);
    for (const [what, make] of GOOD_PDF_2) kept(what, make(), PDF);
  });
  test('AC-3 Files near the 5 MB limit made of the hang shapes (1 % on one line, 1 and % on alternate lines, in stream data and between objects; 1 1, word and obj lines, digits) are answered in under 10 seconds each', () => {
    once(); minutes(15);
    for (const [what, make] of SLOW_PDF_2) answered(what, make(), PDF, { quick: true });
  });
});
