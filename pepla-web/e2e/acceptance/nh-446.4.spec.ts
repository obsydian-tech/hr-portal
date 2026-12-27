import { ON_DEV, expect, test } from './support/fixtures';
import { A, B, K, PDF, bodyOf, cvOf, cvRow, deletedOf, everything, keyOf, obj, plain, s3Of, say, statusOf, writesOf, type Run } from './support/nh-321/world';
import { leaks, outcomes, world } from './support/nh-442/world';
import { cvDoc } from './support/nh-446/files';
import { BLOCK_LIST, BLOCK_OUTSIDE, BLOCK_TYPES, BLOCK_VALUES, ENDING_KEYS, ENDING_PLACES, ENDING_SHAPE, PLAIN_RULES, SLOW, TABLE_KEYS, TABLE_ROWS, WORD_SAVED, type File } from './support/nh-446.4/files';
import { barredCall } from './support/nh-446.4/world';

/**
 * NH-446.4, child lock on nh-446.6: step 2 of "refuse risky files", AC-7. PDFs saved from Word or Excel save, by one exact exception for the
 * ending they always have; everything else about them is still refused. Spec: onboarding-cards/specs/NH-446.md, section 4 (D-446.12). What must
 * be caught, and what the tests pin beyond the spec: cards/nh-446.4.md.
 *
 * Same set-up as nh-446.6.spec.ts (which is not changed): each call runs the real candidateCv handler once in a fresh Node process against
 * NH-321's fake AWS, once at 1280, before merge, under the two bars of nh-446.1 and one more, the memory it may use in all. Every refused file is Word's own shape with one thing
 * changed, so each test first saves the unchanged file: a check that refuses every Word file fails them all. Everything in the files is invented.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const NOT_A_CV = { error: 'Bad request', code: 'NOT_A_CV_FILE' };
/** The two bars of nh-446.1 and nh-446.2: how long one save may take, from the start of the Node process to its answer, and the heap it gets. */
const QUICK_MS = 10_000;
const HEAP_MB = 96;
/** The bar of this card: memory in all, zlib's included, which the heap bar does not count. Set above what a good check needs (see the card). */
const MEMORY_MB = 512;
const reads = (r: Run) => s3Of(r).filter((c) => c.op === 'GetObject');

const k0 = keyOf(A, K.main, 40);
const k = keyOf(A, K.main, 41);
const saved = cvRow(A, K.main, k0, 'v-keep');
const kOther = keyOf(A, K.stale, 42);
const kB = keyOf(B, K.b, 43);
/** As nh-446.spec.ts: a saved CV under k0, another candidate's and company B's files, and the upload k with an older version under it. */
const start = (bytes: Buffer, type: string) =>
  world([obj(k0, 'v-keep', cvDoc()), obj(kOther, 'v-other', cvDoc()), obj(kB, 'v-b', cvDoc()), obj(k, 'v-bad-older', cvDoc(), type), obj(k, 'v-bad', bytes, type)], [saved]);
const body = () => ({ key: k, file_name: 'Ayanda Zulu CV.pdf' });
const left = (r: Run) => everything(r).map((o) => `${o.Key === k0 ? 'saved' : o.Key === k ? 'upload' : o.Key === kOther ? 'other' : o.Key === kB ? 'b' : o.Key}@${o.VersionId}`).sort();
const oneWholeRead = (what: string, r: Run, size: number) =>
  expect.soft(reads(r).map((c) => [c.key, c.versionId, c.range]), `${what}: exactly one read, of the checked version, bytes=0-${size - 1}`).toEqual([[k, 'v-bad', `bytes=0-${size - 1}`]]);
const quiet = (what: string, r: Run) => expect.soft(leaks(r), `${what}: no log line holds a name, id, key, link, email, phone or error text`).toEqual([]);

/** One save under all three bars: it must come to an answer, not crash, in one whole read, with nothing personal in a log line. */
function saveOf(what: string, bytes: Buffer, type: string): Run | undefined {
  const t = barredCall('r1', 'save', K.main, body(), start(bytes, type), { heapMb: HEAP_MB, memoryMb: MEMORY_MB });
  expect.soft(t.thrown, `${what}: the process ran to its answer (no crash, no out of memory, at most ${MEMORY_MB} MB in all, not stopped by the 90-second runner)`).toBeUndefined();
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
/** The files a list of bad ones is made from: they must save, or the refusals prove nothing. */
const kept = (files: File[]) => { for (const [what, make] of files) { const bytes = make(); const r = saveOf(what, bytes, PDF); if (r) isKept(what, r, bytes.length); } };
const PLAIN = WORD_SAVED[0]!;
const named = (start: string): File => { const f = WORD_SAVED.find(([what]) => what.startsWith(start)); if (!f) throw new Error(`no file "${start}"`); return f; };
const refused = (files: File[], ...from: File[]) => { kept([PLAIN, ...from]); for (const [what, make] of files) { const r = saveOf(what, make(), PDF); if (r) isRefused(what, r); } };
/** As nh-446.1 (D-446.1.4): an answer under all three bars, 200 or a refusal that is the usual one. */
const answered = (files: File[]) => { for (const [what, make] of files) { const r = saveOf(what, make(), PDF); if (!r) continue; expect.soft([200, 400], `${what}: 200 or 400 (${say(r)})`).toContain(statusOf(r)); if (statusOf(r) !== 200) isRefused(what, r); } };

test.describe('NH-446.4 · PDFs saved from Word', () => {
  test('AC-7 saved · A PDF in the exact shape of Word or Excel saves: one block or many, everyday words, up to 4 MB of packed labels', () => { once(); minutes(5); kept(WORD_SAVED); });
  test('AC-7 rule 1 keys · the second trailer has only its six keys, the first four the same as in the first trailer: anything else is refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(ENDING_KEYS, named('an extra catalog')); });
  test('AC-7 rule 1 places · /Prev, /XRefStm and both startxref name the exact places: anything else is refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(ENDING_PLACES); });
  test('AC-7 rule 1 shape · the second table is empty, nothing stands between the parts or after the last %%EOF: anything else is refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(ENDING_SHAPE); });
  test('AC-7 rule 2 · the packed blocks: only their five keys, one Flate filter, unpacked completely, at most 4 MB in all, the only objects the first table leaves out: anything else is refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(BLOCK_OUTSIDE, named('two blocks')); });
  test('AC-7 rule 3 list · the numbers and places in a block match its values, back to back, each object packed once: anything else is refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(BLOCK_LIST, named('two blocks')); });
  test('AC-7 rule 3 values · scripts, streams, hiding words and unclear values in a block: refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(BLOCK_VALUES, named('two blocks'), named('lists 50')); });
  test('AC-7 rule 3 labels · a block holds nothing typed but accessibility labels, at any depth: anything else is refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(BLOCK_TYPES); });
  test('AC-7 rule 4 keys · the packed table: one, with only its nine keys, /W [1 4 2], the same /Root, /Info and /ID, a right /Prev: anything else is refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(TABLE_KEYS, named('an extra catalog'), named('the packed table names')); });
  test('AC-7 rule 4 rows · every row of the packed table is where the object really is, and no block or packed object lacks one: anything else is refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(TABLE_ROWS, named('two blocks')); });
  test('AC-7 section 3 · the plain rules still hold for the first part of a Word file: refused as NOT_A_CV_FILE', () => { once(); minutes(5); refused(PLAIN_RULES); });
  test('AC-7 AC-5 · Word-shaped files made to be slow or heavy are answered in under 10 seconds with the heap capped at 96 MB and at most 512 MB in all; 30,000 labels save', () => { once(); minutes(5); kept([SLOW[0]!]); answered(SLOW.slice(1)); });
});
