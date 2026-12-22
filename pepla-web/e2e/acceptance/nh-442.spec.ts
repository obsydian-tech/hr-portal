import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { A, B, DOCX, K, PDF, R, REPO, STATE, bodyOf, cvOf, cvPrefixOf, cvRow, deletedOf, everything, folderOf, keyOf, logLines, obj, plain, s3Of, say, signsOf, stateRow, statusOf, versions, writesOf, type Obj, type RouteName, type Run, type Who } from './support/nh-321/world';
import { BAD_PDF, BAD_WORD, GOOD_PDF, GOOD_WORD, LONG, cvPdf, word } from './support/nh-442/files';
import { DUE, FAULT_NAME, FAULT_TEXT, NEXT_DAY, after, call, late, leaks, outcomes, outcomesNamed, removal, removalLog, removeNow, runJob, tombstones, world, type Faults, type Throw } from './support/nh-442/world';

/**
 * NH-442, lock nh-442: what NH-321 step A left over. Spec: onboarding-cards/specs/NH-442.md (AC-1 to AC-6; spec check fixes C-1 to C-4 in it).
 * What the tests pin beyond the spec's words: cards/nh-442.md (T-442.x).
 *
 * Each call runs the real handler (candidateCv or recruitmentPrivacy) once in a fresh Node process against NH-321's fake AWS, with aimed
 * faults laid over it (support/nh-442/faults.mjs). They run once, at 1280, before merge. AC-5 @pepla-dev is the one dev test. AC-6 (older
 * things hold) has no test of its own: the older locked suites are that proof. Every person, file and address is invented test data.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const answer = (what: string, r: Run, status: number, body?: unknown) => {
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(statusOf(r), `${what}: ${status} (${say(r)})`).toBe(status);
  if (body !== undefined) expect.soft(bodyOf(r), `${what}: the answer`).toEqual(body);
};
const quiet = (what: string, r: Run) => expect.soft(leaks(r), `${what}: no log line holds a name, id, key, link, email, phone or error text`).toEqual([]);
const reads = (r: Run) => s3Of(r).filter((c) => c.op === 'GetObject');
const FILE_NAME = { error: 'Bad request', code: 'INVALID_FIELD', field: 'file_name' };
const NOT_A_CV = { error: 'Bad request', code: 'NOT_A_CV_FILE' };
const path = (route: RouteName) => `${R[route].method} ${R[route].route}`;
const nameFor = (type: string) => (type === PDF ? 'Ayanda Zulu CV.pdf' : 'Ayanda Zulu CV.docx');

/** Every read is of the HeadObject version and inside the first 8 KB or the last 64 KB; never more than two. */
function twoReadsAtMost(what: string, r: Run, key: string, version: string, size: number) {
  const g = reads(r);
  expect.soft(g.length >= 1 && g.length <= 2, `${what}: one or two byte reads, never more (${g.length})`).toBe(true);
  const inside = (range: unknown) => {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range ?? ''));
    if (!m) return false;
    if (m[1] === '') return Number(m[2]) <= 64 * 1024;
    const [from, to] = [Number(m[1]), m[2] === '' ? size - 1 : Number(m[2])];
    return (from === 0 && to < 8 * 1024) || from >= size - 64 * 1024;
  };
  expect.soft(g.every((c) => c.key === key && c.versionId === version && inside(c.range)), `${what}: each read is of the checked version, in the first 8 KB or the last 64 KB (${JSON.stringify(g.map((c) => [c.versionId, c.range]))})`).toBe(true);
}

// ================================================================================================ AC-1 the second sweep

test.describe('NH-442 · The second removal sweep adds up', () => {
  const OFFER_LETTERS = 3; // REC-08's world: the due offer's three letter versions
  /** What holds whether or not the second sweep fails: the job finishes this candidate and touches nobody else. */
  function finished(what: string, r: Run, stay: Obj[]) {
    expect.soft(r.error, `${what}: did not throw (${r.error?.message})`).toBeUndefined();
    expect.soft(stateRow(r.tables, `CANDIDATE#${DUE}`, 'SAGA'), `${what}: the candidate row is gone`).toBeUndefined();
    expect.soft(stateRow(r.tables, `TENANT#${A}#SNAP`, `CAND#${DUE}`), `${what}: the snapshot row is gone`).toBeUndefined();
    expect.soft(tombstones(r).filter((t) => t['SK'] === DUE).length, `${what}: the tombstone is written`).toBe(1);
    expect.soft(stay.filter((o) => !everything(r).some((x) => x.Key === o.Key && x.VersionId === o.VersionId)).map((o) => o.Key), `${what}: no file of another candidate or company is deleted`).toEqual([]);
    const listed = s3Of(r).filter((c) => c.op === 'ListObjectVersions').map((c) => String(c.prefix));
    expect.soft(stay.filter((o) => listed.some((p) => o.Key.startsWith(p)) || deletedOf(r).some((d) => d.startsWith(`${o.Key}@`))).map((o) => o.Key), `${what}: no list or delete reaches another candidate or company`).toEqual([]);
    quiet(what, r);
  }
  const files = (r: Run) => removalLog(r).map((x) => x['counts']?.['files']);
  const says = (r: Run) => logLines(r).filter((l) => l.includes('Second sweep failed')).length;
  const leftIn = (r: Run) => everything(r, folderOf(A, DUE)).map((o) => o.VersionId).sort();

  test('AC-1 (a, c) The second sweep fails part way: the job still finishes the candidate, says "Second sweep failed", and counts.files is what really went; the next day\'s run deletes what was left and writes no new removal row', () => {
    once(); minutes(4);
    const arriving = [late(61), late(62), late(63)];
    const stuck = arriving[2]!;
    // Pages of two: the second sweep deletes 61 and 62, then meets the fault on 63.
    const ways: [string, Faults][] = [
      ['the delete of one file is refused every time', { refuseDelete: [{ has: stuck.Key }] }],
      ['the delete call itself fails', { throwAt: [{ service: 's3', op: 'DeleteObjects', has: stuck.Key }] }],
      ['the second page of the list fails', { throwAt: [{ service: 's3', op: 'ListObjectVersions', has: arriving[1]!.Key }] }],
    ];
    for (const [what, faults] of ways) {
      const { w, mine, stay } = removal(arriving, { s3PageSize: 2 });
      expect(stateRow(w.tables!, `TENANT#${A}#SNAP`, `CAND#${DUE}`) ?? w.tables![STATE]!.some((x) => x['SK']?.['S'] === `CAND#${DUE}`), 'the world has a snapshot row to begin with').toBeTruthy();
      const r = runJob(w, faults);
      finished(what, r, stay);
      expect.soft(says(r), `${what}: one "Second sweep failed" line`).toBe(1);
      expect.soft(leftIn(r), `${what}: only the file that could not go is left`).toEqual([stuck.VersionId]);
      expect.soft(files(r), `${what}: one removal row, counts.files = the letters, the first sweep's three and the two the second sweep deleted`).toEqual([OFFER_LETTERS + mine.length + 2]);

      const next = runJob(after(r, { s3PageSize: 2 }), {}, NEXT_DAY);
      expect.soft(next.error, `${what}: the next day's run did not throw`).toBeUndefined();
      expect.soft(leftIn(next), `${what}: the next day's run deletes the leftover`).toEqual([]);
      expect.soft(removalLog(next), `${what}: and writes no new removal row`).toEqual(removalLog(r));
      expect.soft(stay.filter((o) => !everything(next).some((x) => x.Key === o.Key && x.VersionId === o.VersionId)).map((o) => o.Key), `${what}: the next day's run leaves everybody else's files`).toEqual([]);
      quiet(`${what}, next day`, next);
    }
    // Nothing at all could go: the count is the first sweep's alone, and the same holds for Remove now.
    const { w, mine, stay } = removal([late(64)]);
    const none = runJob(w, { refuseDelete: [{ has: late(64).Key }] });
    finished('nothing of the second sweep could go', none, stay);
    expect.soft([says(none), ...files(none)], 'nothing of the second sweep could go: said once, first sweep only').toEqual([1, OFFER_LETTERS + mine.length]);
    const again = removal(arriving, { s3PageSize: 2 });
    const now = removeNow(again.w, { refuseDelete: [{ has: stuck.Key }] });
    expect.soft(statusOf(now), `Remove now with the same fault: 200 (${say(now)})`).toBe(200);
    finished('Remove now', now, again.stay);
    expect.soft([says(now), ...files(now)], 'Remove now: said once, the two that went are counted').toEqual([1, OFFER_LETTERS + again.mine.length + 2]);
  });

  test('AC-1 (b, d) One batch where S3 deletes two of three versions and names the third in Errors: the two are counted; with no fault a late file is deleted and counted once, and a delete marker is not counted', () => {
    once(); minutes(3);
    // Three files, then three versions of one file: S3 names the refused one by key and version.
    const three = [late(65), late(66), late(67)];
    const one = [late(68, 'v-late-a'), late(68, 'v-late-b'), late(68, 'v-late-c')];
    const markers = ['v-late-marker'];
    const marked = [late(69), late(69, 'v-late-marker'), late(70)];
    const cases: [string, Obj[], Faults, string[], number][] = [
      ['three files, the middle one refused', three, { refuseDelete: [{ has: three[1]!.Key }] }, ['v-late-66'], 2],
      ['three versions of one file, one refused', one, { refuseDelete: [{ has: one[0]!.Key, versionId: 'v-late-b' }] }, ['v-late-b'], 2],
      ['a file, its delete marker and a refused file', marked, { markers, refuseDelete: [{ has: marked[2]!.Key }] }, ['v-late-70'], 1],
      ['no fault, one late file', [late(71)], {}, [], 1],
      ['no fault, a late file with a delete marker', marked, { markers }, [], 2],
    ];
    for (const [what, arriving, faults, left, counted] of cases) {
      const { w, mine, stay } = removal(arriving);
      const r = runJob(w, faults);
      finished(what, r, stay);
      expect.soft(leftIn(r), `${what}: left behind`).toEqual(left);
      expect.soft(says(r), `${what}: "Second sweep failed" only when it did`).toBe(left.length);
      expect.soft(files(r), `${what}: counts.files is the letters, the first sweep's three and ${counted}`).toEqual([OFFER_LETTERS + mine.length + counted]);
    }
  });
});

// ================================================================================================ AC-2 name against type

test.describe('NH-442 · The file name goes with the file type', () => {
  test('AC-2 Upload link: a name that ends for the other type answers 400 INVALID_FIELD file_name, before the size check and with no S3 call; the ending is read in any case and only at the end', () => {
    once(); minutes(2);
    const link = (file_name: string, content_type: string, file_size = 1200) => call('r1', 'link', K.main, { file_name, content_type, file_size }, world());
    for (const [name, type, size] of [['cv.docx', PDF, 1200], ['cv.pdf', DOCX, 1200], ['CV.DOCX', PDF, 1200], ['cv.docx.pdf', DOCX, 1200], ['cv.pdf.docx', PDF, 1200], ['cv.docx', PDF, 0]] as const) {
      const what = `link for ${name} as ${type === PDF ? 'PDF' : 'Word'}, ${size} bytes`;
      const r = link(name, type, size);
      answer(what, r, 400, FILE_NAME);
      expect.soft([...s3Of(r), ...signsOf(r)].length, `${what}: no S3 call and no signing`).toBe(0);
      expect.soft(outcomes(r).map((o) => o['message']), `${what}: logged as CV_REFUSED`).toEqual(['CV_REFUSED']);
      quiet(what, r);
    }
    for (const [name, type] of [['cv.PDF', PDF], ['cv.pdf.docx', DOCX], ['cv.docx.pdf', PDF], ['cv.DocX', DOCX]] as const) answer(`link for ${name}`, link(name, type), 200);
  });

  test('AC-2 Save: a stored PDF named .docx, or a stored Word file named .pdf, answers 400 INVALID_FIELD file_name with no byte read, no write and the upload left; the same key then saves under the right name', () => {
    once(); minutes(2);
    const k0 = keyOf(A, K.main, 10);
    const saved = cvRow(A, K.main, k0, 'v-keep');
    for (const [n, bytes, type, wrong] of [[11, cvPdf(), PDF, 'cv.docx'], [12, word(), DOCX, 'cv.pdf'], [13, word(), DOCX, 'cv.docx.PDF']] as const) {
      const k = keyOf(A, K.main, n);
      const what = `save ${wrong} for a stored ${type === PDF ? 'PDF' : 'Word file'}`;
      const r = call('r1', 'save', K.main, { key: k, file_name: wrong }, world([obj(k0, 'v-keep', cvPdf()), obj(k, 'v-new', bytes, type)], [saved]));
      answer(what, r, 400, FILE_NAME);
      expect.soft(reads(r).length, `${what}: no byte range is read`).toBe(0);
      expect.soft(writesOf(r).map((c) => c.op), `${what}: no table write`).toEqual([]);
      expect.soft(cvOf(r.tables, K.main), `${what}: the CV row is unchanged`).toEqual(plain(saved));
      expect.soft(versions(r, cvPrefixOf(A, K.main)).map((o) => o.VersionId).sort(), `${what}: the upload and the saved CV are still there`).toEqual(['v-keep', 'v-new']);
      expect.soft(outcomes(r).map((o) => o['message']), `${what}: logged as CV_REFUSED`).toEqual(['CV_REFUSED']);
      quiet(what, r);
      const right = call('r1', 'save', K.main, { key: k, file_name: nameFor(type) }, after(r));
      answer(`${what}, then the right name`, right, 200);
      expect.soft([cvOf(right.tables, K.main)?.['key'], cvOf(right.tables, K.main)?.['version_id']], `${what}, then the right name: the row names the upload`).toEqual([k, 'v-new']);
    }
  });
});

// ================================================================================================ AC-3 an outcome line for every unexpected error

test.describe('NH-442 · An unexpected error leaves one line and is thrown on', () => {
  const k0 = keyOf(A, K.main, 20);
  const k = keyOf(A, K.main, 21);
  const saved = cvRow(A, K.main, k0, 'v-keep');
  const start = (upload: Buffer = cvPdf(), type = PDF) => world([obj(k0, 'v-keep', cvPdf()), obj(k, 'v-new', upload, type)], [saved]);
  const bodyFor = (route: RouteName, type = PDF) => (route === 'link' ? { file_name: nameFor(type), content_type: type, file_size: 1200 } : route === 'save' ? { key: k, file_name: nameFor(type) } : undefined);

  /** The error came out as AWS threw it, with exactly one CV_FAILED line holding the company and the route and nothing else. */
  function failed(what: string, r: Run, route: RouteName, tenant = A, name = FAULT_NAME) {
    expect.soft(r.response, `${what}: no answer, the error is thrown out`).toBeUndefined();
    expect.soft([r.error?.name, r.error?.message], `${what}: the same error, unchanged`).toEqual([name, FAULT_TEXT]);
    expect.soft(r.error?.stack ?? '', `${what}: with the stack it was thrown with`).toContain('support/nh-442/faults.mjs');
    expect.soft(outcomes(r).map((o) => o['message']), `${what}: no outcome line but CV_FAILED`).toEqual(['CV_FAILED']);
    expect.soft(outcomesNamed(r, 'CV_FAILED'), `${what}: exactly one CV_FAILED line, with the company and the route only`).toEqual([{ message: 'CV_FAILED', tenant_id: tenant, route: path(route) }]);
    expect.soft(logLines(r).filter((l) => l.includes(name)), `${what}: no log line holds the error's name`).toEqual([]);
    quiet(what, r);
  }

  test('AC-3 A table, a list, the link signer or HeadObject failing: exactly one CV_FAILED line with the company and the route, the error thrown out unchanged, on every route', () => {
    once(); minutes(4);
    const get: Throw = { service: 'dynamodb', op: 'GetItem', table: STATE };
    const points: [string, RouteName, Throw][] = [
      ...(['link', 'save', 'read', 'open', 'remove'] as RouteName[]).map((route): [string, RouteName, Throw] => [`${route}: the candidate row cannot be read`, route, { ...get, nth: 1 }]),
      ...(['read', 'open', 'remove'] as RouteName[]).map((route): [string, RouteName, Throw] => [`${route}: the CV row cannot be read`, route, { ...get, nth: 2 }]),
      ['save: HeadObject answers 500', 'save', { service: 's3', op: 'HeadObject' }],
      ['save: the row cannot be written', 'save', { service: 'dynamodb', op: 'TransactWriteItems' }],
      ['remove: the files cannot be listed', 'remove', { service: 's3', op: 'ListObjectVersions' }],
      ['remove: the row cannot be deleted', 'remove', { service: 'dynamodb', op: 'DeleteItem' }],
      ['open: the link cannot be signed', 'open', { service: 's3', op: 'presign:GetObject' }],
      ['link: the link cannot be signed', 'link', { service: 's3', op: 'presign:PutObject' }],
    ];
    for (const [what, route, fault] of points) {
      const r = call('r1', route, K.main, bodyFor(route), start(), { throwAt: [fault] });
      failed(what, r, route);
      expect.soft(cvOf(r.tables, K.main)?.['key'], `${what}: the CV row still names the saved CV`).toBe(k0);
    }
    const kB = keyOf(B, K.b, 22);
    const b = call('recB', 'save', K.b, { key: kB, file_name: nameFor(PDF) }, world([obj(kB, 'v-new', cvPdf())]), { throwAt: [{ service: 's3', op: 'HeadObject' }] });
    failed('company B\'s save', b, 'save', B);
  });

  test('AC-3 GetObject failing while the bytes are checked (first range, second range, the end of a PDF, a timeout): the upload stays, no NOT_A_CV_FILE, exactly one CV_FAILED, the error thrown out; the same upload then saves', () => {
    once(); minutes(3);
    const cases: [string, Buffer, string, Partial<Throw>][] = [
      ['a PDF, the first range', cvPdf({ size: LONG }), PDF, { nth: 1 }],
      ['a PDF, the read of its end', cvPdf({ size: LONG }), PDF, { nth: 2 }],
      ['a Word file, the first range', word(), DOCX, { nth: 1 }],
      ['a Word file, the second range', word(), DOCX, { nth: 2 }],
      ['a PDF, a timeout with no status', cvPdf({ size: LONG }), PDF, { nth: 1, name: 'Nh442TimeoutError', status: 0 }],
      ['a Word file, a timeout with no status', word(), DOCX, { nth: 2, name: 'Nh442TimeoutError', status: 0 }],
    ];
    for (const [what, bytes, type, fault] of cases) {
      const r = call('r1', 'save', K.main, bodyFor('save', type), start(bytes, type), { throwAt: [{ service: 's3', op: 'GetObject', ...fault }] });
      failed(what, r, 'save', A, fault.name);
      expect.soft(versions(r, cvPrefixOf(A, K.main)).map((o) => o.VersionId).sort(), `${what}: the upload is still there`).toEqual(['v-keep', 'v-new']);
      expect.soft(deletedOf(r), `${what}: nothing is deleted`).toEqual([]);
      expect.soft(cvOf(r.tables, K.main), `${what}: the CV row is unchanged`).toEqual(plain(saved));
      answer(`${what}, tried again without the fault`, call('r1', 'save', K.main, bodyFor('save', type), after(r)), 200);
    }
    // The contrast: a short or broken file is not a storage fault. It is refused and deleted, with no CV_FAILED.
    const whole = word();
    for (const [what, bytes, type] of [
      ['a 3-byte PDF', Buffer.from('%PD'), PDF], ['a 2-byte Word file', Buffer.from('PK'), DOCX], ['a Word file of only its first 4 bytes', whole.subarray(0, 4), DOCX],
      ['a Word file cut in half', whole.subarray(0, whole.length / 2), DOCX], ['a Word file with the last 30 bytes missing', whole.subarray(0, whole.length - 30), DOCX],
    ] as const) {
      const r = call('r1', 'save', K.main, bodyFor('save', type), start(Buffer.from(bytes), type));
      answer(what, r, 400, NOT_A_CV);
      expect.soft(versions(r, cvPrefixOf(A, K.main)).map((o) => o.VersionId), `${what}: the upload is deleted, the saved CV stays`).toEqual(['v-keep']);
      expect.soft(outcomes(r).map((o) => o['message']), `${what}: CV_REFUSED and no CV_FAILED`).toEqual(['CV_REFUSED']);
      quiet(what, r);
    }
  });

  test('AC-3 The deliberate answers keep their own lines and never write CV_FAILED (400, 403, 404, a failed view write, a failed delete, an old file that could not go), while an unexpected error on the same routes does', () => {
    once(); minutes(3);
    const cases: [string, Who, RouteName, unknown, Faults, number, string[]][] = [
      ['a key that is not the candidate\'s', 'r1', 'save', { key: 'recruitment/x', file_name: 'cv.pdf' }, {}, 400, ['CV_REFUSED']],
      ['an upload that is not there (404)', 'r1', 'save', { key: keyOf(A, K.main, 29), file_name: 'cv.pdf' }, {}, 400, ['CV_REFUSED']],
      ['an employee', 'empA', 'remove', undefined, {}, 403, ['CV_REFUSED']],
      ['a panel member', 'panel', 'read', undefined, {}, 404, ['CV_REFUSED']],
      ['company B on company A\'s candidate', 'recB', 'open', undefined, {}, 404, ['CV_REFUSED']],
      ['the view row cannot be written', 'r1', 'open', undefined, { throwAt: [{ service: 'dynamodb', op: 'PutItem' }] }, 500, ['CV_REFUSED']],
      ['S3 refuses one delete', 'r1', 'remove', undefined, { refuseDelete: [{ has: k0 }] }, 500, ['CV_REFUSED']],
      ['the old file cannot go', 'r1', 'save', bodyFor('save'), { refuseDelete: [{ has: k0 }] }, 200, ['CV_OLD_NOT_REMOVED', 'CV_SAVED']],
      ['the old files cannot be listed', 'r1', 'save', bodyFor('save'), { throwAt: [{ service: 's3', op: 'ListObjectVersions' }] }, 200, ['CV_OLD_NOT_REMOVED', 'CV_SAVED']],
    ];
    for (const [what, who, route, body, faults, status, lines] of cases) {
      const r = call(who, route, K.main, body, start(), faults);
      answer(what, r, status);
      expect.soft(outcomes(r).map((o) => o['message']), `${what}: its own lines and no CV_FAILED`).toEqual(lines);
      expect.soft(outcomes(r).every((o) => typeof o['tenant_id'] === 'string' && o['tenant_id'] !== '' && o['route'] === path(route)), `${what}: with the company and the route`).toBe(true);
      quiet(what, r);
    }
    for (const route of ['open', 'remove', 'save', 'read'] as RouteName[]) {
      failed(`${route}, the candidate row cannot be read`, call('r1', route, K.main, bodyFor(route), start(), { throwAt: [{ service: 'dynamodb', op: 'GetItem', table: STATE }] }), route);
    }
  });
});

// ================================================================================================ AC-4 and AC-5 the file check

test.describe('NH-442 · Tighter file check', () => {
  const k0 = keyOf(A, K.main, 30);
  const k = keyOf(A, K.main, 31);
  const saved = cvRow(A, K.main, k0, 'v-keep');
  /** The upload has an older version under the same key, so "every version is deleted" is seen. */
  const save = (bytes: Buffer, type: string) => call('r1', 'save', K.main, { key: k, file_name: nameFor(type) }, world([obj(k0, 'v-keep', cvPdf()), obj(k, 'v-bad-older', cvPdf(), type), obj(k, 'v-bad', bytes, type)], [saved]));

  function refused(what: string, bytes: Buffer, type: string) {
    const r = save(bytes, type);
    answer(what, r, 400, NOT_A_CV);
    expect.soft(everything(r, cvPrefixOf(A, K.main)).map((o) => o.VersionId), `${what}: every version of the upload is deleted, the saved CV stays`).toEqual(['v-keep']);
    expect.soft(cvOf(r.tables, K.main), `${what}: the CV row is unchanged`).toEqual(plain(saved));
    expect.soft(writesOf(r).map((c) => c.op), `${what}: no table write`).toEqual([]);
    twoReadsAtMost(what, r, k, 'v-bad', bytes.length);
    expect.soft(outcomes(r).map((o) => o['message']), `${what}: logged as CV_REFUSED`).toEqual(['CV_REFUSED']);
    quiet(what, r);
  }
  function kept(what: string, bytes: Buffer, type: string) {
    const r = save(bytes, type);
    answer(what, r, 200);
    expect.soft([cvOf(r.tables, K.main)?.['key'], cvOf(r.tables, K.main)?.['version_id'], cvOf(r.tables, K.main)?.['size']], `${what}: the row names the upload`).toEqual([k, 'v-bad', bytes.length]);
    twoReadsAtMost(what, r, k, 'v-bad', bytes.length);
    quiet(what, r);
  }

  test('AC-4 A .docx whose end record does not end the file, names another disk or another count, or that goes over a limit is refused as NOT_A_CV_FILE and deleted in at most two reads; ordinary files and files just inside each limit save', () => {
    once(); minutes(4);
    for (const [what, make] of BAD_WORD) refused(what, make(), DOCX);
    for (const [what, make] of GOOD_WORD) kept(what, make(), DOCX);
  });

  test('AC-5 A PDF with no version, with no %%EOF in its last 1,024 bytes, or with one of the seven names is refused as NOT_A_CV_FILE and deleted in at most two reads; /OpenAction, /AA, look-alike names and white space after %%EOF save', () => {
    once(); minutes(4);
    for (const [what, make] of BAD_PDF) refused(what, make(), PDF);
    for (const [what, make] of GOOD_PDF) kept(what, make(), PDF);
  });

  // The title carries "company B walk on pepla-dev" so the dev run picks it in the walk step, where E2E_HR_B is a company with Recruitment on.
  test('AC-5 @pepla-dev On the real bucket a good PDF and a good .docx save and open, a PDF with /JavaScript and a .docx named .pdf are refused, and company B gets 404 (company B walk on pepla-dev)', async ({ page }) => {
    test.skip(!ON_DEV, 'pepla-dev only: the tests above cover every rule before merge.');
    test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
    minutes(5);
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const environment = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const api = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(environment) ? readFileSync(environment, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(api, 'the TalentFlow API address is written for pepla-dev').toMatch(/^https:\/\//);
    const signIn = async (who: string) => {
      const [USERNAME, PASSWORD] = [process.env[`${who}_EMAIL`] ?? '', process.env[`${who}_PASSWORD`] ?? ''];
      expect(USERNAME !== '' && PASSWORD !== '', `the ${who} test login is set`).toBe(true);
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME, PASSWORD } }),
      });
      expect(r.status(), `${who} signs in`).toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const ask = (token: string, method: string, at: string, body?: unknown, headers: Record<string, string> = {}) =>
      page.request.fetch(`${api}${at}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, data: body === undefined ? undefined : JSON.stringify(body), failOnStatusCode: false });
    const hr = await signIn('E2E_HR');
    const other = await signIn('E2E_HR_B');
    const run = `${Date.now()}`;
    const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-08', 'dev-ids.json'), 'utf8')) as Record<string, any>;
    const made = await ask(hr, 'POST', '/v1/candidates', { first_name: 'Rec', last_name: 'Seed-Removal', email: `nh442.${run}@example.com`, role_id: String(ids['role']), phone: '082 555 0442', source: 'Referral', idempotencyKey: `nh442-${run}` });
    expect(made.status(), 'HR adds a robot candidate').toBe(201);
    const id = String(((await made.json()) as any).candidateId);
    const cv = `/v1/candidates/${id}/cv`;
    /** Uploads the bytes under a name that goes with their type, then asks to save them as `name`. */
    const send = async (bytes: Buffer, type: string, name: string) => {
      const l = await ask(hr, 'POST', `${cv}/upload-link`, { file_name: type === PDF ? 'Robot CV.pdf' : 'Robot CV.docx', content_type: type, file_size: bytes.length });
      expect(l.status(), 'an upload link').toBe(200);
      const { upload_url, key } = (await l.json()) as any;
      expect((await page.request.put(upload_url, { data: bytes, headers: { 'content-type': type }, failOnStatusCode: false })).status(), 'the upload').toBe(200);
      return ask(hr, 'PUT', cv, { key, file_name: name });
    };
    try {
      for (const [what, bytes, type, name] of [['a good PDF over 72 KB', cvPdf({ size: LONG }), PDF, 'Robot CV.pdf'], ['a good .docx', word(), DOCX, 'Robot CV.docx']] as const) {
        expect((await send(bytes, type, name)).status(), `${what} saves`).toBe(200);
        const o = await ask(hr, 'POST', `${cv}/open`);
        expect(o.status(), `${what} opens`).toBe(200);
        const got = await page.request.get(String(((await o.json()) as any).url), { failOnStatusCode: false });
        expect(Buffer.from(await got.body()).equals(bytes), `${what}: the link gives the same bytes`).toBe(true);
      }
      const script = await send(cvPdf({ early: '2 0 obj\n<< /S /JavaScript >>\nendobj' }), PDF, 'Robot CV.pdf');
      expect.soft([script.status(), ((await script.json()) as any).code], 'a PDF with /JavaScript').toEqual([400, 'NOT_A_CV_FILE']);
      const wrong = await send(word(), DOCX, 'Robot CV.pdf');
      expect.soft([wrong.status(), ((await wrong.json()) as any).code], 'a .docx named .pdf').toEqual([400, 'INVALID_FIELD']);
      const still = await ask(hr, 'GET', cv);
      expect.soft(((await still.json()) as any).cv?.file_name, 'the saved CV is still the .docx').toBe('Robot CV.docx');
      for (const [method, at] of [['GET', cv], ['POST', `${cv}/open`]] as const) expect.soft((await ask(other, method, at)).status(), `company B: ${method} ${at.replace(id, '{id}')}`).toBe(404);
    } finally {
      const gone = await ask(hr, 'POST', `/v1/candidates/${id}/remove-now`, { confirm_candidate_id: id }, { 'Idempotency-Key': `nh442-${run}` });
      expect.soft(gone.status(), 'the robot candidate is removed again').toBe(200);
    }
  });
});
