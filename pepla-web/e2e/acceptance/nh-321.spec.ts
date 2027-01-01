import { withoutNh545KmsLine } from './support/nh-545/older'; // child lock nh-545.1
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { withoutNh403KmsLines } from './support/nh-403-older/grants'; // child lock nh-403.1
import { withoutNh396KmsLines } from './support/nh-396-older/grants'; // child lock nh-396.1
import { withoutNh443KmsLine } from './support/nh-443/grants'; // child lock nh-443.1
import { blocks, attributes, stripComments } from './support/infra-harness';
import { removalWorld, CID, NOW as REC08_NOW, OFFER, prefixOf } from './support/rec-08/world';
import { REMOVALS, aIdEverywhere } from './support/rec-08/harness';
import { A as A9, K as K9, TABLE as TABLE9, evaluate, rowsOf as rowsOf9, stateRow as stateRow9, world as world9 } from './support/rec-09/world';
import {
  A, B, C_OFF, BUCKET, CV_FN, DOCX, K, NAMES, NOT_RECRUITERS, NOW, P, PDF, PRIVACY, R, READS, REPO, STATE, WRITES,
  av, awsOf, bodyOf, cv, cvOf, cvParallel, cvPrefixOf, cvRow, cvTables, deletedOf, dynamoOf, eventFor, everything, folderOf, keyOf, logLines, obj, plain,
  rowsOf, runEvent, s3Names, s3Of, say, scheduleEvent, signsOf, stateRow, stateRows, statusOf, ulidOf, versions, viewsOf, writesOf,
  type Obj, type RouteName, type Run, type Tables, type Who, type World,
} from './support/nh-321/world';
import { badFiles, docx, pdf } from './support/nh-321/files';

/**
 * NH-321 step A, lock nh-321: a candidate's CV, stored and removed with the candidate. Spec: onboarding-cards/specs/NH-321.md, section 6
 * "Step A" (AC-A1 to AC-A15; spec check passed on condition after round 2, fixes applied). Contract the tests pin beyond the spec's words:
 * cards/nh-321.md (T-321.x).
 *
 * AC-A1 to AC-A10, AC-A13 and AC-A14 run the real handlers (candidateCv, recruitmentPrivacy, evaluateIntelligenceRules) once per call in a
 * fresh Node process against a fake AWS (support/nh-321/world.ts over support/nh-321/fake-aws, a copy of REC-08's with code added only; the
 * rules engine runs in REC-09's own world). AC-A11 and AC-A12 read the Terraform, the code and allow/nh-321.json as text. They run once, at
 * 1280, before merge. AC-A15 @pepla-dev is the one dev test (its company B half runs in the company walk step).
 * Every company, person, file and address is invented test data. No screen words are tested here (step B).
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const text = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const NAME = 'Ayanda Zulu CV.pdf';
const NOT_FOUND = { error: 'Not found' };
const FORBIDDEN = { error: 'Forbidden' };
const headerOf = (r: Run, h: string) => Object.entries(r.response?.headers ?? {}).find(([k]) => k.toLowerCase() === h.toLowerCase())?.[1];

/** A world: this card's tables plus `rows`, and the bucket holding `objects`. */
function world(objects: Obj[] = [], rows: any[] = [], extra: World = {}): World {
  const tables = cvTables();
  tables[STATE]!.push(...rows);
  return { tables, s3: { [BUCKET]: objects }, ...extra };
}
/** The run's world handed on to the next run (tables and bucket after it). */
const after = (r: Run, extra: World = {}): World => ({ tables: r.tables, s3: r.s3 as any, ...extra });
const nothingAws = (what: string, r: Run) => expect.soft(awsOf(r).map((c) => `${c.service} ${c.op ?? ''}`), `${what}: no AWS call at all (${say(r)})`).toEqual([]);
const noS3 = (what: string, r: Run) => expect.soft([...s3Of(r), ...signsOf(r)].map((c) => `${c.op} ${c.key ?? c.prefix ?? ''}`), `${what}: no S3 call and no signing`).toEqual([]);
const noWrite = (what: string, r: Run) => expect.soft(writesOf(r).map((c) => `${c.op} ${c.table ?? ''}`), `${what}: no table write`).toEqual([]);
const answer = (what: string, r: Run, status: number, body?: unknown) => {
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(statusOf(r), `${what}: ${status} (${say(r)})`).toBe(status);
  if (body !== undefined) expect.soft(bodyOf(r), `${what}: the answer`).toEqual(body);
};
const linkBody = (o: Partial<{ file_name: string; content_type: string; file_size: number }> = {}) => ({ file_name: NAME, content_type: PDF, file_size: 1200, ...o });
const saveBody = (key: string, file_name = NAME) => ({ key, file_name });
/** The answer text, for "never holds a key, link or version" checks. */
const answerText = (r: Run) => String(r.response?.body ?? '');
/** True when a ranged GetObject read stays inside the first 8 KB or the last 64 KB of a file of `size` bytes. */
function rangeOk(range: unknown, size: number): boolean {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(range ?? ''));
  if (!m) return false;
  if (m[1] === '') return Number(m[2]) <= 64 * 1024;
  const from = Number(m[1]);
  const to = m[2] === '' ? size - 1 : Number(m[2]);
  if (from === 0) return to <= 8 * 1024 - 1;
  return from >= size - 64 * 1024 && to >= from;
}
const gets = (r: Run) => s3Of(r).filter((c) => c.op === 'GetObject');

// ================================================================================================ AC-A1 upload link

test.describe('NH-321 step A · CV upload link, save and file check', () => {
  test('AC-A1 A Recruiter of company A asks for an upload link: 200, a key under recruitment/<A>/candidates/<id>/cv/<ULID>, a signed PUT bound to the type and size for 900 seconds, nothing written and no other S3 call', () => {
    once(); T();
    for (const [type, name, size] of [[PDF, NAME, 1200], [DOCX, 'Ayanda Zulu CV.docx', 5_242_880], [PDF, 'A.PDF', 1]] as const) {
      const r = cv('r1', 'link', K.main, { body: linkBody({ content_type: type, file_name: name, file_size: size }) });
      const what = `link for ${name} (${size} bytes)`;
      answer(what, r, 200);
      const b = bodyOf(r) ?? {};
      const prefix = cvPrefixOf(A, K.main);
      expect.soft(String(b.key ?? '').startsWith(prefix) && ULID.test(String(b.key ?? '').slice(prefix.length)), `${what}: key is ${prefix}<ULID> (${b.key})`).toBe(true);
      expect.soft(b.expires_in, `${what}: expires_in 900`).toBe(900);
      expect.soft(typeof b.upload_url === 'string' && b.upload_url.startsWith('https://'), `${what}: an upload_url`).toBe(true);
      const signs = signsOf(r);
      expect.soft(signs.map((c) => c.op), `${what}: exactly one signing, a PutObject`).toEqual(['presign:PutObject']);
      const s = signs[0] ?? {};
      expect.soft([s.key, s.bucket, s.putContentType, s.putContentLength, s.expiresIn], `${what}: the signed PUT names the key, the bucket, the type and the size, for 900 seconds`).toEqual([b.key, BUCKET, type, size, 900]);
      noWrite(what, r);
      expect.soft(s3Of(r).map((c) => c.op), `${what}: no S3 call besides signing`).toEqual([]);
    }
  });

  test('AC-A2 Types and sizes: PDF and .docx pass; .doc, .docm, JPG, PNG, ZIP, an empty type, 0 bytes and 5,242,881 bytes answer 400 INVALID_FIELD with the field named, with no S3 call', () => {
    once(); T(4);
    const refused: [string, ReturnType<typeof linkBody>, string[]][] = [
      ['.doc', linkBody({ file_name: 'cv.doc', content_type: 'application/msword' }), ['file_name', 'content_type']],
      ['.docm', linkBody({ file_name: 'cv.docm', content_type: 'application/vnd.ms-word.document.macroEnabled.12' }), ['file_name', 'content_type']],
      ['.doc named .pdf', linkBody({ file_name: 'cv.pdf', content_type: 'application/msword' }), ['content_type']],
      ['JPG', linkBody({ file_name: 'cv.jpg', content_type: 'image/jpeg' }), ['file_name', 'content_type']],
      ['PNG named .pdf', linkBody({ file_name: 'cv.pdf', content_type: 'image/png' }), ['content_type']],
      ['ZIP', linkBody({ file_name: 'cv.zip', content_type: 'application/zip' }), ['file_name', 'content_type']],
      ['an empty type', linkBody({ content_type: '' }), ['content_type']],
      ['a .docx name with a PDF type is allowed, a .txt name is not', linkBody({ file_name: 'cv.txt' }), ['file_name']],
      ['0 bytes', linkBody({ file_size: 0 }), ['file_size']],
      ['5,242,881 bytes', linkBody({ file_size: 5_242_881 }), ['file_size']],
      ['a size that is not a whole number', linkBody({ file_size: 12.5 }), ['file_size']],
      ['an empty name', linkBody({ file_name: '' }), ['file_name']],
      ['a 201-character name', linkBody({ file_name: `${'a'.repeat(197)}.pdf` }), ['file_name']],
    ];
    for (const [what, body, fields] of refused) {
      const r = cv('r1', 'link', K.main, { body });
      answer(what, r, 400);
      const b = bodyOf(r) ?? {};
      expect.soft([b.error, b.code], `${what}: Bad request, INVALID_FIELD`).toEqual(['Bad request', 'INVALID_FIELD']);
      expect.soft(fields.includes(b.field), `${what}: the field is named (${b.field}; one of ${fields.join(', ')})`).toBe(true);
      noS3(what, r);
      noWrite(what, r);
    }
    for (const [what, body] of [['a 200-character .docx name', linkBody({ file_name: `${'a'.repeat(195)}.docx`, content_type: DOCX })], ['5,242,880 bytes', linkBody({ file_size: 5_242_880 })]] as const) {
      answer(what, cv('r1', 'link', K.main, { body }), 200);
    }
  });

  test('AC-A3 Save: a good PDF writes one CV row pinned to the HeadObject version and one CV_ADDED view; bad keys, missing objects (404 and 403) and an object with no version answer 400 INVALID_KEY with no row', () => {
    once(); T(6);
    const k1 = keyOf(A, K.main, 1);
    const file = pdf(1200);
    const r = cv('r1', 'save', K.main, { body: saveBody(k1) }, world([obj(k1, 'v-cv-1', file)]));
    answer('save', r, 200);
    const b = bodyOf(r) ?? {};
    expect.soft(Object.keys(b.cv ?? {}).sort(), 'the answer holds cv with exactly D-321.9\'s fields').toEqual(['added_at', 'added_by_name', 'content_type', 'file_name', 'size']);
    expect.soft([b.cv?.file_name, b.cv?.content_type, b.cv?.size, b.cv?.added_by_name], 'name, type, size and who').toEqual([NAME, PDF, file.length, 'Thandi Mokoena']);
    expect.soft(answerText(r).includes('recruitment/') || answerText(r).includes('v-cv-1') || answerText(r).includes(ulidOf(1)), 'the answer holds no key and no version').toBe(false);
    const rows = stateRows(r.tables).filter((x) => x['SK'] === 'CV');
    expect.soft(rows.length, 'exactly one CV row').toBe(1);
    const row = rows[0] ?? {};
    expect.soft([row['PK'], row['tenant_id'], row['candidate_id'], row['key'], row['version_id'], row['file_name'], row['content_type'], row['size'], row['added_by'], row['added_by_name']],
      'the CV row: candidate partition, company A, key, the HeadObject version, name, type, size, who').toEqual([`CANDIDATE#${K.main}`, A, K.main, k1, 'v-cv-1', NAME, PDF, file.length, P.r1.userId, 'Thandi Mokoena']);
    expect.soft(typeof row['added_at'] === 'string' && !Number.isNaN(Date.parse(row['added_at'])), 'added_at is a time').toBe(true);
    const allowed = ['PK', 'SK', 'tenant_id', 'candidate_id', 'key', 'version_id', 'file_name', 'content_type', 'size', 'added_at', 'added_by', 'added_by_name'];
    expect.soft(Object.keys(row).filter((k) => !allowed.includes(k)), 'no other attribute (no role_id, remove_on or index key)').toEqual([]);
    const views = viewsOf(r.tables, A, K.main);
    expect.soft(views.map((v) => [v['kind'], v['person_id']]), 'one CV_ADDED view row by the Recruiter').toEqual([['CV_ADDED', P.r1.userId]]);
    expect.soft(gets(r).length >= 1 && gets(r).every((c) => c.versionId === 'v-cv-1' && c.key === k1), `every GetObject reads key ${k1} at version v-cv-1 (${JSON.stringify(gets(r).map((c) => [c.key, c.versionId, c.range]))})`).toBe(true);
    expect.soft(versions(r, k1).map((o) => o.VersionId), 'the saved version stays').toEqual(['v-cv-1']);

    // Keys that are not this candidate's cv/<ULID>: refused before any S3 call.
    const p = cvPrefixOf(A, K.main);
    const badKeys: [string, string][] = [
      ['another candidate', keyOf(A, K.stale, 2)], ['another company', keyOf(B, K.main, 2)], ['outside cv/', `${folderOf(A, K.main)}docs/${ulidOf(2)}`],
      ['with ..', `${p}../cv/${ulidOf(2)}`], ['anything after the ULID (a slash)', `${p}${ulidOf(2)}/x`], ['anything after the ULID', `${p}${ulidOf(2)}0`],
      ['not a ULID', `${p}not-a-ulid-at-all-xxxxxxxxx`], ['a lower-case ULID', `${p}${ulidOf(2).toLowerCase()}`], ['no ULID', p], ['under uploads/', `uploads/${K.main}/cv/${ulidOf(2)}`],
      ['a key that is not text', 42 as any],
    ];
    for (const [what, key] of badKeys) {
      const rb = cv('r1', 'save', K.main, { body: saveBody(key) }, world([obj(typeof key === 'string' ? key : 'x', 'v-x', pdf())]));
      answer(`key ${what}`, rb, 400);
      expect.soft(bodyOf(rb)?.code, `key ${what}: INVALID_KEY`).toBe('INVALID_KEY');
      noS3(`key ${what}`, rb);
      expect.soft(cvOf(rb.tables, K.main), `key ${what}: no CV row`).toBeUndefined();
    }
    // A missing object (the fake answers 404 NotFound, then 403 AccessDenied as the real bucket does), or one with no VersionId.
    for (const [what, w] of [
      ['missing (404)', world([])], ['missing (403, as the real bucket answers)', world([], [], { s3MissingAs: '403' })], ['with no VersionId', world([obj(keyOf(A, K.main, 3), 'null', pdf())])],
      ['0 bytes', world([{ Key: keyOf(A, K.main, 3), VersionId: 'v-0', ContentType: PDF, Body: '' }])], ['over 5 MB', world([{ Key: keyOf(A, K.main, 3), VersionId: 'v-big', ContentType: PDF, Size: 5_242_881 }])],
      ['stored as a PNG', world([obj(keyOf(A, K.main, 3), 'v-png', pdf(), 'image/png')])],
    ] as const) {
      const rm = cv('r1', 'save', K.main, { body: saveBody(keyOf(A, K.main, 3)) }, w);
      answer(`object ${what}`, rm, 400);
      expect.soft(bodyOf(rm)?.code, `object ${what}: INVALID_KEY`).toBe('INVALID_KEY');
      expect.soft(gets(rm).length, `object ${what}: no GetObject`).toBe(0);
      expect.soft(cvOf(rm.tables, K.main), `object ${what}: no CV row`).toBeUndefined();
      noWrite(`object ${what}`, rm);
    }
  });

  test('AC-A3 A second PUT to the saved key during the save is never kept or served: the row stays on the checked version, the later one is deleted, and a version added after the save is not the one AC-A7 signs', () => {
    once(); T();
    const k = keyOf(A, K.main, 4);
    const good = docx();
    const macro = docx([{ name: 'word/vbaProject.bin', data: Buffer.alloc(300, 3) }]);
    // The later body lands right after HeadObject answered (at the first byte read), as a second PUT through the same link would.
    const r = cv('r1', 'save', K.main, { body: saveBody(k, 'Ayanda Zulu CV.docx') }, world([obj(k, 'v-checked', good, DOCX)], [], {
      onCall: [{ match: { service: 's3', op: 'GetObject' }, add: [{ bucket: BUCKET, Key: k, VersionId: 'v-later-docm', ContentType: DOCX, Body: macro.toString('base64') }] }],
    }));
    answer('save with a second PUT landing during the check', r, 200);
    expect.soft([cvOf(r.tables, K.main)?.['key'], cvOf(r.tables, K.main)?.['version_id']], 'the row names the checked version').toEqual([k, 'v-checked']);
    expect.soft(versions(r, cvPrefixOf(A, K.main)).map((o) => `${o.Key}@${o.VersionId}`), 'the later version is deleted; only the checked one stays').toEqual([`${k}@v-checked`]);
    expect.soft(gets(r).every((c) => c.versionId === 'v-checked'), 'every byte read names the checked version').toBe(true);
    // A third version, put after the save: the open link still names the checked one.
    const w = after(r);
    w.s3![BUCKET]!.push(obj(k, 'v-third', macro, DOCX));
    const o = cv('r1', 'open', K.main, {}, w);
    answer('open after a third version', o, 200);
    expect.soft(signsOf(o).map((c) => [c.key, c.versionId]), 'the link is signed for the checked version').toEqual([[k, 'v-checked']]);
    expect.soft(String(bodyOf(o)?.url ?? '').includes('versionId=v-checked'), 'the link carries versionId=v-checked').toBe(true);
  });

  test('AC-A3 Races: two saves at once end on one key and version that still exists; a removal starting during a save (removing_at) answers 404, writes no row and deletes the upload; a SAGA already carrying removing_at or no tenant_id answers 404 on every route with no S3 call', () => {
    once(); T(5);
    const k1 = keyOf(A, K.main, 5);
    const k2 = keyOf(A, K.main, 6);
    const two = cvParallel([eventFor('r1', { ...R.save, id: K.main, body: saveBody(k1) }), eventFor('r1', { ...R.save, id: K.main, body: saveBody(k2, 'Second CV.pdf') })], world([obj(k1, 'v-race-1', pdf(1200, 'A')), obj(k2, 'v-race-2', pdf(1300, 'B'))]));
    expect.soft(two.error, `two saves at once did not throw (${two.error?.message})`).toBeUndefined();
    expect.soft((two.responses ?? []).some((x: any) => Number(x?.statusCode) === 200), `at least one save answered 200 (${JSON.stringify((two.responses ?? []).map((x: any) => x?.statusCode))})`).toBe(true);
    const rows = stateRows(two.tables).filter((x) => x['SK'] === 'CV');
    expect.soft(rows.length, 'one CV row').toBe(1);
    const named = `${rows[0]?.['key']}@${rows[0]?.['version_id']}`;
    expect.soft(versions(two, cvPrefixOf(A, K.main)).map((o) => `${o.Key}@${o.VersionId}`).includes(named), `the version the row names (${named}) still exists`).toBe(true);

    // The removal marks the candidate while the save runs (at its first byte read): 404, no row, the upload's versions deleted.
    const k3 = keyOf(A, K.main, 7);
    const mid = cv('r1', 'save', K.main, { body: saveBody(k3) }, world([obj(k3, 'v-mid', pdf())], [], {
      onCall: [{ match: { service: 's3', op: 'GetObject' }, set: [{ table: STATE, key: { PK: { S: `CANDIDATE#${K.main}` }, SK: { S: 'SAGA' } }, attrs: { removing_at: { S: '2026-11-15T01:00:00.500Z' } } }] }],
    }));
    answer('a save while the removal starts', mid, 404, NOT_FOUND);
    expect.soft(cvOf(mid.tables, K.main), 'no CV row').toBeUndefined();
    expect.soft(everything(mid, k3).map((o) => o.VersionId), 'every version of the uploaded key is deleted').toEqual([]);

    // Already marked, or no company on the row (even for the legacy company's caller): 404 on every route, no S3 call.
    const k4 = keyOf(A, K.removing, 1);
    for (const route of [...WRITES, ...READS] as RouteName[]) {
      const body = route === 'link' ? linkBody() : route === 'save' ? saveBody(k4) : undefined;
      const rm = cv('r1', route, K.removing, { body }, world([obj(k4, 'v-rm', pdf())], [cvRow(A, K.removing, k4, 'v-rm')]));
      answer(`${route} on a candidate being removed`, rm, 404, NOT_FOUND);
      noS3(`${route} on a candidate being removed`, rm);
      noWrite(`${route} on a candidate being removed`, rm);
      const k5 = `recruitment/${A}/candidates/${K.noTenant}/cv/${ulidOf(1)}`;
      const nt = cv('r1', route, K.noTenant, { body: route === 'save' ? saveBody(k5) : body }, world([obj(k5, 'v-nt', pdf())], [cvRow(A, K.noTenant, k5, 'v-nt')]), { LEGACY_TENANT_ID: A });
      answer(`${route} on a row with no company (legacy caller)`, nt, 404, NOT_FOUND);
      noS3(`${route} on a row with no company`, nt);
      noWrite(`${route} on a row with no company`, nt);
    }
  });

  test('AC-A4 File check: every refused file answers 400 NOT_A_CV_FILE, all its versions go, the CV row is unchanged, the HeadObject version is read once, whole (NH-446), and no package is added; an ordinary .docx with printerSettings1.bin saves', () => {
    once(); T(8);
    const k0 = keyOf(A, K.main, 10);
    const keep = cvRow(A, K.main, k0, 'v-old');
    let n = 20;
    for (const f of badFiles()) {
      const k = keyOf(A, K.main, n++);
      const type = f.type === 'pdf' ? PDF : DOCX;
      const r = cv('r1', 'save', K.main, { body: saveBody(k, f.type === 'pdf' ? 'cv.pdf' : 'cv.docx') }, world([obj(k0, 'v-old', pdf()), obj(k, 'v-bad', f.bytes, type)], [keep]));
      answer(f.what, r, 400);
      expect.soft(bodyOf(r), `${f.what}: Bad request, NOT_A_CV_FILE`).toEqual({ error: 'Bad request', code: 'NOT_A_CV_FILE' });
      expect.soft(everything(r, k).map((o) => o.VersionId), `${f.what}: every version of that key is deleted`).toEqual([]);
      expect.soft(versions(r, k0).map((o) => o.VersionId), `${f.what}: the saved CV stays`).toEqual(['v-old']);
      expect.soft(same(cvOf(r.tables, K.main), plain(keep)), `${f.what}: the CV row is unchanged`).toBe(true);
      const g = gets(r);
      // NH-446 (child lock nh-321.3): one read of the whole HeadObject version, never more.
      expect.soft(g.map((c) => [c.key, c.versionId, c.range]), `${f.what}: one read, of the HeadObject version, bytes=0-${f.bytes.length - 1}`).toEqual([[k, 'v-bad', `bytes=0-${f.bytes.length - 1}`]]);
      expect.soft(viewsOf(r.tables, A, K.main).length, `${f.what}: no audit row`).toBe(0);
    }
    // Passes: an ordinary .docx with Word's printer settings part.
    const kp = keyOf(A, K.main, 90);
    const ok = cv('r1', 'save', K.main, { body: saveBody(kp, 'Ayanda Zulu CV.docx') }, world([obj(kp, 'v-print', docx([{ name: 'word/printerSettings/printerSettings1.bin', data: Buffer.alloc(500, 5) }]), DOCX)]));
    answer('an ordinary .docx with word/printerSettings/printerSettings1.bin', ok, 200);
    expect.soft(stateRows(ok.tables).filter((x) => x['SK'] === 'CV').map((x) => [x['key'], x['version_id'], x['content_type']]), 'one CV row for it').toEqual([[kp, 'v-print', DOCX]]);
    const printed = docx([{ name: 'word/printerSettings/printerSettings1.bin', data: Buffer.alloc(500, 5) }]);
    expect.soft(gets(ok).map((c) => [c.versionId, c.range]), 'a .docx is read once, whole, at the HeadObject version (NH-446, child lock nh-321.3)').toEqual([['v-print', `bytes=0-${printed.length - 1}`]]);
    // No package: lambda/candidateCv has no node_modules, no dependencies, and imports only Node, the AWS SDK and shared files.
    const dir = join(REPO, 'lambda', 'candidateCv');
    expect(existsSync(join(dir, 'index.mjs')), 'lambda/candidateCv/index.mjs exists').toBe(true);
    expect.soft(existsSync(join(dir, 'node_modules')), 'no node_modules').toBe(false);
    if (existsSync(join(dir, 'package.json'))) {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      expect.soft({ ...(pkg.dependencies ?? {}), ...(pkg.optionalDependencies ?? {}), ...(pkg.peerDependencies ?? {}) }, 'no dependency in package.json').toEqual({});
    }
    const sources = readdirSync(dir).filter((f) => /\.(m?js|cjs)$/.test(f));
    const imports = sources.flatMap((f) => [...readFileSync(join(dir, f), 'utf8').matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!));
    expect.soft(imports.filter((i) => !(i.startsWith('node:') || i.startsWith('@aws-sdk/') || i.startsWith('../shared/') || i.startsWith('./'))), 'imports only node:, @aws-sdk/, ../shared/ and its own files').toEqual([]);
  });

  test('AC-A5 Replace: the row moves to the new key and version, every other version under the cv/ prefix goes (old key, unsaved upload, older versions of the new key) after a re-read of the row, CV_REPLACED is written, and nothing outside the prefix is touched', () => {
    once(); T();
    const kOld = keyOf(A, K.main, 30);
    const kUnsaved = keyOf(A, K.main, 31);
    const kNew = keyOf(A, K.main, 32);
    const sibling = `recruitment/${A}/candidates/${K.main}X/cv/${ulidOf(33)}`;
    const others = [obj(sibling, 'v-sib', pdf()), obj(keyOf(B, K.b, 34), 'v-b', pdf()), obj(`${prefixOf(A, 'offer-nh321')}${ulidOf(35)}`, 'v-offer', pdf()), obj(`uploads/emp-1/ID/${ulidOf(36)}`, 'v-up', pdf())];
    const start = [
      obj(kOld, 'v-old-1', pdf(1100, 'O')), obj(kOld, 'v-old-2', pdf(1100, 'P')), obj(kUnsaved, 'v-unsaved', pdf(900, 'U')), { Key: kUnsaved, VersionId: 'v-unsaved-marker', DeleteMarker: true },
      obj(kNew, 'v-new-older', pdf(1000, 'Q')), obj(kNew, 'v-new', pdf(1200, 'N')), ...others,
    ];
    const r = cv('r1', 'save', K.main, { body: saveBody(kNew, 'New CV.pdf') }, world(start, [cvRow(A, K.main, kOld, 'v-old-2')]));
    answer('replace', r, 200);
    expect.soft([cvOf(r.tables, K.main)?.['key'], cvOf(r.tables, K.main)?.['version_id'], cvOf(r.tables, K.main)?.['file_name']], 'the row names the new key and version').toEqual([kNew, 'v-new', 'New CV.pdf']);
    expect.soft(everything(r, cvPrefixOf(A, K.main)).map((o) => `${o.Key}@${o.VersionId}`), 'only the saved version is left under the prefix (no old key, unsaved upload, marker or older version)').toEqual([`${kNew}@v-new`]);
    expect.soft(others.every((o) => everything(r).some((x) => x.Key === o.Key && x.VersionId === o.VersionId)), 'every object outside the prefix stays (another candidate whose id starts with this one, company B, an offer, uploads/)').toBe(true);
    expect.soft(s3Names(r).filter((n) => !n.startsWith(cvPrefixOf(A, K.main))), 'no S3 call names anything outside this candidate\'s cv/ prefix').toEqual([]);
    expect.soft(viewsOf(r.tables, A, K.main).map((v) => v['kind']), 'one CV_REPLACED view row').toEqual(['CV_REPLACED']);
    // Order: the save, then a re-read of the CV row, then the deletes.
    const i = (pred: (c: any) => boolean) => r.calls.findIndex(pred);
    const save = i((c) => c.service === 'dynamodb' && (c.op === 'TransactWriteItems' || c.op === 'PutItem') && JSON.stringify(c.input ?? {}).includes('"S":"CV"'));
    const firstDelete = i((c) => c.service === 's3' && (c.op === 'DeleteObjects' || c.op === 'DeleteObject'));
    const reread = r.calls.findIndex((c, n) => n > save && c.service === 'dynamodb' && c.op === 'GetItem' && JSON.stringify(c.input?.Key ?? {}).includes('"S":"CV"'));
    expect.soft(save >= 0 && reread > save && firstDelete > reread, `the CV row is read again after it is saved and before the first delete (save ${save}, re-read ${reread}, delete ${firstDelete})`).toBe(true);
  });
});

// ================================================================================================ AC-A6 to AC-A9 who may do what

test.describe('NH-321 step A · Read, open, remove, and who may do what', () => {
  const kMain = keyOf(A, K.main, 40);
  const kStale = keyOf(A, K.stale, 41);
  const kNoRole = keyOf(A, K.noRole, 42);
  const withCvs = (extra: World = {}) => world([obj(kMain, 'v-main', pdf()), obj(kStale, 'v-stale', pdf()), obj(kNoRole, 'v-norole', pdf())], [cvRow(A, K.main, kMain, 'v-main'), cvRow(A, K.stale, kStale, 'v-stale'), cvRow(A, K.noRole, kNoRole, 'v-norole')], extra);

  test('AC-A6 Read: the Recruiter and the role\'s hiring manager get the CV facts with no key or link (can_change only for the Recruiter); a panel member, another manager, an employee, an admin without Recruiter, a stale hiring manager and the hiring manager of a candidate with no role get 404', () => {
    once(); T(4);
    const facts = (r: Run) => bodyOf(r)?.cv ?? {};
    const rec = cv('r1', 'read', K.main, {}, withCvs());
    answer('Recruiter reads', rec, 200);
    expect.soft(Object.keys(facts(rec)).sort(), 'exactly D-321.10\'s fields').toEqual(['added_at', 'added_by_name', 'can_change', 'content_type', 'file_name', 'size']);
    expect.soft([facts(rec).file_name, facts(rec).content_type, facts(rec).can_change], 'name, type, can_change true').toEqual([NAME, PDF, true]);
    expect.soft(/recruitment\/|v-main|https?:\/\//.test(answerText(rec)), 'no key, version or link in the answer').toBe(false);
    expect.soft(String(headerOf(rec, 'cache-control') ?? ''), 'Cache-Control: no-store').toBe('no-store');
    noWrite('Recruiter reads (no events row)', rec);
    const hm = cv('hmA', 'read', K.main, {}, withCvs());
    answer('the role\'s hiring manager reads', hm, 200);
    expect.soft([facts(hm).file_name, facts(hm).can_change], 'the facts, can_change false').toEqual([NAME, false]);
    expect.soft(/recruitment\/|v-main|https?:\/\//.test(answerText(hm)), 'no key, version or link for the hiring manager').toBe(false);
    noWrite('hiring manager reads', hm);
    const none = cv('r1', 'read', K.noRole, {}, world());
    answer('no CV yet', none, 200, { cv: null });
    const refused: [Who, string, string][] = [
      ['panel', K.main, 'a panel member'], ['otherMgr', K.main, 'another manager'], ['empA', K.main, 'an employee'], ['adminA', K.main, 'an admin without Recruiter'],
      ['adminHrA', K.main, 'an admin with HR but no Recruitment tick'], ['staleHm', K.stale, 'the hiring manager the candidate names, while the role names someone else'],
      ['hmA', K.stale, 'the role\'s hiring manager, while the candidate names someone else'], ['hmA', K.noRole, 'the hiring manager of a candidate with no role'],
    ];
    for (const [who, id, what] of refused) {
      const r = cv(who, 'read', id, {}, withCvs());
      answer(`${what} reads`, r, 404, NOT_FOUND);
      noWrite(`${what} reads`, r);
      noS3(`${what} reads`, r);
    }
  });

  test('AC-A7 Open: the CV_OPENED row is written before signing; a 300-second link for the stored key and stored version (versionId on the URL), PDF inline, Word attachment, a cleaned name, no-store; with the view write failing: 500 and no link', () => {
    once(); T();
    const newer = obj(kMain, 'v-main-newer', pdf(1200, 'Z'));
    for (const who of ['r1', 'hmA'] as Who[]) {
      const w = withCvs();
      w.s3![BUCKET]!.push(newer);
      const r = cv(who, 'open', K.main, {}, w);
      answer(`${who} opens`, r, 200);
      const b = bodyOf(r) ?? {};
      expect.soft(Object.keys(b).sort(), `${who}: url and expires_in only`).toEqual(['expires_in', 'url']);
      expect.soft(b.expires_in, `${who}: 300`).toBe(300);
      const s = signsOf(r);
      expect.soft(s.map((c) => [c.op, c.key, c.versionId, c.expiresIn, c.contentType]), `${who}: one GetObject link for the stored key and version, 300 seconds, the stored type`).toEqual([['presign:GetObject', kMain, 'v-main', 300, PDF]]);
      expect.soft(String(b.url ?? '').includes('versionId=v-main') && String(b.url ?? '').startsWith(`https://${BUCKET}.s3.`), `${who}: the link is S3's own and carries versionId=v-main`).toBe(true);
      expect.soft(/^inline/.test(String(s[0]?.disposition ?? '')), `${who}: PDF inline (${s[0]?.disposition})`).toBe(true);
      expect.soft(String(headerOf(r, 'cache-control') ?? ''), `${who}: no-store`).toBe('no-store');
      const view = r.calls.findIndex((c) => c.service === 'dynamodb' && c.op === 'PutItem' && JSON.stringify(c.input ?? {}).includes('CV_OPENED'));
      const sign = r.calls.findIndex((c) => String(c.op).startsWith('presign:'));
      expect.soft(view >= 0 && view < sign, `${who}: the CV_OPENED row is written before the link is signed (${view} < ${sign})`).toBe(true);
      expect.soft(viewsOf(r.tables, A, K.main).map((v) => [v['kind'], v['person_id']]), `${who}: one CV_OPENED row`).toEqual([['CV_OPENED', P[who].userId]]);
    }
    // Word: attachment, and the file name cleaned to A-Z a-z 0-9 . _ - space.
    const kw = keyOf(A, K.main, 43);
    const word = cv('r1', 'open', K.main, {}, world([obj(kw, 'v-w', docx(), DOCX)], [cvRow(A, K.main, kw, 'v-w', { name: 'Ayanda "Zulu"/CV;\r\nX-Bad: 1 é.docx', type: DOCX })]));
    answer('open a Word CV', word, 200);
    const d = String(signsOf(word)[0]?.disposition ?? '');
    expect.soft(/^attachment/.test(d), `Word: attachment (${d})`).toBe(true);
    const shown = /filename\*?=(?:UTF-8'')?"?([^";]*)"?/.exec(d)?.[1] ?? '';
    expect.soft(shown !== '' && /^[A-Za-z0-9._\- ]+$/.test(shown) && shown.endsWith('.docx'), `the name is cleaned (${JSON.stringify(shown)})`).toBe(true);
    expect.soft(signsOf(word)[0]?.contentType, 'the stored Word type').toBe(DOCX);
    // The view write fails: 500, no signing, no link.
    const fail = cv('r1', 'open', K.main, {}, withCvs({ fail: { service: 'dynamodb', ops: ['PutItem'], message: 'nh321 view write failed' } }));
    answer('open with the view write failing', fail, 500);
    expect.soft(signsOf(fail).length, 'no signing call').toBe(0);
    expect.soft(/https?:\/\//.test(answerText(fail)), 'no link in the answer').toBe(false);
  });

  test('AC-A8 Remove: every version under the cv/ prefix goes, then the row, then CV_REMOVED; a DeleteObjects answer with Errors leaves the row and answers 500; no CV: 404; every non-Recruiter gets 403 Forbidden on every write route with no AWS call at all', () => {
    once(); T(6);
    const k2 = keyOf(A, K.main, 44);
    const outside = obj(`recruitment/${A}/candidates/${K.main}X/cv/${ulidOf(45)}`, 'v-sib', pdf());
    const start = () => world([obj(kMain, 'v-main-1', pdf()), obj(kMain, 'v-main', pdf()), obj(k2, 'v-unsaved', pdf()), { Key: k2, VersionId: 'v-marker', DeleteMarker: true }, outside], [cvRow(A, K.main, kMain, 'v-main')]);
    const r = cv('r1', 'remove', K.main, {}, start());
    answer('remove', r, 200);
    expect.soft(everything(r, cvPrefixOf(A, K.main)), 'nothing is left under the prefix (versions and markers)').toEqual([]);
    expect.soft(everything(r).some((o) => o.Key === outside.Key), 'the folder of a candidate whose id starts with this one stays').toBe(true);
    expect.soft(cvOf(r.tables, K.main), 'the CV row is gone').toBeUndefined();
    expect.soft(viewsOf(r.tables, A, K.main).map((v) => [v['kind'], v['person_id']]), 'one CV_REMOVED row').toEqual([['CV_REMOVED', P.r1.userId]]);
    const lastDelete = r.calls.map((c, n) => (c.service === 's3' && /^DeleteObjects?$/.test(c.op) ? n : -1)).reduce((a, b) => Math.max(a, b), -1);
    const rowDelete = r.calls.findIndex((c) => c.service === 'dynamodb' && (c.op === 'DeleteItem' || c.op === 'TransactWriteItems') && JSON.stringify(c.input ?? {}).includes('"S":"CV"'));
    const view = r.calls.findIndex((c) => c.service === 'dynamodb' && c.op === 'PutItem' && JSON.stringify(c.input ?? {}).includes('CV_REMOVED'));
    expect.soft(lastDelete >= 0 && rowDelete > lastDelete && view > rowDelete, `files, then the row, then the audit row (${lastDelete}, ${rowDelete}, ${view})`).toBe(true);
    // A delete error: 500, the row stays.
    const bad = cv('r1', 'remove', K.main, {}, { ...start(), s3FailDelete: { has: ulidOf(44) } });
    answer('remove with a delete error', bad, 500);
    expect.soft(cvOf(bad.tables, K.main)?.['key'], 'the CV row stays').toBe(kMain);
    expect.soft(viewsOf(bad.tables, A, K.main).length, 'no CV_REMOVED row').toBe(0);
    // No CV.
    answer('remove with no CV', cv('r1', 'remove', K.noRole, {}, world()), 404, NOT_FOUND);
    // Every non-Recruiter, on every write route: 403 before any AWS call.
    for (const who of NOT_RECRUITERS) {
      for (const route of WRITES) {
        const id = who === 'staleHm' ? K.stale : K.main;
        const rr = cv(who, route, id, { body: route === 'link' ? linkBody() : route === 'save' ? saveBody(kMain) : undefined }, withCvs());
        answer(`${who} on ${route}`, rr, 403, FORBIDDEN);
        nothingAws(`${who} on ${route}`, rr);
      }
    }
  });

  test('AC-A9 Company walk: company B\'s Recruiter and hiring manager call every route with A\'s candidate, A\'s key and A\'s company id in the body, query and headers: 404, 403 or 400, no S3 call, no signing, no write; a body naming tenant_id, tenantId, candidate_id or role_id answers 400 NOT_ALLOWED before any read', () => {
    once(); T(5);
    const lies = aIdEverywhere(A);
    for (const who of ['recB', 'hmB'] as Who[]) {
      for (const route of [...WRITES, ...READS] as RouteName[]) {
        const body = route === 'link' ? linkBody() : route === 'save' ? saveBody(kMain) : {};
        const r = cv(who, route, K.main, { body, query: lies.query, headers: lies.headers }, withCvs());
        const want = who === 'hmB' && WRITES.includes(route) ? 403 : 404;
        answer(`${who} ${route} on A's candidate`, r, want, want === 403 ? FORBIDDEN : NOT_FOUND);
        noS3(`${who} ${route}`, r);
        noWrite(`${who} ${route}`, r);
        expect.soft(r.calls.filter((c) => c.service === 'dynamodb' && JSON.stringify(c.input ?? {}).includes(`TENANT#${A}`)).map((c) => c.op), `${who} ${route}: nothing is read under company A's key`).toEqual([]);
      }
    }
    // Company B's Recruiter on B's own candidate, with A's company id in the query, the headers and an unlisted body key: every key stays
    // under company B's prefix, and a key under A's prefix is refused before any S3 call.
    const own = { query: lies.query, headers: lies.headers };
    const link = cv('recB', 'link', K.b, { body: { ...linkBody(), company: A }, ...own });
    answer('recB link on B\'s own candidate with A\'s id around it', link, 200);
    expect.soft(String(bodyOf(link)?.key ?? ''), 'the key is under company B\'s prefix').toMatch(new RegExp(`^${cvPrefixOf(B, K.b).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[0-9A-HJKMNP-TV-Z]{26}$`));
    expect.soft(signsOf(link).map((x) => String(x.key ?? x.Key ?? '')).every((k) => k.startsWith(cvPrefixOf(B, K.b))), 'the signed PUT is for that key').toBe(true);
    const aKey = keyOf(A, K.b, 7);
    const lied = cv('recB', 'save', K.b, { body: { ...saveBody(aKey), company: A }, ...own }, world([obj(aKey, 'v-a', pdf())]));
    answer('recB save of a key under company A\'s prefix', lied, 400);
    expect.soft(bodyOf(lied)?.code, 'INVALID_KEY').toBe('INVALID_KEY');
    noS3('recB save of a key under company A\'s prefix', lied);
    const bKey = keyOf(B, K.b, 8);
    const kept = cv('recB', 'save', K.b, { body: { ...saveBody(bKey), company: A }, ...own }, world([obj(bKey, 'v-b', pdf())]));
    answer('recB save of its own key', kept, 200);
    expect.soft(s3Of(kept).flatMap((c) => (c.keys ? c.keys.map((x: any) => x.key) : [c.key ?? c.prefix])).every((k: unknown) => String(k ?? '').startsWith(cvPrefixOf(B, K.b))), 'every S3 call of that save stays under company B\'s prefix').toBe(true);
    for (const k of ['tenant_id', 'tenantId', 'candidate_id', 'role_id']) {
      for (const route of [...WRITES, ...READS] as RouteName[]) {
        const base = route === 'link' ? linkBody() : route === 'save' ? saveBody(kMain) : {};
        const r = cv('r1', route, K.main, { body: { ...base, [k]: k === 'role_id' ? 'role-a-baker-0001' : k === 'candidate_id' ? K.stale : B } }, withCvs());
        answer(`${route} with ${k} in the body`, r, 400);
        expect.soft(bodyOf(r)?.code, `${route} with ${k}: NOT_ALLOWED`).toBe('NOT_ALLOWED');
        nothingAws(`${route} with ${k}`, r);
      }
    }
  });
});

// ================================================================================================ AC-A10 delete with the candidate

test.describe('NH-321 step A · The CV goes with the candidate', () => {
  /** REC-08's removal world, with a CV, an older version and an unsaved upload in the due candidate's folder, and objects that must stay. */
  function removal(extra: World = {}) {
    const w = removalWorld();
    const f = folderOf(A, CID.due);
    const mine = [obj(`${f}cv/${ulidOf(50)}`, 'v-cv-1', pdf()), obj(`${f}cv/${ulidOf(50)}`, 'v-cv-2', pdf()), obj(`${f}cv/${ulidOf(51)}`, 'v-unsaved', pdf())];
    const stay = [
      obj(`recruitment/${A}/candidates/${CID.due}X/cv/${ulidOf(52)}`, 'v-sibling', pdf()), obj(`${folderOf(A, CID.notDue)}cv/${ulidOf(53)}`, 'v-notdue', pdf()),
      obj(`${folderOf(B, CID.bKeep)}cv/${ulidOf(54)}`, 'v-bkeep', pdf()), obj(`${folderOf(B, CID.due)}cv/${ulidOf(55)}`, 'v-b-same-id', pdf()),
    ];
    w.tables[STATE]!.push(cvRow(A, CID.due, `${f}cv/${ulidOf(50)}`, 'v-cv-2'));
    w.s3[BUCKET]!.push(...(mine as any), ...(stay as any));
    return { w: { tables: w.tables, s3: w.s3 as any, now: REC08_NOW, ...extra } as World, mine, stay };
  }
  const job = (w: World) => runEvent(PRIVACY, scheduleEvent(REC08_NOW), w);
  const removeNow = (w: World, id = CID.due) => runEvent(PRIVACY, (() => {
    const e = eventFor('r1', { method: 'POST', route: '/v1/candidates/{id}/remove-now', id, body: { confirm_candidate_id: id } });
    return e;
  })(), w);
  const isMark = (c: any, id: string) => c.service === 'dynamodb' && c.op === 'UpdateItem' && JSON.stringify(c.input?.Key ?? {}).includes(`CANDIDATE#${id}`) && /removing_at/.test(JSON.stringify(c.input ?? {}));
  const deleteAbout = (c: any, id: string) => (c.service === 's3' && /^DeleteObjects?$/.test(c.op)) || (c.service === 'dynamodb' && c.op === 'DeleteItem' && JSON.stringify(c.input?.Key ?? {}).includes(id));
  const rowDeleteOf = (c: any, id: string) => c.service === 'dynamodb' && c.op === 'DeleteItem' && JSON.stringify(c.input?.Key ?? {}).includes(`"S":"CANDIDATE#${id}"`);

  function judge(what: string, r: Run, mine: Obj[], stay: Obj[], id = CID.due) {
    expect.soft(r.error, `${what}: did not throw (${r.error?.message})`).toBeUndefined();
    expect.soft(everything(r, folderOf(A, id)), `${what}: no version (or marker) is left under ${folderOf(A, id)}`).toEqual([]);
    expect.soft(stateRow(r.tables, `CANDIDATE#${id}`, 'SAGA'), `${what}: the candidate is gone`).toBeUndefined();
    expect.soft(stateRow(r.tables, `CANDIDATE#${id}`, 'CV'), `${what}: the CV row is gone`).toBeUndefined();
    expect.soft(stay.filter((o) => !everything(r).some((x) => x.Key === o.Key && x.VersionId === o.VersionId)).map((o) => o.Key), `${what}: no object of another candidate or company is deleted`).toEqual([]);
    const listed = s3Of(r).filter((c) => c.op === 'ListObjectVersions').map((c) => String(c.prefix));
    const deleted = deletedOf(r).map((x) => x.split('@')[0]!);
    for (const o of stay) {
      expect.soft(listed.filter((p) => o.Key.startsWith(p) && p.includes('/candidates/')), `${what}: no list reaches ${o.Key}`).toEqual([]);
      expect.soft(deleted.includes(o.Key), `${what}: ${o.Key} is never deleted`).toBe(false);
    }
    const mark = r.calls.findIndex((c) => isMark(c, id));
    const firstDelete = r.calls.findIndex((c) => deleteAbout(c, id));
    expect.soft(mark >= 0 && mark < firstDelete, `${what}: removing_at is set on SAGA before the first delete (${mark} < ${firstDelete})`).toBe(true);
    const firstRow = r.calls.findIndex((c) => rowDeleteOf(c, id));
    const deletedBeforeRows = r.calls.slice(0, firstRow < 0 ? r.calls.length : firstRow).flatMap((c) => (c.service === 's3' && c.op === 'DeleteObjects' ? (c.keys ?? []).map((k: any) => `${k.key}@${k.versionId}`) : []));
    expect.soft(mine.filter((o) => !deletedBeforeRows.includes(`${o.Key}@${o.VersionId}`)).map((o) => `${o.Key}@${o.VersionId}`), `${what}: every version in the folder is deleted before the first row of the candidate`).toEqual([]);
  }

  test('AC-A10 The daily job: the due candidate\'s CV folder (CV, old version, unsaved upload, and a file put in during step (e)) is emptied before its rows go, marked removing_at first; counts.files includes them; nothing of another candidate or company is listed or deleted', () => {
    once(); T();
    const late = { bucket: BUCKET, Key: `${folderOf(A, CID.due)}cv/${ulidOf(56)}`, VersionId: 'v-late', ContentType: PDF, Body: pdf().toString('base64') };
    const { w, mine, stay } = removal({ onCall: [{ match: { service: 'dynamodb', op: 'DeleteItem', has: `"S":"CANDIDATE#${CID.due}"` }, add: [late] }] });
    const r = job(w);
    judge('the daily job', r, mine, stay);
    expect.soft(everything(r).some((o) => o.Key === late.Key), 'the file put in during step (e) is gone when the run ends').toBe(false);
    const log = rowsOf(r.tables, REMOVALS).filter((x) => x['PK'] === `TENANT#${A}`);
    expect.soft(log.length, 'one removal log row for company A').toBe(1);
    // REC-08 counts the versions it deletes (not markers): the due offer's three letter versions, plus the folder's.
    expect.soft(log[0]?.['counts']?.['files'], 'counts.files is the offer letters (3) plus the CV folder\'s versions (3, and the one put in during the run)').toBe(3 + mine.length + 1);
  });

  test('AC-A10 Remove now: the same folder is emptied before the rows, marked first; a failed S3 delete leaves the candidate with removal_failed_at and the next run finishes', () => {
    once(); T(4);
    const { w, mine, stay } = removal();
    const r = removeNow(w);
    expect.soft(statusOf(r), `remove-now (${say(r)})`).toBe(200);
    judge('remove now', r, mine, stay);
    // A delete error inside the candidate's folder.
    const f = removal({ s3FailDelete: { has: `/candidates/${CID.due}/cv/`, times: 1 } });
    const first = job(f.w);
    const saga = stateRow(first.tables, `CANDIDATE#${CID.due}`, 'SAGA');
    expect.soft(saga, 'after a failed delete the candidate row stays').toBeTruthy();
    expect.soft(typeof saga?.['removal_failed_at'], 'with removal_failed_at').toBe('string');
    expect.soft(stateRow(first.tables, `CANDIDATE#${CID.due}`, 'CV'), 'and its CV row (no row goes before the files)').toBeTruthy();
    const second = job(after(first, { now: REC08_NOW }));
    judgeAfterRetry(second, f.stay);
  });
  function judgeAfterRetry(r: Run, stay: Obj[]) {
    expect.soft(everything(r, folderOf(A, CID.due)), 'the next run empties the folder').toEqual([]);
    expect.soft(stateRow(r.tables, `CANDIDATE#${CID.due}`, 'SAGA'), 'and removes the candidate').toBeUndefined();
    expect.soft(stay.filter((o) => !everything(r).some((x) => x.Key === o.Key)).map((o) => o.Key), 'and nothing else').toEqual([]);
  }

  test('AC-A10 The daily re-sweep: a file put after the run into the folder of a candidate tombstoned within 2 days is gone after the next run, for a company with Recruitment on or off; a tombstone older than 2 days is not listed', () => {
    once(); T();
    const w = removalWorld();
    const tomb = (t: string, id: string, at: string) => av({ PK: `TENANT#${t}#REMOVED`, SK: id, tenant_id: t, candidate_id: id, removed_at: at, basis: 'REQUESTED', stage_at_removal: 'NOT_HIRED' });
    const recent = 'CAND-01NH321RECENTXXXXXXXXXXX'.slice(0, 31);
    const old = 'CAND-01NH321OLDTOMBXXXXXXXXXX'.slice(0, 31);
    const offRecent = 'CAND-01NH321OFFRECENTXXXXXXX'.slice(0, 31);
    w.tables[STATE]!.push(tomb(A, recent, '2026-11-14T03:00:00.000Z'), tomb(A, old, '2026-11-12T00:30:00.000Z'), tomb(C_OFF, offRecent, '2026-11-14T03:00:00.000Z'));
    const late = [obj(`${folderOf(A, recent)}cv/${ulidOf(60)}`, 'v-late-a', pdf()), obj(`${folderOf(C_OFF, offRecent)}cv/${ulidOf(61)}`, 'v-late-off', pdf())];
    const oldFile = obj(`${folderOf(A, old)}cv/${ulidOf(62)}`, 'v-old', pdf());
    w.s3[BUCKET]!.push(...(late as any), oldFile as any);
    const r = job({ tables: w.tables, s3: w.s3 as any, now: REC08_NOW });
    expect.soft(r.error, `the run did not throw (${r.error?.message})`).toBeUndefined();
    expect.soft(everything(r, folderOf(A, recent)), 'company A (Recruitment on): the late file is gone').toEqual([]);
    expect.soft(everything(r, folderOf(C_OFF, offRecent)), 'company C (Recruitment off): the late file is gone too (S-14)').toEqual([]);
    expect.soft(everything(r).some((o) => o.Key === oldFile.Key), 'the folder of a tombstone older than 2 days is left').toBe(true);
    expect.soft(s3Of(r).filter((c) => c.op === 'ListObjectVersions' && String(c.prefix).includes(old)).length, 'and never listed').toBe(0);
  });

  test('AC-A10 A company with Recruitment off still has its due candidate and its CV folder removed, with every other check unchanged (D-321.21)', () => {
    once(); T();
    const { w, stay } = removal();
    const offFile = obj(`${folderOf(C_OFF, CID.offDue)}cv/${ulidOf(63)}`, 'v-off', pdf());
    w.s3![BUCKET]!.push(offFile);
    const r = job(w);
    expect.soft(r.error, `the run did not throw (${r.error?.message})`).toBeUndefined();
    expect.soft(stateRow(r.tables, `CANDIDATE#${CID.offDue}`, 'SAGA'), 'company C\'s due candidate is removed').toBeUndefined();
    expect.soft(stateRow(r.tables, `TENANT#${C_OFF}#REMOVED`, CID.offDue), 'with its tombstone').toBeTruthy();
    expect.soft(everything(r, folderOf(C_OFF, CID.offDue)), 'and its CV folder').toEqual([]);
    for (const id of [CID.notDue, CID.tomorrow, CID.hired, CID.live, CID.open]) expect.soft(stateRow(r.tables, `CANDIDATE#${id}`, 'SAGA'), `A's ${id} stays (the other checks are unchanged)`).toBeTruthy();
    expect.soft(stay.filter((o) => !everything(r).some((x) => x.Key === o.Key)).map((o) => o.Key), 'nothing else is deleted').toEqual([]);
  });

  test('AC-A10 The rules engine: a SAGA image carrying removing_at writes nothing and reads nothing (no snapshot, flag, draft or notification); the same image without it still writes its snapshot', () => {
    once(); T();
    const t = world9();
    const run = (image: Record<string, any>) => {
      const ev = { Records: [{ eventID: 'nh321-0', eventName: 'MODIFY', dynamodb: { NewImage: image } }] };
      const tt = structuredClone(t);
      return { r: (require('./support/rec-09/world') as typeof import('./support/rec-09/world')).invoke('evaluateIntelligenceRules', ev, tt), before: tt };
    };
    const sagaRow = (t[TABLE9.state] ?? []).find((x: any) => x['PK']?.['S'] === `CANDIDATE#${K9.late}` && x['SK']?.['S'] === 'SAGA')!;
    expect(sagaRow, 'REC-09\'s late candidate exists').toBeTruthy();
    const control = run(sagaRow);
    expect.soft(control.r.error, `control did not throw (${control.r.error?.message})`).toBeUndefined();
    expect.soft(stateRow9(control.r.tables, `TENANT#${A9}#SNAP`, `CAND#${K9.late}`), 'control: the image without removing_at writes its snapshot').toBeTruthy();
    const marked = run({ ...sagaRow, removing_at: { S: '2026-11-23T08:00:00.000Z' } });
    expect.soft(marked.r.error, `marked did not throw (${marked.r.error?.message})`).toBeUndefined();
    expect.soft(stateRow9(marked.r.tables, `TENANT#${A9}#SNAP`, `CAND#${K9.late}`), 'marked: no snapshot row').toBeUndefined();
    expect.soft(marked.r.calls.filter((c: any) => c.service !== 'log').map((c: any) => `${c.service} ${c.op ?? ''}`), 'marked: no read, no write, no notification, no call of any kind').toEqual([]);
    expect.soft(same(marked.r.tables, marked.before), 'marked: every table is as before (no flag, draft, DRAFTMARK or notification row)').toBe(true);
    // Any later MODIFY of that SAGA during the removal (removal_failed_at, a Recruiter's edit) is skipped the same way.
    const later = run({ ...sagaRow, removing_at: { S: '2026-11-23T08:00:00.000Z' }, removal_failed_at: { S: '2026-11-23T08:00:01.000Z' }, phone: { S: '+27 82 555 0199' } });
    expect.soft(later.r.calls.filter((c: any) => c.service !== 'log').length, 'a later change of a SAGA being removed makes no call either').toBe(0);
    expect.soft(same(later.r.tables, later.before), 'and writes nothing').toBe(true);
    void rowsOf9;
  });
});

// ================================================================================================ AC-A11 to AC-A14

test.describe('NH-321 step A · No AI, exact permissions, logs, paused and module off', () => {
  test('AC-A11 No AI: the new role has no bedrock, textract or comprehend action; no S3 notification filter matches recruitment/; CANDIDATE_FIELDS is unchanged; outside the two functions no lambda/ file names /candidates/ with /cv/', () => {
    once();
    const tf = text('infra/candidate-cv.tf');
    expect(/resource\s+"aws_iam_role"\s+"candidate_cv"/.test(tf), 'aws_iam_role.candidate_cv exists in infra/candidate-cv.tf').toBe(true);
    const policy = blocks([join(REPO, 'infra', 'candidate-cv.tf')], 'resource').find((b) => b.labels[0] === 'aws_iam_role_policy' && b.labels[1] === 'candidate_cv');
    expect(policy, 'its policy exists').toBeTruthy();
    expect.soft(/bedrock|textract|comprehend|rekognition|sagemaker/i.test(stripComments(policy!.body)), 'no AI action in the role').toBe(false);
    // No bucket notification in either stack can fire for a key starting recruitment/.
    for (const stack of ['infra', 'talent-flow-infra']) {
      const files = readdirSync(join(REPO, stack)).filter((f) => f.endsWith('.tf')).map((f) => join(REPO, stack, f));
      for (const b of blocks(files, 'resource').filter((x) => x.labels[0] === 'aws_s3_bucket_notification')) {
        for (const m of stripComments(b.body).matchAll(/(lambda_function|queue|topic)\s*\{([\s\S]*?)\}/g)) {
          const prefix = /filter_prefix\s*=\s*"([^"]*)"/.exec(m[2]!)?.[1] ?? '';
          const hits = 'recruitment/x'.startsWith(prefix) || prefix.startsWith('recruitment/');
          expect.soft(hits, `${stack} ${b.labels[1]}: the ${m[1]} filter "${prefix}" never matches recruitment/`).toBe(false);
        }
      }
    }
    const reads = text('lambda/talentFlowAiChat/recruitment-reads.mjs');
    const fields = /CANDIDATE_FIELDS\s*=\s*(\[[\s\S]*?\]|Object\.freeze\(\[[\s\S]*?\]\))/.exec(reads)?.[1] ?? '';
    expect.soft(fields !== '' && !/cv|file|key|resume/i.test(fields), `CANDIDATE_FIELDS names no CV, file or key field (${fields.slice(0, 200)})`).toBe(true);
    const ai = text('lambda/shared/recruitment-ai-tools.mjs');
    expect.soft(/\bcv\b|\/cv\//i.test(ai), 'recruitment-ai-tools.mjs names no CV').toBe(false);
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      if (f === 'node_modules' || f.startsWith('.')) return [];
      return statSync(p).isDirectory() ? walk(p) : /\.(m?js|cjs|ts|py)$/.test(f) ? [p] : [];
    });
    const names = walk(join(REPO, 'lambda')).filter((p) => !/lambda\/(candidateCv|recruitmentPrivacy)\//.test(p)).filter((p) => { const s = readFileSync(p, 'utf8'); return s.includes('/candidates/') && s.includes('/cv/'); });
    expect.soft(names.map((p) => relative(REPO, p)), 'no other lambda/ file names /candidates/ together with /cv/').toEqual([]);
  });

  test('AC-A12 Permissions exactly: the candidateCv role trusts Lambda only; its one policy holds exactly AC-A12\'s ten lines; allow/nh-321.json declares exactly those policy lines; no KMS grant and no infra/kms.tf change', () => {
    once();
    const B_ = '${aws_s3_bucket.document_uploads.arn}';
    const S = 'arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-state';
    const Rr = 'arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-roles';
    const KEY = 'module.kms_pii.key_arn';
    const VIA_S3 = '{"StringEquals":{"kms:EncryptionContext:aws:s3:arn":"aws_s3_bucket.document_uploads.arn","kms:ViaService":"s3.${var.aws_region}.amazonaws.com"}}';
    const VIA_DB = '{"StringEquals":{"kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.tenants.name","kms:ViaService":"dynamodb.${var.aws_region}.amazonaws.com"}}';
    const LIST = '{"StringLike":{"s3:prefix":"recruitment/*/candidates/*/cv/"}}';
    const LOG = 'arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/candidateCv:*';
    const want = [
      ...['s3:PutObject', 's3:GetObject', 's3:GetObjectVersion', 's3:DeleteObject', 's3:DeleteObjectVersion'].map((a) => `Allow ${a} ${B_}/recruitment/*/candidates/*/cv/* null`),
      `Allow s3:ListBucketVersions aws_s3_bucket.document_uploads.arn ${LIST}`,
      ...['kms:GenerateDataKey', 'kms:Decrypt'].map((a) => `Allow ${a} ${KEY} ${VIA_S3}`),
      ...['kms:Decrypt', 'kms:DescribeKey'].map((a) => `Allow ${a} ${KEY} ${VIA_DB}`),
      'Allow dynamodb:GetItem aws_dynamodb_table.tenants.arn null',
      ...['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem'].map((a) => `Allow ${a} ${S} null`),
      `Allow dynamodb:GetItem ${Rr} null`,
      ...['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'].map((a) => `Allow ${a} data.aws_kms_key.talent_flow.arn null`),
      ...['logs:CreateLogStream', 'logs:PutLogEvents'].map((a) => `Allow ${a} ${LOG} null`),
      ...['xray:PutTraceSegments', 'xray:PutTelemetryRecords'].map((a) => `Allow ${a} * null`),
    ].sort();
    const iam = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const lines = (owner: string): string[] => (iam.owners?.[owner]?.lines ?? []).map((l: any) => (typeof l === 'string' ? l : l.line ?? JSON.stringify(l)));
    const policy = lines('infra/aws_iam_role_policy.candidate_cv');
    expect(policy.filter((l) => /^(Allow|Deny) /.test(l)).sort(), 'aws_iam_role_policy.candidate_cv holds exactly AC-A12\'s lines 1 to 10').toEqual(want);
    expect.soft(policy.filter((l) => /^role = /.test(l)), 'the policy sits on the candidateCv role').toEqual(['role = aws_iam_role.candidate_cv.name']);
    expect.soft(lines('infra/aws_iam_role.candidate_cv').filter((l) => l.startsWith('assume_role_policy')), 'the role trusts lambda.amazonaws.com with sts:AssumeRole only').toEqual(['assume_role_policy: Allow sts:AssumeRole - null principal={"Service":"lambda.amazonaws.com"}']);
    expect.soft(Object.keys(iam.owners ?? {}).filter((o) => /candidate_cv/.test(o) && /aws_iam_role_policy|aws_iam_policy\b|policy_attachment/.test(o)), 'one policy, no other policy or attachment on the role').toEqual(['infra/aws_iam_role_policy.candidate_cv']);
    const allow = JSON.parse(text('pepla-web/e2e/acceptance/allow/nh-321.json'));
    expect.soft(allow.card, 'allow/nh-321.json is this card\'s').toBe('nh-321');
    expect.soft((allow.iam ?? []).filter((x: any) => x.role === 'infra/aws_iam_role_policy.candidate_cv').map((x: any) => x.line).filter((l: string) => /^(Allow|Deny) /.test(l)).sort(), 'its candidate_cv policy statement lines equal lines 1 to 10').toEqual(want);
    expect.soft((allow.iam ?? []).filter((x: any) => !/candidate_cv/.test(x.role)).map((x: any) => x.role), 'it declares nothing outside the candidateCv resources').toEqual([]);
    expect.soft(allow.files ?? [], 'no watched-file declaration (infra/kms.tf is not changed)').toEqual([]);
    const tfAll = ['infra', 'talent-flow-infra'].flatMap((s) => readdirSync(join(REPO, s)).filter((f) => f.endsWith('.tf')).map((f) => readFileSync(join(REPO, s, f), 'utf8'))).join('\n');
    expect.soft(/resource\s+"aws_kms_grant"[^{]*\{[^}]*candidate_cv/.test(tfAll), 'no KMS grant for the role').toBe(false);
    const base = baseCommit();
    const kmsDiff = execFileSync('git', ['diff', base, '--', 'infra/kms.tf'], { cwd: REPO, encoding: 'utf8' });
    // Child lock nh-396.1: on the pull request that brings NH-396 step A in, infra/kms.tf with step A's three lines taken out once each must be
    // develop's file byte for byte; nh-396.spec.ts AC-A18 judges the three lines.
    const onlyNh396 = kmsDiff !== '' && withoutNh396KmsLines(text('infra/kms.tf')) === execFileSync('git', ['show', `${base}:infra/kms.tf`], { cwd: REPO, encoding: 'utf8' });
    // Child lock nh-443.1: on the pull request that brings NH-443 in, infra/kms.tf with adminUpdateUser's one read-list line (and its comment) taken
    // out once must be develop's file byte for byte; nh-443.spec.ts AC-1 judges the line.
    const onlyNh443 = kmsDiff !== '' && withoutNh443KmsLine(text('infra/kms.tf')) === execFileSync('git', ['show', `${base}:infra/kms.tf`], { cwd: REPO, encoding: 'utf8' });
    // Child lock nh-403.1: the same for NH-403's two read-list lines (and their comment); nh-403.spec.ts AC-9 judges them.
    const onlyNh403 = kmsDiff !== '' && withoutNh403KmsLines(text('infra/kms.tf')) === execFileSync('git', ['show', `${base}:infra/kms.tf`], { cwd: REPO, encoding: 'utf8' });
    // Child lock nh-545.1: the same for NH-545's one read-list line (and its comment); nh-545.spec.ts AC-8 judges it.
    const onlyNh545 = kmsDiff !== '' && withoutNh545KmsLine(text('infra/kms.tf')) === execFileSync('git', ['show', `${base}:infra/kms.tf`], { cwd: REPO, encoding: 'utf8' });
    expect.soft(onlyNh396 || onlyNh443 || onlyNh403 || onlyNh545 ? '' : kmsDiff, `infra/kms.tf is as on develop (${base.slice(0, 8)})`).toBe('');
    expect.soft(/candidate_cv|candidateCv/.test(text('infra/kms.tf')), 'infra/kms.tf names no candidateCv role').toBe(false);
  });

  test('AC-A13 Logs: across every route and outcome, no log line holds a file name, key, link, version, candidate name, email or phone; each call logs a line with the company id and the route', () => {
    once(); T(4);
    const k = keyOf(A, K.main, 70);
    const runs: [string, Run][] = [];
    const add = (what: string, r: Run) => { runs.push([what, r]); return r; };
    add('link', cv('r1', 'link', K.main, { body: linkBody() }));
    const saved = add('save', cv('r1', 'save', K.main, { body: saveBody(k) }, world([obj(k, 'v-log', pdf())])));
    add('read', cv('hmA', 'read', K.main, {}, after(saved, { s3Iam: 'cv' })));
    add('open', cv('r1', 'open', K.main, {}, after(saved, { s3Iam: 'cv' })));
    add('refused file', cv('r1', 'save', K.main, { body: saveBody(keyOf(A, K.main, 71)) }, world([obj(keyOf(A, K.main, 71), 'v-bad', Buffer.from('MZ not a pdf'))])));
    add('bad key', cv('r1', 'save', K.main, { body: saveBody('recruitment/x') }));
    add('not found', cv('panel', 'read', K.main, {}, after(saved, { s3Iam: 'cv' })));
    add('forbidden', cv('empA', 'remove', K.main));
    add('old not removed', cv('r1', 'save', K.main, { body: saveBody(keyOf(A, K.main, 72)) }, { ...world([obj(k, 'v-log', pdf()), obj(keyOf(A, K.main, 72), 'v-new', pdf())], [cvRow(A, K.main, k, 'v-log')]), s3FailDelete: { has: ulidOf(70) } }));
    add('remove', cv('r1', 'remove', K.main, {}, after(saved, { s3Iam: 'cv' })));
    const forbidden = [NAME, 'Ayanda', 'Zulu', NAMES[K.main]!, 'recruitment/', 'https://', ulidOf(70), ulidOf(71), ulidOf(72), 'v-log', 'v-bad', 'v-new', '@bakery-a.example', '@mail.example', '+27', '082 555'];
    for (const [what, r] of runs) {
      const lines = logLines(r);
      for (const bad of forbidden) expect.soft(lines.filter((l) => l.includes(bad)), `${what}: no log line holds "${bad}"`).toEqual([]);
      expect.soft(lines.some((l) => l.includes(A) && /\/v1\/candidates\/\{id\}\/cv/.test(l)), `${what}: a log line with the company id and the route (${JSON.stringify(lines).slice(0, 400)})`).toBe(true);
    }
    expect.soft(logLines(runs.find(([w]) => w === 'old not removed')![1]).some((l) => l.includes('CV_OLD_NOT_REMOVED')), 'a failed delete of an old version logs CV_OLD_NOT_REMOVED (the alarm\'s word)').toBe(true);
    expect.soft(statusOf(runs.find(([w]) => w === 'old not removed')![1]), 'and still answers 200').toBe(200);
  });

  test('AC-A14 A paused company\'s write routes answer 403 "Company paused" before any AWS call (company A and company B callers); with Recruitment off every route answers 403 Forbidden', () => {
    once(); T(3);
    for (const who of ['r1', 'recB'] as Who[]) {
      for (const route of WRITES) {
        const r = cv(who, route, who === 'r1' ? K.main : K.b, { body: route === 'link' ? linkBody() : route === 'save' ? saveBody(keyOf(P[who].c, who === 'r1' ? K.main : K.b, 80)) : undefined, claims: { company_paused: 'true' } });
        answer(`${who} ${route} while paused`, r, 403, { error: 'Company paused' });
        nothingAws(`${who} ${route} while paused`, r);
      }
    }
    for (const route of [...WRITES, ...READS] as RouteName[]) {
      const r = cv('recOff', route, K.off, { body: route === 'link' ? linkBody() : route === 'save' ? saveBody(keyOf(C_OFF, K.off, 81)) : undefined }, world([obj(keyOf(C_OFF, K.off, 81), 'v-off', pdf())]));
      answer(`${route} with Recruitment off`, r, 403, FORBIDDEN);
      noS3(`${route} with Recruitment off`, r);
      noWrite(`${route} with Recruitment off`, r);
    }
  });

  test('AC-A15 (guard, text) the Terraform: candidateCv in infra/candidate-cv.tf with the five TalentFlow routes on the JWT authorizer, its settings, its log group, the CV_OLD_NOT_REMOVED alarm, candidateCv in lambda_names of infra/alarms.tf and infra/dashboards.tf, and the five operations in the API description', () => {
    once();
    const file = join(REPO, 'infra', 'candidate-cv.tf');
    expect(existsSync(file), 'infra/candidate-cv.tf exists').toBe(true);
    const res = blocks([file], 'resource');
    const fn = res.find((b) => b.labels[0] === 'aws_lambda_function');
    expect(fn, 'a Lambda').toBeTruthy();
    const a = attributes(fn!.body);
    expect.soft(a.get('function_name'), 'named candidateCv').toBe('"candidateCv"');
    expect.soft(a.get('role'), 'running as aws_iam_role.candidate_cv').toBe('aws_iam_role.candidate_cv.arn');
    const body = stripComments(fn!.body).replace(/\s+/g, '');
    for (const s of ['TENANTS_TABLE', 'STATE_TABLE_NAME', 'ROLES_TABLE_NAME']) expect.soft(body.includes(`${s}=`), `setting ${s}`).toBe(true);
    expect.soft(body.includes('local.upload_bucket_env'), 'merged with local.upload_bucket_env').toBe(true);
    expect.soft(/UPLOAD_BUCKET=/.test(body), 'no UPLOAD_BUCKET of its own (prod falls back in code)').toBe(false);
    const routes = res.filter((b) => b.labels[0] === 'aws_apigatewayv2_route').map((b) => attributes(b.body));
    expect.soft(routes.map((r) => (r.get('route_key') ?? '').replace(/"/g, '')).sort(), 'the five routes (attribute values come without spaces)').toEqual(['DELETE /v1/candidates/{id}/cv', 'GET /v1/candidates/{id}/cv', 'POST /v1/candidates/{id}/cv/open', 'POST /v1/candidates/{id}/cv/upload-link', 'PUT /v1/candidates/{id}/cv'].map((x) => x.replace(/ /g, '')).sort());
    expect.soft(routes.every((r) => r.get('api_id') === 'data.aws_apigatewayv2_api.talent_flow_api.id' && r.get('authorization_type') === '"JWT"' && r.get('authorizer_id') === 'local.talent_flow_cognito_authorizer_id'), 'each on the TalentFlow API with the JWT authorizer').toBe(true);
    const src = stripComments(readFileSync(file, 'utf8'));
    expect.soft(/\/aws\/lambda\/candidateCv/.test(src), 'its log group').toBe(true);
    expect.soft(/aws_cloudwatch_log_metric_filter[\s\S]*CV_OLD_NOT_REMOVED/.test(src) && /aws_cloudwatch_metric_alarm/.test(src), 'a metric filter and alarm on CV_OLD_NOT_REMOVED').toBe(true);
    expect.soft(/aws_s3_bucket_notification|aws_kms_grant|bedrock|textract/i.test(src), 'no notification, grant or AI').toBe(false);
    for (const f of ['infra/alarms.tf', 'infra/dashboards.tf']) {
      const list = /lambda_names\s*=\s*\[([\s\S]*?)\]/.exec(stripComments(text(f)))?.[1] ?? '';
      expect.soft(list.includes('"candidateCv"'), `${f}: candidateCv in lambda_names`).toBe(true);
    }
    // The API description (as the NH-375 lock found, the route check and the generated types are where builders slip): the five operations,
    // each signed in (CognitoJWT), x-tenant token, a 403 answer; the route check passes; openapi.d.ts is what npm run api:types makes.
    const routeCheck = (() => { try { execFileSync('node', [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }); return ''; } catch (e: any) { return String(e.stderr ?? e.message).slice(-600); } })();
    expect.soft(routeCheck, 'scripts/ci/routes-match-openapi.mjs passes').toBe('');
    const spec = JSON.parse(execFileSync('python3', ['-c', 'import sys,json,yaml;print(json.dumps(yaml.safe_load(open(sys.argv[1]))))', join(REPO, 'api', 'openapi.yaml')], { encoding: 'utf8', maxBuffer: 1 << 28 }));
    for (const [m, path] of [['post', '/v1/candidates/{id}/cv/upload-link'], ['put', '/v1/candidates/{id}/cv'], ['get', '/v1/candidates/{id}/cv'], ['post', '/v1/candidates/{id}/cv/open'], ['delete', '/v1/candidates/{id}/cv']] as const) {
      const op = spec.paths?.[path]?.[m];
      expect.soft(!!op, `api/openapi.yaml: ${m.toUpperCase()} ${path}`).toBe(true);
      expect.soft(JSON.stringify(op?.security) === JSON.stringify([{ CognitoJWT: [] }]) && op?.['x-tenant'] === 'token' && !!op?.responses?.['403'], `${m.toUpperCase()} ${path}: signed in, company from the token, a 403 answer`).toBe(true);
    }
    const dir = join(REPO, 'pepla-web', 'e2e', 'acceptance', '.output', 'nh-321-types');
    mkdirSync(dir, { recursive: true });
    execFileSync('node', [join(REPO, 'pepla-web', 'node_modules', 'openapi-typescript', 'bin', 'cli.js'), '../api/openapi.yaml', '-o', join(dir, 'openapi.d.ts')], { cwd: join(REPO, 'pepla-web'), stdio: 'pipe' });
    expect.soft(readFileSync(join(dir, 'openapi.d.ts'), 'utf8') === text('pepla-web/src/app/core/api/openapi.d.ts'), 'the committed openapi.d.ts is what npm run api:types makes').toBe(true);
  });
});

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 256 * 1024 * 1024 }).trim();
function baseCommit(): string {
  for (const ref of ['origin/develop', 'develop']) { try { return git('merge-base', 'HEAD', ref); } catch { /* next */ } }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}

// ================================================================================================ AC-A15 on pepla-dev

test.describe('NH-321 step A · On pepla-dev', () => {
  const devIds = () => JSON.parse(readFileSync(join(__dirname, 'support', 'rec-08', 'dev-ids.json'), 'utf8')) as Record<string, any>;
  async function dev(page: import('@playwright/test').Page) {
    const env = (k: string) => process.env[k] ?? '';
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const oldEnv = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(oldEnv) ? readFileSync(oldEnv, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'the TalentFlow API address is written for pepla-dev').toMatch(/^https:\/\//);
    const signIn = async (p: string) => {
      expect(env(`${p}_EMAIL`) && env(`${p}_PASSWORD`), `the ${p} test login is set`).toBeTruthy();
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: env(`${p}_EMAIL`), PASSWORD: env(`${p}_PASSWORD`) } }),
      });
      expect(r.status(), `${p} signs in at Cognito`).toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const ask = (token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      page.request.fetch(`${tfApi}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, data: body === undefined ? undefined : JSON.stringify(body), failOnStatusCode: false });
    const aws = (args: string[]) => JSON.parse(execFileSync('aws', [...args, '--region', region, '--output', 'json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) || '{}');
    const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'));
    return { signIn, ask, aws, claims };
  }

  test('AC-A15 @pepla-dev A CV on the real bucket: upload, open (same bytes, versionId), a second PUT through the same link is never served, replace with Word, four audit kinds, an unused key is INVALID_KEY, remove leaves no version; a candidate removed with Remove now leaves no version', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers every rule above.');
    test.setTimeout(6 * 60_000);
    const { signIn, ask, aws, claims } = await dev(page);
    const ids = devIds();
    const bucket = String(ids['bucket']);
    const hr = await signIn('E2E_HR');
    const tenant = String(claims(hr).tenant_id ?? '');
    const person = String(claims(hr).user_id ?? claims(hr).sub);
    expect(tenant, 'the Recruiter login carries its company').toMatch(/^ten_/);
    const run = `${testInfo.project.name === 'desktop-1280' ? 'd' : 'p'}${Date.now()}`;
    const newCandidate = async (n: string) => {
      const made = await ask(hr, 'POST', '/v1/candidates', { first_name: 'Rec', last_name: 'Seed-Removal', email: `nh321.${n}.${run}@example.com`, role_id: String(ids['role']), phone: '082 555 0321', source: 'Referral', idempotencyKey: `nh321-${n}-${run}` });
      expect(made.status(), `HR adds a robot candidate (${await made.text()})`).toBe(201);
      return String(((await made.json()) as any).candidateId);
    };
    const upload = async (id: string, bytes: Buffer, type: string, name: string) => {
      const l = await ask(hr, 'POST', `/v1/candidates/${id}/cv/upload-link`, { file_name: name, content_type: type, file_size: bytes.length });
      expect(l.status(), `upload link (${await l.text()})`).toBe(200);
      const link = (await l.json()) as any;
      const put = await page.request.put(link.upload_url, { data: bytes, headers: { 'content-type': type }, failOnStatusCode: false, maxRetries: 3 });
      expect(put.status(), `the PUT to the signed link (${await put.text()})`).toBe(200);
      return link as { upload_url: string; key: string };
    };
    const save = (id: string, key: string, name: string) => ask(hr, 'PUT', `/v1/candidates/${id}/cv`, { key, file_name: name });
    const open = async (id: string) => {
      const o = await ask(hr, 'POST', `/v1/candidates/${id}/cv/open`);
      expect(o.status(), `open (${await o.text()})`).toBe(200);
      const url = String(((await o.json()) as any).url);
      expect(url, 'the link carries versionId').toContain('versionId=');
      const got = await page.request.get(url, { failOnStatusCode: false });
      expect(got.status(), 'the link answers').toBe(200);
      return Buffer.from(await got.body());
    };
    const left = (prefix: string) => { const v = aws(['s3api', 'list-object-versions', '--bucket', bucket, '--prefix', prefix]); return [...(v.Versions ?? []), ...(v.DeleteMarkers ?? [])]; };

    const id = await newCandidate('cv');
    const first = pdf(1200, 'F');
    const link = await upload(id, first, PDF, 'Robot CV.pdf');
    const s1 = await save(id, link.key, 'Robot CV.pdf');
    expect(s1.status(), `save (${await s1.text()})`).toBe(200);
    expect((await open(id)).equals(first), 'open gives back the same bytes').toBe(true);
    // A second PUT through the same link, after the save: never served.
    const second = pdf(1200, 'S');
    const again = await page.request.put(link.upload_url, { data: second, headers: { 'content-type': PDF }, failOnStatusCode: false, maxRetries: 3 });
    expect(again.status(), 'the link still takes a second PUT within 15 minutes').toBe(200);
    expect((await open(id)).equals(first), 'open still gives the first bytes').toBe(true);
    // Replace with Word.
    const word = docx();
    const wl = await upload(id, word, DOCX, 'Robot CV.docx');
    const s2 = await save(id, wl.key, 'Robot CV.docx');
    expect(s2.status(), `replace with Word (${await s2.text()})`).toBe(200);
    expect((await open(id)).equals(word), 'open gives the Word bytes').toBe(true);
    // An unused key under the candidate's own cv/ prefix: the real bucket answers 403 on HeadObject; the route answers 400 INVALID_KEY.
    const unused = `recruitment/${tenant}/candidates/${id}/cv/01JF0000000000000000000321`;
    const u = await save(id, unused, 'Robot CV.pdf');
    expect([u.status(), ((await u.json()) as any).code], 'an unused key: 400 INVALID_KEY').toEqual([400, 'INVALID_KEY']);
    // The audit rows (the views route is admin-only; the rows are read directly).
    const viewRows = (aws(['dynamodb', 'query', '--table-name', 'talent-flow-state', '--consistent-read', '--key-condition-expression', 'PK = :p', '--expression-attribute-values', JSON.stringify({ ':p': { S: `TENANT#${tenant}#VIEWS#${id}` } })]).Items ?? []) as any[];
    const rm = await ask(hr, 'DELETE', `/v1/candidates/${id}/cv`);
    expect(rm.status(), `remove (${await rm.text()})`).toBe(200);
    const viewRows2 = (aws(['dynamodb', 'query', '--table-name', 'talent-flow-state', '--consistent-read', '--key-condition-expression', 'PK = :p', '--expression-attribute-values', JSON.stringify({ ':p': { S: `TENANT#${tenant}#VIEWS#${id}` } })]).Items ?? []) as any[];
    const kinds = new Set([...viewRows, ...viewRows2].filter((v) => v.person_id?.S === person).map((v) => v.kind?.S));
    for (const k of ['CV_ADDED', 'CV_REPLACED', 'CV_OPENED', 'CV_REMOVED']) expect.soft(kinds.has(k), `an audit row ${k}`).toBe(true);
    expect(left(`recruitment/${tenant}/candidates/${id}/cv/`), 'no version is left under the candidate\'s cv/ prefix').toEqual([]);
    // A robot candidate with a CV, removed with Remove now: no version left.
    const id2 = await newCandidate('rn');
    const l2 = await upload(id2, pdf(1300, 'R'), PDF, 'Robot CV.pdf');
    expect((await save(id2, l2.key, 'Robot CV.pdf')).status(), 'its CV is saved').toBe(200);
    const gone = await ask(hr, 'POST', `/v1/candidates/${id2}/remove-now`, { confirm_candidate_id: id2 }, { 'Idempotency-Key': `nh321-rn-${run}` });
    expect(gone.status(), `Remove now (${await gone.text()})`).toBe(200);
    expect(left(`recruitment/${tenant}/candidates/${id2}/`), 'no version is left under the removed candidate\'s folder').toEqual([]);
    const clean = await ask(hr, 'POST', `/v1/candidates/${id}/remove-now`, { confirm_candidate_id: id }, { 'Idempotency-Key': `nh321-clean-${run}` });
    expect.soft(clean.status(), 'the first robot candidate is removed again').toBe(200);
    mkdirSync(testInfo.outputDir, { recursive: true });
  });

  test('AC-A15 company B walk on pepla-dev: company B\'s HR login gets 404 on read and open of company A\'s candidate @pepla-dev', async ({ page }) => {
    test.skip(!ON_DEV, 'pepla-dev only: AC-A9 covers it before merge.');
    const { signIn, ask } = await dev(page);
    const ids = devIds();
    const a = String(ids['desktop']?.['notDue'] ?? '');
    expect(a, 'a company A candidate from the REC-08 seed').toMatch(/^CAND-/);
    const b = await signIn('E2E_HR_B');
    for (const [method, path] of [['GET', `/v1/candidates/${a}/cv`], ['POST', `/v1/candidates/${a}/cv/open`]] as const) {
      const r = await ask(b, method, path);
      expect(r.status(), `company B: ${method} ${path} (${await r.text()})`).toBe(404);
    }
  });
});
