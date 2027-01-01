import { nh463Landing, nh463MoveProblems } from './support/nh-463/older'; // child lock nh-463.1
import { nh472Landing, nh472MoveProblems } from './support/nh-472/older'; // child lock nh-472.1
import { nh466Landing, nh466MoveProblems } from './support/nh-466/older'; // child lock nh-466.1
import { nh527Landing, nh527MoveProblems } from './support/nh-527/older'; // child lock nh-527.1
import { nh545Landing, nh545MoveProblems } from './support/nh-545/older'; // child lock nh-545.1
import { nh465Landing, nh465MoveProblems } from './support/nh-465/older'; // child lock nh-465.1
import { nh505Landing, nh505MoveProblems } from './support/nh-505/older'; // child lock nh-505.1
import { nh470Landing, nh470MoveProblems } from './support/nh-470/older'; // child lock nh-470.1
import { nh469Landing, nh469MoveProblems } from './support/nh-469/older'; // child lock nh-469.1
import { nh462Landing, nh462MoveProblems } from './support/nh-462/older'; // child lock nh-462.1
import { nh461Landing, nh461MoveProblems } from './support/nh-461/older'; // child lock nh-461.1
import { nh528Landing, nh528MoveProblems } from './support/nh-528/older'; // child lock nh-528.1
import { nh460Landing, nh460MoveProblems } from './support/nh-460-older/older'; // child lock nh-460.1
import { nh458Landing, nh458MoveProblems } from './support/nh-458/older'; // child lock nh-458.1
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { TYPES, SECURE_TYPES, keyStrings } from './support/nh-373/world';
import { ROOT, baseCommit } from './support/rec-06.2/terraform';
import { nh441Landing, nh441LineProblems, nh441MoveProblems } from './support/nh-441-older/permission-line'; // child lock nh-448.1
import { nh403Landing, nh403LineProblems, nh403MoveProblems } from './support/nh-403-older/permission-line'; // child lock nh-403.1
import { nh436aLanding, nh436aLineProblems, nh436aMoveProblems } from './support/nh-436-older/permission-line'; // child lock nh-448.3
import { nh449LinkLanding, nh449LinkMoveProblems, nh449LinkLineProblems } from './support/nh-449-link-older/permission-line'; // child lock nh-448.4
import { nh379Landing, nh379LineProblems, nh379MoveProblems } from './support/nh-379-older/permission-line'; // child lock nh-448.2
import { nh344Landing, nh344LineProblems, nh344MoveProblems } from './support/nh-344/permission-line'; // child lock nh-448.6
import { nh490Landing, nh490LineProblems } from './support/nh-448.7/permission-line'; // child lock nh-448.7
import {
  A, B, BUCKET, ME, OTHER, TABLE, asJson, call, closeCall, createBody, itemsOf, logObjects, order, person, plain, proofId, proofKeyOf, reqId, request, s3Writes, tagOf, upload,
  type Row, type Run, type Type, type WorldOpts,
} from './support/nh-448/world';

/**
 * NH-448 (the NH-435 leftovers, red): put the proof file's tag back when a send fails, and do not let a double send reset it (spec
 * onboarding-cards/specs/NH-448.md, decisions D-448.1 to D-448.7). One test per criterion AC-1 to AC-11. They run the real `myRequests` handler
 * (and, for AC-9, `personRequestDecide`) once per call in a fresh Node process against support/nh-435/fake-aws, imported unchanged; the one
 * thing copied is nh-435's `call()` (support/nh-448/world.ts), which passes the four hooks that nh-435's does not. They run once, at 1280, with
 * no browser, and skip on pepla-dev: no dev test (D-448 spec section 9). AC-12 of the card (the older suites, nh-435 and nh-373 and the others
 * the spec names, pass unchanged) is those suites' own locks; this file adds nothing for it. Nothing here calls Bedrock, Textract or any paid AI.
 * Every value, address and file name is made up. The file's tag is the only thing that matters: a free file must go back to unused, a held file
 * must never go to unused (data loss), and when the code cannot be sure it keeps the file (D-448.1).
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const me = (...extra: Row[]) => person(ME, extra);
const FILE = 'Proof, 12 Dec 2026.png';
const FAILED = { error: 'Something went wrong' };
const OPEN = { error: 'REQUEST_OPEN' };
const requestKey = proofKeyOf(ME, proofId(7));
const personKey = `TENANT#${A}#PERSON#${ME.id}`;
const logsOf = (r: Run, name: string) => logObjects(r as any).filter((l) => l['message'] === name);
const reqsOf = (r: Run) => itemsOf(r as any, 'REQ').map(plain);
const canon = (rows: Row[] | undefined) => JSON.stringify([...(rows ?? [])].sort((x, y) => `${x['pk']?.S}|${x['sk']?.S}`.localeCompare(`${y['pk']?.S}|${y['sk']?.S}`)));
/** The tables are as they were planted: nothing written, changed or removed. */
const unchanged = (r: Run, rows: Row[], what: string) => expect.soft(canon(r.tables[TABLE]), `${what}: the tables are unchanged`).toBe(canon(rows));
/** The calls that matter (nh-373's short words) after the file's first tag call. */
const afterTag = (r: Run): string[] => { const o = order(r as any); const i = o.indexOf('PutObjectTagging'); return i < 0 ? ['(no tag call)'] : o.slice(i + 1); };
/** The calls that matter after the write was sent (the first TransactWriteItems). */
const afterWrite = (r: Run): string[] => { const o = order(r as any); const i = o.indexOf('TransactWriteItems'); return i < 0 ? ['(no write)'] : o.slice(i + 1); };
const tagCalls = (r: Run) => r.s3.filter((c) => c.op === 'PutObjectTagging').length;
/** One PROOF_TAG_KEPT line, with the two ids and nothing else (D-448.7); and no word of the file, the proof, the value or the reason anywhere in it. */
const keptOnce = (r: Run, what: string) => {
  const kept = logsOf(r, 'PROOF_TAG_KEPT');
  expect.soft(kept.length, `${what}: one PROOF_TAG_KEPT line`).toBe(1);
  const l = kept[0] ?? {};
  expect.soft(Object.keys(l).filter((k) => k !== 'level' && k !== 'message').sort(), `${what}: PROOF_TAG_KEPT carries the two ids and nothing else`).toEqual(['person_id', 'tenant_id']);
  expect.soft([l['tenant_id'], l['person_id']], `${what}: the caller's own company and person`).toEqual([A, ME.id]);
  expect.soft(JSON.stringify(kept), `${what}: no file name, proof id or reason in PROOF_TAG_KEPT`).not.toMatch(new RegExp(`${FILE}|${proofId(7)}|ConditionalCheckFailed|TransactionConflict|Throttling|Validation|Timeout|Internal`, 'i'));
};
const noKept = (r: Run, what: string) => expect.soft(logsOf(r, 'PROOF_TAG_KEPT').length, `${what}: no PROOF_TAG_KEPT line`).toBe(0);
/** The values a person typed: every string of 6 or more characters in the body's value. */
const valuesOf = (type: Type): string[] => {
  const out: string[] = [];
  const walk = (x: unknown) => { if (typeof x === 'string') { if (x.length >= 6) out.push(x); } else if (x && typeof x === 'object') Object.values(x).forEach(walk); };
  walk((createBody(type, 7) as any).value);
  return out;
};
const send = (type: Type, w: WorldOpts = {}, env: Record<string, string | undefined> = {}) => call({ route: 'myCreate', body: createBody(type, 7) }, { rows: me(), objects: upload(7), ...w }, env);
/** The other request of ME (marker set, request open) for proof 7, as it lands in the table just before this send's write. */
const landed = (type: Type, ...more: Row[]): Row[] => person({ ...ME, markers: { [type]: reqId(2) } }, [request(ME, { n: 2, type, proof: proofId(7) }), ...more]);
/** A request of the same type that waits with another file (proof 50), so this send's write is refused for a real reason. */
const waiting = (type: Type): Row[] => person({ ...ME, markers: { [type]: reqId(1) } }, [request(ME, { n: 1, type, proof: proofId(50) })]);

test.describe('NH-448 the proof file tag when a send fails or is sent twice (runs the handlers once, at 1280)', () => {
  test('AC-1 Encrypt fails after the tag: a bank, ID or tax send whose Encrypt throws answers 500 with today\'s words and no KMS message text, value or file name anywhere, leaves the tables unchanged, and the file ends unused (calls after the tag: Encrypt, the look-up, tag unused); when another request now holds the file the look-up finds it and the file is kept (one PROOF_TAG_KEPT, no second tag call)', async ({}, testInfo) => {
    once(testInfo);
    for (const type of SECURE_TYPES) {
      const r = send(type, { kmsEncryptFail: true });
      expect(r.status, `${type}: 500 (${asJson(r)})`).toBe(500);
      expect.soft(r.body, `${type}: today's words`).toEqual(FAILED);
      unchanged(r, me(), type);
      expect.soft(s3Writes(r), `${type}: tag on-request, then tag unused, on the caller's own key`).toEqual([`tag ${requestKey} proof=on-request`, `tag ${requestKey} proof=unused`]);
      expect.soft(tagOf(r, 7), `${type}: the file ends unused`).toBe('unused');
      expect.soft(afterTag(r), `${type}: after the tag: Encrypt, the look-up (a Query), the tag back, and nothing else`).toEqual(['Encrypt', 'Query', 'PutObjectTagging']);
      noKept(r, type);
      expect.soft(r.all, `${type}: no KMS message text, value or file name in the answer or any log line`).not.toMatch(new RegExp(`key is unavailable|${FILE}|${valuesOf(type).join('|')}`, 'i'));
    }
    // The look-up now finds a request holding the file (another send landed meanwhile): the file is kept.
    for (const type of SECURE_TYPES) {
      const rows = landed(type);
      const r = send(type, { kmsEncryptFail: true, landBeforeOp: { op: 'Query', nth: 3, tables: { [TABLE]: rows } } });
      expect(r.status, `${type} held meanwhile: 500 (${asJson(r)})`).toBe(500);
      expect.soft(r.body, `${type} held meanwhile: today's words`).toEqual(FAILED);
      expect.soft(reqsOf(r).map((x) => x.request_id), `${type} held meanwhile: the other request is there, and only it`).toEqual([reqId(2)]);
      expect.soft(s3Writes(r), `${type} held meanwhile: one tag call (on-request), never unused`).toEqual([`tag ${requestKey} proof=on-request`]);
      expect.soft(tagOf(r, 7), `${type} held meanwhile: the file stays on-request`).toBe('on-request');
      expect.soft(afterTag(r), `${type} held meanwhile: Encrypt, then the look-up, then nothing`).toEqual(['Encrypt', 'Query']);
      keptOnce(r, `${type} held meanwhile`);
    }
    // Held by a request that is already closed (cancelled: its file is tagged closed): any status holds the file, so it is kept, not set to unused.
    const closedHolder = person(ME, [request(ME, { n: 2, type: 'bank_account', status: 'CANCELLED', proof: proofId(7) })]);
    const c = send('bank_account', { kmsEncryptFail: true, landBeforeOp: { op: 'Query', nth: 3, tables: { [TABLE]: closedHolder } } });
    expect(c.status, `held by a cancelled request: 500 (${asJson(c)})`).toBe(500);
    expect.soft(s3Writes(c), 'held by a cancelled request: one tag call (on-request), never unused').toEqual([`tag ${requestKey} proof=on-request`]);
    expect.soft(tagOf(c, 7), 'held by a cancelled request: the file is kept').toBe('on-request');
    keptOnce(c, 'held by a cancelled request');
  });

  test('AC-2 The bank hash key cannot be read: a bank send with the key\'s secret named and no such secret still answers 201 and saves the request without a hash (nh-425\'s way), with one Secrets Manager call, one BANK_HASH_KEY_MISSING line, exactly one tag call (on-request), no look-up after the write and no PROOF_TAG_KEPT', async ({}, testInfo) => {
    once(testInfo);
    const r = send('bank_account', {}, { BANK_HASH_SECRET_ID: 'nh448-bank-hash-key' });
    expect(r.status, `201 (${asJson(r)})`).toBe(201);
    expect.soft(r.calls.filter((c) => c.service === 'secretsmanager').length, 'one Secrets Manager call (the guard: the key was really asked for)').toBe(1);
    expect.soft(r.logs.filter((l) => l.includes('BANK_HASH_KEY_MISSING')).length, 'one BANK_HASH_KEY_MISSING line').toBe(1);
    const reqs = reqsOf(r);
    expect.soft(reqs.length, 'one request saved').toBe(1);
    expect.soft(reqs[0]?.['new_bank_hash'], 'saved without a hash').toBeUndefined();
    expect.soft(s3Writes(r), 'exactly one tag call: on-request, on the caller\'s own key').toEqual([`tag ${requestKey} proof=on-request`]);
    expect.soft(tagOf(r, 7), 'the file ends on-request').toBe('on-request');
    expect.soft(afterWrite(r), 'nothing after the write: no look-up, no tag call').toEqual([]);
    noKept(r, 'a send that saved');
  });

  test('AC-3 The write throws (it is not a cancel): a generic error from TransactWriteItems, of any kind (an internal error, a timeout, a transaction already in progress), answers 500 with today\'s words and no AWS words, leaves the tables unchanged and the file on-request, with one PROOF_TAG_KEPT, no look-up after the write and no second tag call', async ({}, testInfo) => {
    once(testInfo);
    for (const name of ['InternalServerError', 'TimeoutError', 'TransactionInProgressException']) {
      for (const type of ['bank_account', 'legal_name'] as Type[]) {
        const how = `${type} / ${name}`;
        const r = send(type, { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'the write went wrong: SECRET-WRITE-WORDS', name } });
        expect(r.status, `${how}: 500 (${asJson(r)})`).toBe(500);
        expect.soft(r.body, `${how}: today's words`).toEqual(FAILED);
        expect.soft(r.raw, `${how}: no AWS words in the answer`).not.toContain('SECRET-WRITE-WORDS');
        unchanged(r, me(), how);
        expect.soft(s3Writes(r), `${how}: one tag call, on-request`).toEqual([`tag ${requestKey} proof=on-request`]);
        expect.soft(tagOf(r, 7), `${how}: the file stays on-request`).toBe('on-request');
        expect.soft(afterWrite(r), `${how}: nothing after the write: no look-up, no tag call`).toEqual([]);
        keptOnce(r, how);
        expect.soft(JSON.stringify(logsOf(r, 'PROOF_TAG_KEPT')), `${how}: no AWS words in PROOF_TAG_KEPT`).not.toContain('SECRET-WRITE-WORDS');
      }
    }
  });

  test('AC-4 Double send, condition: another request of this person lands just before this send\'s write (the same type and file, or another type holding the file while this send\'s own type already waits): 409 REQUEST_OPEN, still the other request only, the file stays on-request, exactly one tag call by this send (on-request), one look-up after the write, one PROOF_TAG_KEPT', async ({}, testInfo) => {
    once(testInfo);
    for (const type of ['bank_account', 'legal_name'] as Type[]) {
      const r = send(type, { landBeforeTransact: { tables: { [TABLE]: landed(type) } } });
      expect(r.status, `${type} same type: 409 (${asJson(r)})`).toBe(409);
      expect.soft(r.body, `${type} same type: REQUEST_OPEN`).toEqual(OPEN);
      expect.soft(reqsOf(r).map((x) => x.request_id), `${type} same type: still the other request only`).toEqual([reqId(2)]);
      expect.soft(s3Writes(r), `${type} same type: this send made one tag call, on-request, and no other`).toEqual([`tag ${requestKey} proof=on-request`]);
      expect.soft(tagOf(r, 7), `${type} same type: the file stays on-request (the other request holds it)`).toBe('on-request');
      expect.soft(afterWrite(r), `${type} same type: one look-up after the write and nothing else`).toEqual(['Query']);
      keptOnce(r, `${type} same type`);
    }
    // The other request is of another type and holds the file; this send's own type (legal name) already waits with another file, so the
    // write is refused on that type's marker while the other request holds the file.
    for (const [mine, other] of [['legal_name', 'bank_account'], ['bank_account', 'id_number']] as [Type, Type][]) {
      const rows = person({ ...ME, markers: { [mine]: reqId(1), [other]: reqId(2) } }, [request(ME, { n: 1, type: mine, proof: proofId(50) }), request(ME, { n: 2, type: other, proof: proofId(7) })]);
      const r = call({ route: 'myCreate', body: createBody(mine, 7) }, { rows: waiting(mine), objects: upload(7), landBeforeTransact: { tables: { [TABLE]: rows } } });
      const how = `${mine} while ${other} holds the file`;
      expect(r.status, `${how}: 409 (${asJson(r)})`).toBe(409);
      expect.soft(r.body, `${how}: REQUEST_OPEN`).toEqual(OPEN);
      expect.soft(reqsOf(r).map((x) => x.request_id).sort(), `${how}: the two requests that were there, no more`).toEqual([reqId(1), reqId(2)]);
      expect.soft(s3Writes(r), `${how}: one tag call (on-request), never unused`).toEqual([`tag ${requestKey} proof=on-request`]);
      expect.soft(tagOf(r, 7), `${how}: the file stays on-request`).toBe('on-request');
      keptOnce(r, how);
    }
  });

  test('AC-5 Double send, clash or unreadable cancel: when the write is cancelled with a clash (TransactionConflict, ThrottlingError or any other code but a failed condition) on the PROFILE item, or with reasons that cannot be read (no list, a list of the wrong length, a failed condition mixed with another code), the answer is 409 REQUEST_OPEN, the tables are unchanged, the file stays on-request, nothing is looked up after the write, no second tag call is made, and one PROOF_TAG_KEPT is logged', async ({}, testInfo) => {
    once(testInfo);
    const cases: [string, WorldOpts][] = [
      ['TransactionConflict on the PROFILE item', { cancelTransactItem: { index: 1, code: 'TransactionConflict' } }],
      ['TransactionConflict on the request item', { cancelTransactItem: { index: 0, code: 'TransactionConflict' } }],
      ['ThrottlingError on the PROFILE item', { cancelTransactItem: { index: 1, code: 'ThrottlingError' } }],
      ['ValidationError on the PROFILE item', { cancelTransactItem: { index: 1, code: 'ValidationError' } }],
      ['no list of reasons', { cancelUnreadable: {} }],
      ['a list too short (one reason for two items)', { cancelUnreadable: { reasons: ['ConditionalCheckFailed'] } }],
      ['a failed condition and a clash together', { cancelUnreadable: { reasons: ['ConditionalCheckFailed', 'TransactionConflict'] } }],
      ['a clash and a failed condition together', { cancelUnreadable: { reasons: ['TransactionConflict', 'ConditionalCheckFailed'] } }],
    ];
    for (const type of ['bank_account', 'legal_name'] as Type[]) {
      for (const [label, w] of cases) {
        const how = `${type}, ${label}`;
        const r = send(type, w);
        expect(r.status, `${how}: 409 (${asJson(r)})`).toBe(409);
        expect.soft(r.body, `${how}: REQUEST_OPEN`).toEqual(OPEN);
        unchanged(r, me(), how);
        expect.soft(s3Writes(r), `${how}: one tag call, on-request, and no other`).toEqual([`tag ${requestKey} proof=on-request`]);
        expect.soft(tagOf(r, 7), `${how}: the file stays on-request`).toBe('on-request');
        expect.soft(afterWrite(r), `${how}: nothing after the write: no look-up, no tag call`).toEqual([]);
        keptOnce(r, how);
      }
    }
  });

  test('AC-6 An ordinary refusal still gives back: when another request of the same type waits with a different file (or the write\'s condition fails on either item and nothing else), the answer is 409 REQUEST_OPEN, one request, and the caller\'s own file goes on-request and then unused again, after one look-up that finds no request holding it, with no PROOF_TAG_KEPT', async ({}, testInfo) => {
    once(testInfo);
    for (const type of TYPES) {
      const r = send(type, { rows: waiting(type) });
      expect(r.status, `${type}: 409 (${asJson(r)})`).toBe(409);
      expect.soft(r.body, `${type}: REQUEST_OPEN`).toEqual(OPEN);
      expect.soft(reqsOf(r).map((x) => x.request_id), `${type}: still the one request that waited`).toEqual([reqId(1)]);
      expect.soft(s3Writes(r), `${type}: on-request, then unused, on the caller's own key`).toEqual([`tag ${requestKey} proof=on-request`, `tag ${requestKey} proof=unused`]);
      expect.soft(tagOf(r, 7), `${type}: the file ends unused`).toBe('unused');
      expect.soft(afterWrite(r), `${type}: after the write: the look-up, then the tag back`).toEqual(['Query', 'PutObjectTagging']);
      noKept(r, type);
    }
    for (const index of [0, 1]) {
      const r = send('bank_account', { failTransactItem: { index } });
      expect(r.status, `a failed condition at item ${index}: 409 (${asJson(r)})`).toBe(409);
      expect.soft(r.body, `a failed condition at item ${index}: REQUEST_OPEN`).toEqual(OPEN);
      unchanged(r, me(), `a failed condition at item ${index}`);
      expect.soft(s3Writes(r), `a failed condition at item ${index}: on-request, then unused`).toEqual([`tag ${requestKey} proof=on-request`, `tag ${requestKey} proof=unused`]);
      expect.soft(tagOf(r, 7), `a failed condition at item ${index}: the file ends unused`).toBe('unused');
      noKept(r, `a failed condition at item ${index}`);
    }
    // The put-back itself fails: still 409, one PROOF_TAG_FAILED line, no file name (nh-435's line, unchanged), and no PROOF_TAG_KEPT.
    const lost = send('bank_account', { rows: waiting('bank_account'), fail: { service: 's3', ops: ['PutObjectTagging'], nth: 2, message: 'tag back refused', name: 'InternalError' } });
    expect.soft([lost.status, lost.body], `the put-back fails: still 409 REQUEST_OPEN (${asJson(lost)})`).toEqual([409, OPEN]);
    expect.soft(logsOf(lost, 'PROOF_TAG_FAILED').length, 'the put-back fails: one PROOF_TAG_FAILED line').toBe(1);
    expect.soft(lost.all, 'the put-back fails: no file name in any log line').not.toContain(FILE);
    noKept(lost, 'the put-back fails');
  });

  test('AC-7 The give-back look-up fails: when the look-up after a refused write or an Encrypt failure throws, the answer is today\'s (409 REQUEST_OPEN, or 500), the tables are unchanged, the file stays on-request, one PROOF_TAG_KEPT is logged and no tag call is made after it, and no AWS words reach the answer', async ({}, testInfo) => {
    once(testInfo);
    const lookup = { service: 'dynamodb', ops: ['Query'], nth: 3, message: 'look-up refused: SECRET-LOOKUP-WORDS', name: 'InternalServerError' };
    const a = send('bank_account', { kmsEncryptFail: true, fail: lookup });
    expect(a.status, `Encrypt fails, look-up fails: 500 (${asJson(a)})`).toBe(500);
    expect.soft(a.body, 'Encrypt fails, look-up fails: today\'s words').toEqual(FAILED);
    unchanged(a, me(), 'Encrypt fails, look-up fails');
    expect.soft(afterTag(a), 'Encrypt fails, look-up fails: Encrypt, then the look-up that threw, then nothing').toEqual(['Encrypt', 'Query']);
    expect.soft(s3Writes(a), 'Encrypt fails, look-up fails: one tag call, on-request').toEqual([`tag ${requestKey} proof=on-request`]);
    expect.soft(tagOf(a, 7), 'Encrypt fails, look-up fails: the file stays on-request').toBe('on-request');
    keptOnce(a, 'Encrypt fails, look-up fails');
    for (const type of ['bank_account', 'legal_name'] as Type[]) {
      const b = send(type, { failTransactItem: { index: 1 }, fail: lookup });
      expect(b.status, `${type}: refused, look-up fails: 409 (${asJson(b)})`).toBe(409);
      expect.soft(b.body, `${type}: refused, look-up fails: REQUEST_OPEN`).toEqual(OPEN);
      unchanged(b, me(), `${type}: refused, look-up fails`);
      expect.soft(afterWrite(b), `${type}: refused, look-up fails: the look-up that threw, then nothing`).toEqual(['Query']);
      expect.soft(s3Writes(b), `${type}: refused, look-up fails: one tag call, on-request`).toEqual([`tag ${requestKey} proof=on-request`]);
      expect.soft(tagOf(b, 7), `${type}: refused, look-up fails: the file stays on-request`).toBe('on-request');
      keptOnce(b, `${type}: refused, look-up fails`);
      expect.soft(b.raw + JSON.stringify(logsOf(b, 'PROOF_TAG_KEPT')), `${type}: no AWS words in the answer or PROOF_TAG_KEPT`).not.toContain('SECRET-LOOKUP-WORDS');
    }
  });

  test('AC-8 Nothing after a landed write: a good send of any of the five types makes exactly one tag call (on-request), no look-up after the write, no PROOF_TAG_KEPT, and ends 201 with the file on-request; a tag call that fails answers 500 with today\'s words, writes nothing, makes no look-up, no Encrypt and no second tag call, and leaves the file as it was', async ({}, testInfo) => {
    once(testInfo);
    for (const type of TYPES) {
      const r = send(type);
      expect(r.status, `${type}: 201 (${asJson(r)})`).toBe(201);
      expect.soft(s3Writes(r), `${type}: exactly one tag call, on-request`).toEqual([`tag ${requestKey} proof=on-request`]);
      expect.soft(tagOf(r, 7), `${type}: the file ends on-request`).toBe('on-request');
      expect.soft(afterWrite(r), `${type}: nothing after the write`).toEqual([]);
      expect.soft(reqsOf(r).length, `${type}: one request saved`).toBe(1);
      noKept(r, type);
    }
    for (const type of ['bank_account', 'legal_name'] as Type[]) {
      const r = send(type, { fail: { service: 's3', ops: ['PutObjectTagging'], message: 'tag refused: SECRET-TAG-WORDS', name: 'AccessDenied' } });
      expect(r.status, `${type}, the tag call fails: 500 (${asJson(r)})`).toBe(500);
      expect.soft(r.body, `${type}, the tag call fails: today's words`).toEqual(FAILED);
      expect.soft(r.raw, `${type}, the tag call fails: no S3 words in the answer`).not.toContain('SECRET-TAG-WORDS');
      unchanged(r, me(), `${type}, the tag call fails`);
      expect.soft(tagCalls(r), `${type}, the tag call fails: one tag call, no second`).toBe(1);
      expect.soft(afterTag(r), `${type}, the tag call fails: nothing after it (no Encrypt, no look-up, no write)`).toEqual([]);
      expect.soft(tagOf(r, 7), `${type}, the tag call fails: the file is as it was (unused)`).toBe('unused');
      noKept(r, `${type}, the tag call fails`);
    }
  });

  test('AC-9 Copy source: cancel (the employee) and decline (HR) still copy the file onto itself with CopySource equal to the bucket, a slash and the file\'s own key (person-requests/<company>/<person>/<proof>) as today, closing it; and the shared helper puts each part of the key through encodeURIComponent (a key with a space, an accent, +, %, # or ? gives the encoded parts joined by plain slashes, the bucket and the slashes themselves left alone)', async ({}, testInfo) => {
    once(testInfo);
    const rows = person({ ...ME, markers: { bank_account: reqId(1) } }, [request(ME, { n: 1, type: 'bank_account', proof: proofId(7), file: FILE })]);
    const cancel = call({ route: 'myCancel', who: 'me', body: {} }, { rows, objects: upload(7, ME, 'on-request') });
    const decline = call({ route: 'decide', who: 'hrA', body: { decision: 'decline', reason: 'The letter is unreadable.' } }, { rows, objects: upload(7, ME, 'on-request') });
    for (const [how, r] of [['cancel', cancel], ['decline', decline]] as const) {
      expect(r.status, `${how}: 200 (${asJson(r)})`).toBe(200);
      expect.soft(r.copies.length, `${how}: one copy`).toBe(1);
      const c = r.copies[0] as any;
      expect.soft([c?.key, c?.bucket, c?.copySource], `${how}: the file onto itself, the copy source as today`).toEqual([requestKey, BUCKET, `${BUCKET}/person-requests/${A}/${ME.id}/${proofId(7)}`]);
      expect.soft(r.objects[requestKey], `${how}: the file is closed (a new version, tagged closed)`).toMatchObject({ version: 2, tags: { proof: 'closed' } });
    }
    // The helper itself, for keys the routes would never let through (the id patterns refuse them first): each part is encoded, the slashes stay.
    for (const key of ['person-requests/ten_aaaaaaaaaaaaaaaaaaaaaaaaaa/per son/prf_x', 'person-requests/ten_a/pers\u00e9/prf+x%20y', 'person-requests/ten_a/p#1/prf?x=1&y', 'person-requests/ten_a/p/prf_\u00e9\u00e8']) {
      const c = closeCall(key);
      expect.soft(c?.copySource, `the copy source for ${JSON.stringify(key)}: the bucket, then each part of the key encoded, joined by slashes`).toBe(`${BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`);
      expect.soft([c?.bucket, c?.key], `${JSON.stringify(key)}: the file's own bucket and key (not encoded)`).toEqual([BUCKET, key]);
    }
  });

  test('AC-10 Company and person stay put: after a refused write the give-back look-up reads only the caller\'s own company and person (no key of another company or person in any call), and a request of another company, another person, or a row of another company in the caller\'s own folder, holding a proof with the same id, does not count as held: the file goes back to unused', async ({}, testInfo) => {
    once(testInfo);
    const other = [
      request({ ...ME, tenant: B }, { n: 3, type: 'bank_account', proof: proofId(7) }),
      request(OTHER, { n: 4, type: 'bank_account', proof: proofId(7) }),
      request({ ...ME, tenant: B }, { n: 5, type: 'bank_account', proof: proofId(7), extra: { pk: `TENANT#${A}#PERSON#${ME.id}`, sk: `REQ#2026-12-10T16:05:00.000Z#${reqId(5)}` } }),
    ];
    const rows = [...waiting('bank_account'), ...other];
    const r = send('bank_account', { rows });
    expect(r.status, `409 (${asJson(r)})`).toBe(409);
    expect.soft(r.body, 'REQUEST_OPEN').toEqual(OPEN);
    expect.soft(s3Writes(r), 'on-request, then unused again: nobody else\'s request holds this file').toEqual([`tag ${requestKey} proof=on-request`, `tag ${requestKey} proof=unused`]);
    expect.soft(tagOf(r, 7), 'the file ends unused').toBe('unused');
    noKept(r, 'a refusal with look-alike requests around');
    const keys = keyStrings(r as any);
    expect.soft(keys.filter((k) => k.includes(B) || k.includes(OTHER.id)), 'no key of another company or person in any call').toEqual([]);
    const after = r.dynamo.slice(r.dynamo.findIndex((c) => c.op === 'TransactWriteItems') + 1).filter((c) => c.op === 'Query');
    expect.soft(after.length, 'one look-up after the write').toBe(1);
    expect.soft(after[0]?.input?.ExpressionAttributeValues?.[':pk']?.S, 'the look-up reads the caller\'s own partition').toBe(personKey);
    expect.soft(after[0]?.table, 'the look-up reads the people table').toBe(TABLE);
    // The same through a request of another person's (or company's) that holds the file while the caller's own type is refused: the caller's file is not theirs.
    const held = send('bank_account', { rows: [...waiting('bank_account'), ...other], kmsEncryptFail: true });
    expect.soft(held.status, 'Encrypt fails with look-alikes around: 500').toBe(500);
    expect.soft(tagOf(held, 7), 'Encrypt fails with look-alikes around: the file ends unused').toBe('unused');
  });

  test('AC-11 No new AWS right: scripts/ci/check-permissions.py on this tree exits 0 and prints the same lines as on the base commit (develop) for every function, with the number at the end of each line (a file line number) left out, and so the same counts line; this test compares at run time and holds no number, no role and no list of its own', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(5 * 60_000);
    const run = (cwd: string, base: string) => {
      try { return { status: 0, out: execFileSync('python3', [join(cwd, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    };
    const strip = (out: string) => out.split('\n').map((l) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').trimEnd()).filter(Boolean).sort();
    const base = baseCommit();
    const mine = run(ROOT, base);
    expect.soft(mine.status, `check-permissions.py --mode enforce passes:\n${mine.out.slice(-1500)}`).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'nh-448-base-'));
    try {
      execFileSync('git', ['worktree', 'add', '--detach', '--quiet', dir, base], { cwd: ROOT, stdio: 'pipe' });
      const was = run(dir, base);
      const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '(no line)';
      const a = strip(was.out);
      const b = strip(mine.out);
      if (line(mine.out) !== line(was.out) && nh441Landing(ROOT, base)) {
        // child lock nh-448.1 (24 Dec 2026, NH-441): on the pull request that brings signUpStart's read of the person check secret in, the lines may
        // differ by the counts line, the "## could not judge (n)" header and that one GetSecretValue line, and nothing else (support/nh-441-older/permission-line.ts).
        expect.soft(nh441MoveProblems(was.out, mine.out), 'the counts line moved only by NH-441\'s secret read').toEqual([]);
        expect.soft(nh441LineProblems(a, b), 'the lines moved only by NH-441\'s secret read').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh458Landing(ROOT, base)) {
        // child lock nh-458.1 (27 Dec 2026, HD-01): on the pull request that brings the help desk's three functions in, the output may move only by
        // three functions, their calls and their "could not judge" lines (support/nh-458/older.ts; exact lines in allow/nh-458.json).
        expect.soft(nh458MoveProblems(was.out, mine.out), 'the lines moved only by the help desk\'s three functions').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh379Landing(ROOT, base)) {
        // child lock nh-448.2 (23 Dec 2026, NH-379 step A): on the pull request that brings readRequestProof in, the lines may move by exactly that
        // function, its calls, its one Marketplace warning and its two dated exceptions, and nothing else (support/nh-379-older/permission-line.ts).
        expect.soft(nh379MoveProblems(was.out, mine.out), 'the counts line equals the base\'s, moved only by NH-379\'s proof reader').toEqual([]);
        expect.soft(nh379LineProblems(a, b), 'every new line is readRequestProof\'s and no line is gone').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh436aLanding(ROOT, base)) {
        // child lock nh-448.3 (25 Dec 2026, NH-436 step A): on the pull request that puts D-436.1's conditions on sendPersonRequestEmail's role, the
        // lines may differ by the counts line, the "## could not judge (n)" header and sendPersonRequestEmail's two new "could not judge" lines
        // (its GetItem and UpdateItem), and nothing else (support/nh-436-older/permission-line.ts).
        expect.soft(nh436aMoveProblems(was.out, mine.out), 'the counts line moved only by NH-436 step A\'s two conditions').toEqual([]);
        expect.soft(nh436aLineProblems(a, b), 'the lines moved only by NH-436 step A\'s two conditions').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh449LinkLanding(ROOT, base)) {
        // child lock nh-448.4 (27 Dec 2026, NH-449 step B): on the pull request that brings the by_work_email index in, the lines may differ by the
        // counts line, the "## could not judge (n)" header and cognitoPostAuth's three new "could not judge" lines, and nothing else
        // (support/nh-449-link-older/permission-line.ts).
        expect.soft(nh449LinkMoveProblems(was.out, mine.out), 'the counts line moved only by NH-449 step B\'s four calls').toEqual([]);
        expect.soft(nh449LinkLineProblems(a, b), 'the lines moved only by NH-449 step B\'s four calls').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh403Landing(ROOT, base)) {
        // child lock nh-403.1 (27 Dec 2026): on the pull request that lets two senders read the company's name, the lines may move by the three
        // declared "could not judge" lines, the two key lines that go away and new allowed calls, and nothing else (support/nh-403-older/permission-line.ts).
        expect.soft(nh403MoveProblems(was.out, mine.out), 'the counts line moved only by NH-403\'s two readers').toEqual([]);
        expect.soft(nh403LineProblems(a, b), 'the lines moved only by NH-403\'s two readers').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh344Landing(ROOT, base)) {
        // child lock nh-448.6 (27 Dec 2026, NH-344): on the pull request that brings manageDrafts' read of the reminder email switch in, the lines may
        // differ by the counts line, the "## could not judge (n)" header and that one Query line, and nothing else (support/nh-344/permission-line.ts).
        expect.soft(nh344MoveProblems(was.out, mine.out), 'the counts line moved only by NH-344\'s switch read').toEqual([]);
        expect.soft(nh344LineProblems(a, b), 'the lines moved only by NH-344\'s switch read').toEqual([]);
      } else if (nh490Landing(a, b)) {
        // child lock nh-448.7 (28 Dec 2026, NH-490): on the pull request that saves the employee row and the record in one transaction, the
        // lines may differ by createEmployee's one TransactWriteItems line changing its reason to "(transaction items)", and nothing else; the
        // counts line stays equal (support/nh-448.7/permission-line.ts; the line is declared in allow/nh-490.json).
        expect.soft(line(mine.out), 'the "functions read:" counts line equals the base\'s').toBe(line(was.out));
        expect.soft(nh490LineProblems(a, b), 'the lines moved only by NH-490\'s one swapped line').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh460Landing(ROOT, base)) {
        // child lock nh-460.1 (29 Dec 2026, HD-03 step A): on the pull request that brings the help desk settings in, the lines may move only by
        // helpDeskHr's eight "could not judge" lines, their calls and the "## could not judge (n)" header (support/nh-460-older/older.ts; exact lines in allow/nh-460.json).
        expect.soft(nh460MoveProblems(was.out, mine.out), 'the lines moved only by the help desk settings').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh528Landing(ROOT, base)) {
        // child lock nh-528.1 (31 Dec 2026, PH-08): on the pull request that brings the iPhone alerts in, the output may move only by the one new function
        // sendPhoneAlert and its lines (support/nh-528/older.ts; exact lines in allow/nh-528.json).
        expect.soft(nh528MoveProblems(was.out, mine.out), 'the permission check moved only by the iPhone alerts').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh461Landing(ROOT, base)) {
        // child lock nh-461.1 (29 Dec 2026, HD-04): on the pull request that brings HR's articles, questions and links in, the output may move only by
        // helpDeskHr's own reads, lists and saves of help desk rows (support/nh-461/older.ts; exact lines in allow/nh-461.json).
        expect.soft(nh461MoveProblems(was.out, mine.out), 'the permission check moved only by HR\'s articles, questions and links').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh462Landing(ROOT, base)) {
        // child lock nh-462.1 (29 Dec 2026, HD-05): on the pull request that lets an employee find and read an answer, the output may move only by
        // helpDeskMe's own reads and lists and its one count (support/nh-462/older.ts; exact lines in allow/nh-462.json).
        expect.soft(nh462MoveProblems(was.out, mine.out), 'the permission check moved only by finding and reading an answer').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh527Landing(ROOT, base)) {
        // child lock nh-527.1 (31 Dec 2026, PH-07): on the pull request that brings myPhones in, the output may move only by one function, its two
        // calls and its four "could not judge" lines (support/nh-527/older.ts; exact lines in allow/nh-527.json).
        expect.soft(nh527MoveProblems(was.out, mine.out), 'the permission check moved only by the phones of signed-in people').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh545Landing(ROOT, base)) {
        // child lock nh-545.1 (1 Jan 2027): on the pull request that brings phoneHr in, the output may move only by one function, its calls and its own
        // "could not judge" lines (support/nh-545/older.ts; exact lines in allow/nh-545.json).
        expect.soft(nh545MoveProblems(was.out, mine.out), "the permission check moved only by the phone's read-only function").toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh466Landing(ROOT, base)) {
        // child lock nh-466.1 (29 Dec 2026, HD-09): on the pull request that lets HR answer questions, the output may move only by helpDeskHr's own
        // lists, reads and saves of questions (support/nh-466/older.ts; exact lines in allow/nh-466.json).
        expect.soft(nh466MoveProblems(was.out, mine.out), 'the permission check moved only by HR answering questions').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh465Landing(ROOT, base)) {
        // child lock nh-465.1 (29 Dec 2026, HD-08): on the pull request that lets an employee ask HR, the output may move only by helpDeskMe's own
        // lists and saves of questions (support/nh-465/older.ts; exact lines in allow/nh-465.json).
        expect.soft(nh465MoveProblems(was.out, mine.out), 'the permission check moved only by asking HR').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh463Landing(ROOT, base)) {
        // child lock nh-463.1 (30 Dec 2026, HD-06): on the pull request that brings HR's documents in, the output may move only by the three help desk
        // functions' reads and writes of their own rows, their files and the kept mark (support/nh-463/older.ts; exact lines in allow/nh-463.json).
        expect.soft(nh463MoveProblems(was.out, mine.out), 'the permission check moved only by HR\'s documents').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh469Landing(ROOT, base)) {
        // child lock nh-469.1 (29 Dec 2026, HD-12): on the pull request that lets topics be answered by named people, the output may move only by
        // helpDeskHr's six "could not judge" lines and their calls (support/nh-469/older.ts; exact lines in allow/nh-469.json).
        expect.soft(nh469MoveProblems(was.out, mine.out), 'the lines moved only by the help desk\'s reads of people').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh470Landing(ROOT, base)) {
        // child lock nh-470.1 (29 Dec 2026, HD-13): on the pull request that brings the private people, opening and stand-ins, the output may move only
        // by helpDeskHr's eight "could not judge" lines and their calls (support/nh-470/older.ts; exact lines in allow/nh-470.json).
        expect.soft(nh470MoveProblems(was.out, mine.out), 'the permission check equals the start\'s, moved only by opening the help desk').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh505Landing(ROOT, base)) {
        // child lock nh-505.1 (1 Jan 2027): on the pull request that brings the daily limit on help desk files in, the output may move only by
        // helpDeskReader's one count (support/nh-505/older.ts; exact lines in allow/nh-505.json).
        expect.soft(nh505MoveProblems(was.out, mine.out), 'the permission check moved only by the day\'s count of files').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh472Landing(ROOT, base)) {
        // child lock nh-472.1 (29 Dec 2026, HD-15 step A): on the pull request that takes back what a leaver had, the output may move only by the lines
        // of helpDeskHr's own help desk code (support/nh-472/older.ts; exact new lines in allow/nh-472.json).
        expect.soft(nh472MoveProblems(was.out, mine.out), 'the permission check moved only by the work for people who leave').toEqual([]);
      } else {
        expect.soft(line(mine.out), 'the "functions read:" counts line equals the base\'s').toBe(line(was.out));
        expect.soft(b.filter((l) => !a.includes(l)), 'no line the base does not print (a new permission, a new "could not judge")').toEqual([]);
        expect.soft(a.filter((l) => !b.includes(l)), 'no line the base prints that is gone').toEqual([]);
      }
      expect.soft(b.filter((l) => /myRequests/.test(l)).length, 'guard: the check does read myRequests (it prints at least one line for it)').toBeGreaterThan(0);
    } finally {
      try { execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: ROOT, stdio: 'pipe' }); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
  });
});
