import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load as yamlLoad } from 'js-yaml';
import { blocks, stripComments, tfFiles } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { runPinsCheck } from './support/nh-413/pins-check';
import {
  A, B, BANK_HASH_FILE, DIGITS, DEV_TABLE, EMP02, FORBIDDEN, getRecord, HASH_SHAPE, HR_REQUEST_KEYS, HR_TOP, ITEMS, EVENTS, KEY_B64, KEY_B_B64, KEY_RAW_HEX, LOG_MISSING, ME, ME_B, MINE_KEYS, NEW, NOT_FOUND, NOW, PEOPLE_DAY,
  REPO, S366, SECRET_ID, SUB, TABLE, av, bankJson, bankReq, before, ct, goodBody, hashOf, indexQueries, itemsOf, johnSecure, me, person, pid, plain, proofObjects, profile, reqAfter, reqId, request, review,
  reviewWorld, run, runHash, secureAfter, secureWith, someone, tx, txItems, resolved, type Out, type Row,
} from './support/nh-374/world';

/**
 * NH-374 (ER-10) step A, the bank change guard on the server: a keyed hash of every bank account number, three checks HR sees on a bank change
 * request (the same account on another person, the person's status, another bank change within 30 days), kept with the decision, plus the
 * back-fill script (spec onboarding-cards/specs/NH-374.md, red). One test per criterion. AC-A1 to AC-A10 run the real handlers and the script in a
 * fresh Node process against support/nh-374/fake-aws (nh-376's copy plus the bank_account index, a Secrets Manager that answers the key and
 * fails in named ways, an index that stops answering, and a batch of events in one warm process), or read the store module, Terraform and
 * the declaration. They run once, at 1280, with no browser. AC-A11 is the one dev test (@pepla-dev). The HR screen is step B (nh-374-hr).
 * Nothing here calls Bedrock, Textract or any paid AI. All people, companies, numbers and the key are invented test data.
 * Card notes (the contract the tests pin beyond the spec's words): cards/nh-374.md (T-374A.x).
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const shown = (r: Out) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const keys = (o: unknown) => Object.keys((o ?? {}) as object).sort();
const objects = proofObjects();
const bodyFor = (digits: string) => ({ ...goodBody('bank_account'), value: { bank: 'Capitec', account_number: digits, type: 'Savings' } });
/** An employee of company A sends a bank request for `digits` (default the good body's). */
const send = (digits?: string, w: Parameters<typeof run>[1] = {}, env: Parameters<typeof run>[2] = {}) =>
  run({ route: 'myCreate', ...(digits ? { body: bodyFor(digits) } : {}) }, { rows: person(ME), objects, ...w }, env);
const reqHash = (r: Out) => itemsOf(r, 'REQ').map(plain)[0]?.new_bank_hash as string | undefined;
const logLines = (r: Out) => r.logs.map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
const missingLines = (r: Out) => logLines(r).filter((l) => l?.message === LOG_MISSING);
/** An answer with the parts that differ from run to run (the new id and time) set aside. */
const sameBody = (r: Out) => { const { request_id: _i, created_at: _t, ...rest } = (r.body ?? {}) as Record<string, unknown>; return rest; };

test.describe('NH-374 step A, the bank change guard (runs the handlers once, at 1280)', () => {
  // ------------------------------------------------------------------------------------------------ AC-A1
  test('AC-A1 Hash: "v1:" + hex HMAC-SHA256 of "v1|company|digits"; spaces, dashes and plain digits give one hash; leading zeros kept; under 6 or over 16 digits none; company A and company B differ; another key differs', async ({}, testInfo) => {
    once(testInfo);
    const want = hashOf(A, DIGITS);
    expect.soft(want, 'the stand-in worked out the form of D-374.2 itself').toMatch(HASH_SHAPE);
    // The send (the page types spaces; checkValue refuses other marks).
    for (const typed of ['1520 0990 35', '1520099035', ' 15200 99035 ']) {
      const r = send(typed);
      expect.soft([r.status, reqHash(r)], `a bank request for "${typed}" carries the hash of the cleaned digits (${shown(r)})`).toEqual([201, want]);
    }
    const zeros = send('0012345678');
    expect.soft(reqHash(zeros), 'leading zeros are part of the number: 0012345678 is hashed with its zeros').toBe(hashOf(A, '0012345678'));
    expect.soft(reqHash(zeros), 'and is not the hash of 12345678').not.toBe(hashOf(A, '12345678'));
    expect.soft(reqHash(send('1234567890123456')), 'sixteen digits are hashed').toBe(hashOf(A, '1234567890123456'));
    expect.soft(reqHash(send('123456')), 'six digits are hashed').toBe(hashOf(A, '123456'));
    // Another company: the company is inside the hashed text.
    const inB = run({ route: 'myCreate', who: 'meB' }, { rows: person(ME_B), objects: proofObjects(ME_B) });
    expect.soft([inB.status, reqHash(inB)], `company B's employee asking for the same number gets B's hash (${shown(inB)})`).toEqual([201, hashOf(B, DIGITS)]);
    expect.soft(hashOf(B, DIGITS), 'and that is not company A\'s hash').not.toBe(want);
    // Another key: another hash.
    const k2 = send(undefined, { secrets: { [SECRET_ID]: { AWSCURRENT: KEY_B_B64 } } });
    expect.soft(reqHash(k2), 'another key gives the hash made with that key').toBe(hashOf(A, DIGITS, KEY_B_B64));
    expect.soft(reqHash(k2), 'and not the first key\'s').not.toBe(want);
    // The onboarding fill makes the same hash from a number as the bank letter reads it (marks, spaces, zeros), none outside 6 to 16 digits.
    const filled = (account: string) => johnSecure(review(reviewWorld({ ver: { accountNumber: account, bankName: S366.bank, branchCode: S366.branch, accountType: S366.acctType } })));
    for (const typed of ['1520449035', '1520 449 035', '1520-449-035']) {
      expect.soft(filled(typed)?.['bank_hash'], `a bank letter reading "${typed}" is hashed as 1520449035`).toBe(hashOf(A, '1520449035'));
    }
    expect.soft(filled('00123456789')?.['bank_hash'], 'a bank letter keeps leading zeros in the hash').toBe(hashOf(A, '00123456789'));
    for (const [typed, why] of [['12345', 'five digits'], ['12345678901234567', 'seventeen digits'], ['NOT_FOUND', 'no digits']] as const) {
      const s = filled(typed);
      expect.soft(s?.['bank_hash'], `${why} (${typed}): no hash is made`).toBeUndefined();
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-A2
  test('AC-A2 Key: read once per warm Lambda from BANK_HASH_SECRET_ID; each failure (no secret, no value, denied, timeout, throttled, short or not base64, setting missing or empty) makes no hash, one BANK_HASH_KEY_MISSING line with a reason code, and the send still answers 201 with today\'s body; a failure is not kept; one send reads at most once', async ({}, testInfo) => {
    once(testInfo);
    const control = send();
    expect(control.status, `the control send answers 201 (${shown(control)})`).toBe(201);
    expect.soft(control.secretCalls.map((c) => [c.op, c.secretId]), 'the control send reads the key once, by the name in BANK_HASH_SECRET_ID').toEqual([['GetSecretValue AWSCURRENT', SECRET_ID]]);
    expect.soft(missingLines(control), 'a good key logs no BANK_HASH_KEY_MISSING').toEqual([]);
    const other = send(undefined, {}, { BANK_HASH_SECRET_ID: 'naleko/people/another-name-under-test' });
    expect.soft(other.secretCalls.map((c) => c.secretId), 'the secret read is the one the setting names, not a fixed name').toEqual(['naleko/people/another-name-under-test']);
    const cases: [string, Parameters<typeof run>[1], Parameters<typeof run>[2], string][] = [
      ['no secret', { secrets: {} }, {}, 'NOT_FOUND'],
      ['no value (a binary secret)', { secrets: { [SECRET_ID]: { AWSCURRENT: null } } }, {}, 'NO_VALUE'],
      ['access denied', { secretFail: 'denied' }, {}, 'DENIED'],
      ['a timeout', { secretFail: 'timeout' }, {}, 'FAILED'],
      ['throttled', { secretFail: 'throttled' }, {}, 'FAILED'],
      ['a value that is not base64', { secrets: { [SECRET_ID]: { AWSCURRENT: 'not base64 !!' } } }, {}, 'BAD_VALUE'],
      ['a short value (31 bytes)', { secrets: { [SECRET_ID]: { AWSCURRENT: Buffer.alloc(31, 1).toString('base64') } } }, {}, 'BAD_VALUE'],
      ['an empty value', { secrets: { [SECRET_ID]: { AWSCURRENT: '' } } }, {}, 'NO_VALUE'],
      ['the setting missing', {}, { BANK_HASH_SECRET_ID: undefined }, 'NO_SETTING'],
      ['the setting empty', {}, { BANK_HASH_SECRET_ID: '' }, 'NO_SETTING'],
    ];
    for (const [name, w, env, reason] of cases) {
      const r = send(undefined, w, env);
      expect.soft([r.status, sameBody(r)], `${name}: the send still answers 201 with today's body (${shown(r)})`).toEqual([201, sameBody(control)]);
      expect.soft(reqHash(r), `${name}: the request carries no hash`).toBeUndefined();
      expect.soft(itemsOf(r, 'REQ').length, `${name}: the request is saved`).toBe(1);
      const lines = missingLines(r);
      expect.soft(lines.length, `${name}: exactly one ${LOG_MISSING} line`).toBe(1);
      expect.soft(lines[0]?.reason, `${name}: its reason code`).toBe(reason);
      expect.soft(Object.keys(lines[0] ?? {}).filter((k) => !['level', 'message', 'reason'].includes(k)), `${name}: the line holds a code only, no number, name or id`).toEqual([]);
      expect.soft(r.secretCalls.length, `${name}: at most one read of the secret${reason === 'NO_SETTING' ? ' (none: there is nothing to name)' : ''}`).toBe(reason === 'NO_SETTING' ? 0 : 1);
    }
    // A warm Lambda: two sends (company A's employee, then company B's) in one process read the key once, and each is hashed with its own company.
    const warm = run([{ route: 'myCreate' }, { route: 'myCreate', who: 'meB' }], { rows: [...person(ME), ...person(ME_B)], objects: { ...objects, ...proofObjects(ME_B) } });
    expect.soft(warm.responses.map((x) => x.status), `two sends in one warm Lambda both answer 201 (${warm.raw.slice(0, 200)})`).toEqual([201, 201]);
    expect.soft(warm.secretCalls.length, 'two sends in one warm Lambda read the secret once').toBe(1);
    expect.soft(itemsOf(warm, 'REQ').map(plain).map((x) => x['new_bank_hash']).sort(), 'and each carries its own company\'s hash').toEqual([hashOf(A, DIGITS), hashOf(B, DIGITS)].sort());
    // The key is kept 15 minutes, not longer: a send 14 minutes after the read reads nothing, a send 16 minutes after it reads again.
    const t0 = Date.parse(NOW);
    const at = (min: number) => new Date(t0 + min * 60_000).toISOString();
    const both = { rows: [...person(ME), ...person(ME_B)], objects: { ...objects, ...proofObjects(ME_B) } };
    const early = run([{ route: 'myCreate' }, { route: 'myCreate', who: 'meB', at: at(14) } as any], both);
    expect.soft(early.responses.map((x) => x.status), `two sends 14 minutes apart answer 201 (${early.raw.slice(0, 200)})`).toEqual([201, 201]);
    expect.soft(early.secretCalls.length, 'a send 14 minutes after the read uses the kept key').toBe(1);
    const late = run([{ route: 'myCreate' }, { route: 'myCreate', who: 'meB', at: at(16) } as any], both);
    expect.soft(late.responses.map((x) => x.status), `two sends 16 minutes apart answer 201 (${late.raw.slice(0, 200)})`).toEqual([201, 201]);
    expect.soft(late.secretCalls.length, 'a send 16 minutes after the read reads the key again').toBe(2);
    // A failure is not kept: the next send in the same warm Lambda reads the secret again and is hashed.
    const retry = run([{ route: 'myCreate' }, { route: 'myCreate', who: 'meB' }], { rows: [...person(ME), ...person(ME_B)], objects: { ...objects, ...proofObjects(ME_B) }, secretFail: 'timeout', secretFailTimes: 1 });
    expect.soft(retry.responses.map((x) => x.status), 'a failed read does not stop either send').toEqual([201, 201]);
    expect.soft(retry.secretCalls.length, 'a failure is not kept: the second send reads again').toBe(2);
    const byTenant = Object.fromEntries(itemsOf(retry, 'REQ').map(plain).map((x) => [x['tenant_id'], x['new_bank_hash']]));
    expect.soft([byTenant[A], byTenant[B]], 'the first send has no hash, the second is hashed').toEqual([undefined, hashOf(B, DIGITS)]);
    expect.soft(missingLines(retry).length, 'one BANK_HASH_KEY_MISSING line for the one failure').toBe(1);
  });

  // ------------------------------------------------------------------------------------------------ AC-A3
  test('AC-A3 Send: a bank request\'s REQ carries new_bank_hash (never bank_hash, so it is not in the bank_account index) in the same Put; other types carry none and read no secret; the employee\'s answers keep today\'s keys', async ({}, testInfo) => {
    once(testInfo);
    const r = send();
    expect(r.status, `the bank request is sent (${shown(r)})`).toBe(201);
    const puts = txItems(r).filter((i) => i.op === 'Put');
    const reqPut = puts.find((p) => p.input.Item?.kind?.S === 'REQ');
    expect(reqPut, 'one transaction holds the REQ Put').toBeTruthy();
    expect.soft(reqPut!.input.Item.new_bank_hash, 'the Put carries new_bank_hash, the hash of the typed number for the caller\'s company').toEqual({ S: hashOf(A, DIGITS) });
    expect.soft(tx(r).length, 'one transaction').toBe(1);
    // The company never comes from the body: a send that names company B in its body is still hashed for the caller's company A.
    const named = run({ route: 'myCreate', body: { ...bodyFor(DIGITS), tenant_id: B } }, { rows: person(ME), objects });
    expect.soft(named.status, `a body naming company B is still answered (${shown(named)})`).toBeLessThan(500);
    if (named.status === 201) expect.soft(reqHash(named), 'the hash is company A\'s, whatever the body names').toBe(hashOf(A, DIGITS));
    else expect.soft(reqHash(named), 'or the send is refused and nothing is hashed for company B').not.toBe(hashOf(B, DIGITS));
    for (const item of itemsOf(r, 'REQ')) expect.soft(Object.keys(item).includes('bank_hash'), 'a REQ never holds bank_hash (it would enter the bank_account index)').toBe(false);
    expect.soft(JSON.stringify(plain(itemsOf(r, 'REQ')[0])), 'the request holds the encrypted value and last four, and no plain number').not.toContain(DIGITS);
    expect.soft(keys(r.body), 'the employee\'s answer has exactly today\'s keys (the hash is not one)').toEqual([...MINE_KEYS, 'asked_last4'].sort());
    expect.soft(r.raw, 'and no hash in the answer').not.toMatch(/v1:[0-9a-f]{64}|new_bank_hash/);
    for (const type of ['id_number', 'tax_number', 'legal_name', 'date_of_birth'] as const) {
      const o = run({ route: 'myCreate', body: goodBody(type) }, { rows: person(ME), objects });
      expect.soft(o.status, `a ${type} request is sent (${shown(o)})`).toBe(201);
      expect.soft(Object.keys(itemsOf(o, 'REQ')[0] ?? {}).filter((k) => /hash/i.test(k)), `${type}: the request carries no hash`).toEqual([]);
      expect.soft(o.secretCalls.length, `${type}: no read of the secret`).toBe(0);
    }
    // The employee's list and cancel never show the hash either, and a cancel writes no guard_results.
    const rows = person(ME, [bankReq(ME, 1, { hash: hashOf(A, DIGITS) })]);
    const list = run({ route: 'myList' }, { rows, objects });
    expect.soft(list.status, `the employee's list is read (${shown(list)})`).toBe(200);
    expect.soft(list.raw, 'the employee\'s list has no hash and no checks').not.toMatch(/v1:[0-9a-f]{64}|new_bank_hash|guard_results|checks/);
    const cancel = run({ route: 'myCancel' }, { rows: me([bankReq(ME, 1, { hash: hashOf(A, DIGITS) })]), objects });
    expect.soft(cancel.status, `the employee cancels it (${shown(cancel)})`).toBe(200);
    expect.soft(reqAfter(cancel)?.['request_status'], 'the request is cancelled').toBe('CANCELLED');
    expect.soft(Object.keys(reqAfter(cancel) ?? {}).includes('guard_results'), 'a cancel by the employee writes no guard_results').toBe(false);
    expect.soft(cancel.raw, 'the cancel answer has no hash and no checks').not.toMatch(/v1:[0-9a-f]{64}|new_bank_hash|guard_results|checks/);
  });


  // ------------------------------------------------------------------------------------------------ AC-A4
  const H = hashOf(A, DIGITS);
  const OLD = hashOf(A, '1100000009');
  /** The waiting bank request (id 1, made 2026-12-10 16:01 UTC) of ME, and anything else the case adds. */
  const waiting = (extra: Row[] = [], o: { hash?: string | null; status?: string; own?: string | null } = {}): Row[] => me([bankReq(ME, 1, { hash: o.hash === undefined ? H : o.hash }), ...extra], { status: o.status, hash: o.own });
  const CREATED = '2026-12-10T16:01:00.000Z';
  const readOne = (rows: Row[], w: Parameters<typeof run>[1] = {}, who: 'hrA' | 'hrB' | 'adminA' = 'hrA') => run({ route: 'hrOne', who }, { rows, ...w });
  const checksOf = (r: Out) => (r.body as any)?.request?.checks;
  const names = (c: any) => (c?.same_account?.people ?? []).map((p: any) => p.name).sort();
  const HASHY = /v1:[0-9a-f]{64}|new_bank_hash|bank_hash/;

  test('AC-A4 HR reads a waiting bank request: checks (same account on another person of the company, any status; status; another bank change within 30 days) with the exact shape; no hash or number in the answer; other types checks null; a failing check is not_checked and the answer is still 200', async ({}, testInfo) => {
    once(testInfo);
    // Check 1.
    const a = someone(10, { first: 'Sipho', last: 'Dube', hash: H });
    const l = someone(11, { first: 'Lerato', last: 'Nkosi', status: 'LEFT', hash: H });
    const w = someone(12, { first: 'Neo', last: 'Mokoena', status: 'WITHDRAWN', hash: H });
    const n = someone(13, { first: 'Zodwa', last: 'Different', hash: hashOf(A, '999888777') });
    const noHash = someone(14, { first: 'Plain', last: 'Nohash', hash: null });
    const found = readOne(waiting([...a.rows, ...l.rows, ...w.rows, ...n.rows, ...noHash.rows], { own: H }));
    expect(found.status, `HR reads the waiting request (${shown(found)})`).toBe(200);
    const c = checksOf(found);
    expect.soft(c?.same_account?.result, 'three people of the company hold the same account, whatever their status').toBe('found');
    expect.soft(names(c), 'they are named (their own SECURE is the match, not this person\'s: ME holds the same hash and is not listed)').toEqual(['Lerato Nkosi', 'Neo Mokoena', 'Sipho Dube']);
    expect.soft((c?.same_account?.people ?? []).map((p: any) => p.person_id).sort(), 'with their person ids').toEqual([a.person.id, l.person.id, w.person.id].sort());
    expect.soft(c?.same_account?.more, 'no more').toBe(0);
    expect.soft(keys(c), 'checks: the four keys of D-374.12 and NH-558\'s year').toEqual(['kept_at', 'recent', 'same_account', 'status', 'year']);
    expect.soft(keys(c?.same_account), 'same_account: result, people, more').toEqual(['more', 'people', 'result']);
    expect.soft((c?.same_account?.people ?? []).map((p: any) => keys(p).join()), 'a person: person_id and name').toEqual(['name,person_id', 'name,person_id', 'name,person_id']);
    expect.soft(keys(c?.status), 'status: result, status').toEqual(['result', 'status']);
    expect.soft(keys(c?.recent), 'recent: result, requests').toEqual(['requests', 'result']);
    expect.soft(c?.kept_at, 'a waiting request has no kept_at').toBeNull();
    expect.soft(keys((found.body as any)?.request), `the answer's request holds today's keys and checks`).toEqual([...HR_REQUEST_KEYS, 'checks', 'batsi'].sort()); // child lock nh-374.5: NH-379 adds `batsi` to HR's answer (D-379.10); nh-379.spec.ts AC-14 judges it
    expect.soft(keys(found.body), 'the answer\'s top keys are unchanged').toEqual([...HR_TOP]);
    expect.soft(found.raw, 'no hash, no hash field and no number in the answer').not.toMatch(HASHY);
    expect.soft(found.raw, 'and no account number').not.toContain(DIGITS);
    const idx = indexQueries(found);
    expect.soft(idx.length, 'one Query of the bank_account index').toBe(1);
    expect.soft(resolved(idx[0]?.input?.KeyConditionExpression, idx[0]?.input?.ExpressionAttributeNames).replace(/\s+/g, ' '), 'by company and hash').toMatch(/tenant_id\s*=\s*:\w+\s+AND\s+bank_hash\s*=\s*:\w+/);
    expect.soft(JSON.stringify(idx[0]?.input?.ExpressionAttributeValues), 'with the caller\'s company and the request\'s hash').toContain(H);
    // The guard reads the person's own requests for check 3 without pulling any ciphertext: every other read of the HR answer asks for a projection that names none (T-374A.9).
    for (const c of found.dynamo.filter((x: any) => (x.op === 'GetItem' || x.op === 'Query') && x.input?.IndexName !== 'bank_account')) {
      const names = String(c.input?.ProjectionExpression ?? '').split(',').map((x: string) => x.trim()).filter(Boolean)
        .map((x: string) => x.split('.').map((seg) => (seg.startsWith('#') ? c.input?.ExpressionAttributeNames?.[seg] ?? seg : seg)).join('.'));
      expect.soft(names.length, `${c.op} ${c.input?.Key?.sk?.S ?? ''}: a projection is asked for`).toBeGreaterThan(0);
      expect.soft(names.filter((x: string) => x.split('.').includes('ct') || ['new_value', 'previous_value', 'id_number', 'tax_number', 'bank_account'].includes(x)), `${c.op}: the projection names no ciphertext`).toEqual([]);
    }
    // More than five.
    const many = Array.from({ length: 7 }, (_, i) => someone(30 + i, { first: `Many${i}`, last: 'Same', hash: H }));
    const m = checksOf(readOne(waiting(many.flatMap((x) => x.rows))));
    expect.soft([m?.same_account?.result, m?.same_account?.people?.length, m?.same_account?.more], 'seven matches: five named, two more').toEqual(['found', 5, 2]);
    expect.soft(new Set((m?.same_account?.people ?? []).map((p: any) => p.person_id)).size, 'five different people').toBe(5);
    // None; no hash on the request; the index not answering.
    const none = checksOf(readOne(waiting([...n.rows])));
    expect.soft([none?.same_account?.result, none?.same_account?.people, none?.same_account?.more], 'nobody holds it: none').toEqual(['none', [], 0]);
    const unhashed = readOne(waiting([...a.rows], { hash: null }));
    expect.soft([unhashed.status, checksOf(unhashed)?.same_account?.result, indexQueries(unhashed).length], 'a request with no hash: not_checked, 200, no index Query').toEqual([200, 'not_checked', 0]);
    const down = readOne(waiting([...a.rows]), { failIndex: 'bank_account' });
    expect.soft([down.status, checksOf(down)?.same_account, checksOf(down)?.status?.result], `the index not answering: not_checked and 200 (${shown(down)})`).toEqual([200, { result: 'not_checked', people: [], more: 0 }, 'none']);
    // Check 2.
    for (const [status, word] of [['ON_NOTICE', 'ON_NOTICE'], ['LEFT', 'LEFT'], ['WITHDRAWN', 'WITHDRAWN']] as const) {
      const r = readOne(waiting([], { status }));
      expect.soft([r.status, checksOf(r)?.status], `a person ${status}: found, with the status (${shown(r)})`).toEqual([200, { result: 'found', status: word }]);
    }
    for (const status of ['ACTIVE', 'NEW']) expect.soft(checksOf(readOne(waiting([], { status })))?.status, `a person ${status}: none`).toEqual({ result: 'none', status: null });
    // Check 3, the 30 days of D-374.9: before this request's own created_at, by created_at or decided_at, any decided status, other bank requests of this person only.
    const old = (n: number, o: Parameters<typeof bankReq>[2]) => bankReq(ME, n, { hash: OLD, ...o });
    const recent = (rows: Row[], w2: Parameters<typeof run>[1] = {}) => checksOf(readOne(waiting(rows), w2))?.recent;
    const exact = recent([old(2, { status: 'APPROVED', at: before(CREATED, 30 * PEOPLE_DAY), decidedAt: before(CREATED, 29 * PEOPLE_DAY) })]);
    expect.soft(exact, 'exactly 30 days before: found (inclusive), one line, its time and status').toEqual({ result: 'found', requests: [{ request_id: reqId(2), at: before(CREATED, 30 * PEOPLE_DAY), status: 'approved' }] });
    expect.soft(keys(exact?.requests?.[0]), 'a line: request_id, at, status').toEqual(['at', 'request_id', 'status']);
    const justOut = recent([old(2, { status: 'DECLINED', at: before(CREATED, 30 * PEOPLE_DAY + 1000), decidedAt: before(CREATED, 30 * PEOPLE_DAY + 1000) })]);
    expect.soft(justOut, '30 days and one second before (made and decided): none').toEqual({ result: 'none', requests: [] });
    const justIn = recent([old(2, { status: 'CANCELLED', at: before(CREATED, 30 * PEOPLE_DAY - 1000), decidedAt: before(CREATED, 30 * PEOPLE_DAY - 1000) })]);
    expect.soft([justIn?.result, justIn?.requests?.[0]?.status], '30 days minus one second before: found, cancelled').toEqual(['found', 'cancelled']);
    const lateDecided = recent([old(2, { status: 'APPROVED', at: before(CREATED, 40 * PEOPLE_DAY), decidedAt: before(CREATED, 10 * PEOPLE_DAY) })]);
    expect.soft([lateDecided?.result, lateDecided?.requests?.[0]?.at], 'made 40 days before but decided 10 days before: found, shown with the day it was asked for').toEqual(['found', before(CREATED, 40 * PEOPLE_DAY)]);
    const declined = recent([old(2, { status: 'DECLINED', at: before(CREATED, 5 * PEOPLE_DAY), decidedAt: before(CREATED, 4 * PEOPLE_DAY) })]);
    expect.soft(declined?.requests?.map((x: any) => x.status), 'a declined one counts').toEqual(['declined']);
    const later = recent([old(2, { status: 'APPROVED', at: before(CREATED, -2 * PEOPLE_DAY), decidedAt: before(CREATED, -3 * PEOPLE_DAY) })]);
    expect.soft(later, 'a bank request made and decided AFTER this one is not an earlier change: none').toEqual({ result: 'none', requests: [] });
    const stillOpen = recent([old(2, { status: 'OPEN', at: before(CREATED, 3 * PEOPLE_DAY) })]);
    expect.soft(stillOpen, 'another bank request still waiting is not a decided change: none').toEqual({ result: 'none', requests: [] });
    const four = recent([5, 10, 15, 20].map((d, i) => old(2 + i, { status: 'APPROVED', at: before(CREATED, d * PEOPLE_DAY), decidedAt: before(CREATED, d * PEOPLE_DAY) })));
    expect.soft(four?.requests?.map((x: any) => x.request_id), 'four earlier ones: the three newest, newest first').toEqual([reqId(2), reqId(3), reqId(4)]);
    const otherType = recent([request(ME, { n: 2, type: 'id_number', status: 'APPROVED', at: before(CREATED, 3 * PEOPLE_DAY), decidedAt: before(CREATED, 2 * PEOPLE_DAY), previous: undefined })]);
    expect.soft(otherType?.result, 'another type of request does not count').toBe('none');
    const someoneElse = someone(40, { hash: H });
    const theirs = recent([bankReq(someoneElse.person, 2, { hash: OLD, status: 'APPROVED', at: before(CREATED, 3 * PEOPLE_DAY), decidedAt: before(CREATED, 2 * PEOPLE_DAY) })]);
    expect.soft(theirs?.result, 'another person\'s bank request does not count').toBe('none');
    const tableDown = readOne(waiting([old(2, { status: 'APPROVED', at: before(CREATED, 3 * PEOPLE_DAY), decidedAt: before(CREATED, 2 * PEOPLE_DAY) }), ...a.rows]), { failTableQueriesAfter: 1 });
    expect.soft([tableDown.status, checksOf(tableDown)?.recent, checksOf(tableDown)?.same_account?.result], `the person's requests not readable: recent not_checked, the others still worked out, 200 (${shown(tableDown)})`).toEqual([200, { result: 'not_checked', requests: [] }, 'found']);
    // Every other type, and a check that cannot run never blocks the read.
    const idRows = [profile({ ...ME, markers: { id_number: reqId(1) } }), secureWith(ME), request(ME, { n: 1, type: 'id_number' })];
    const idRead = readOne(idRows);
    expect.soft([idRead.status, checksOf(idRead), indexQueries(idRead).length], `an ID number request: checks null, no index Query (${shown(idRead)})`).toEqual([200, null, 0]);
    for (const type of ['tax_number', 'legal_name', 'date_of_birth'] as const) {
      const r = readOne([profile({ ...ME, markers: { [type]: reqId(1) } }), secureWith(ME), request(ME, { n: 1, type })]);
      expect.soft([r.status, checksOf(r)], `a ${type} request: checks null`).toEqual([200, null]);
    }
    expect.soft(readOne(waiting([...a.rows]), {}, 'adminA').status, 'the owner reads it too').toBe(200);
  });

  // ------------------------------------------------------------------------------------------------ AC-A5
  test('AC-A5 Company walk: company B holding the same number never shows on company A\'s request (a different hash, and the Query is A\'s); an index answering another company\'s row is dropped, never named and logged as a count; company B\'s HR gets 404; the company is the token\'s', async ({}, testInfo) => {
    once(testInfo);
    const inB = someone(50, { tenant: B, first: 'Bea', last: 'Ndlovu', hash: hashOf(B, DIGITS) });
    const own = someone(51, { first: 'Sipho', last: 'Dube', hash: H });
    const r = readOne(waiting([...inB.rows, ...own.rows]));
    expect.soft(names(checksOf(r)), `only company A's holder is named (${shown(r)})`).toEqual(['Sipho Dube']);
    expect.soft(r.raw, 'company B\'s person is not in the answer').not.toContain('Bea');
    expect.soft(indexQueries(r).map((q) => JSON.stringify(q.input?.ExpressionAttributeValues)).filter((v) => v.includes(B)), 'no Query of the index names company B').toEqual([]);
    // A stand-in index that answers wrongly: a row of company B (its key and its company) and a row whose key is B's but says A.
    const wrongB = { ...secureWith(inB.person, { hash: H }), tenant_id: av(B)['S'] ? { S: B } : { S: B } } as Row;
    const wrongKey = { ...secureWith(inB.person, { hash: H }), tenant_id: { S: A } } as Row;
    // A person whose key is company A's and whose index row is fine, but whose profile row says another company: never named.
    const odd = someone(55, { first: 'Odd', last: 'Profile', hash: H });
    const oddRows = [{ ...odd.rows[0]!, tenant_id: { S: B } } as Row, odd.rows[1]!];
    expect.soft(names(checksOf(readOne(waiting([...own.rows, ...oddRows])))), 'a profile that names another company is not listed').toEqual(['Sipho Dube']);
    const planted = readOne(waiting([...own.rows]), { indexPlant: { index: 'bank_account', rows: [wrongB, wrongKey] } });
    expect.soft(planted.status, `the stand-in index answering other companies' rows: still 200 (${shown(planted)})`).toBe(200);
    expect.soft(names(checksOf(planted)), 'those rows are dropped, never named').toEqual(['Sipho Dube']);
    expect.soft(planted.raw, 'the answer holds nothing of company B\'s person').not.toContain('Bea');
    const dropped = logLines(planted).filter((l) => l?.message === 'PERSON_ITEM_DROPPED');
    expect.soft(dropped.map((l) => l.count), 'the drop is logged as a count').toEqual([2]);
    expect.soft(Object.keys(dropped[0] ?? {}).filter((k) => !['level', 'message', 'count'].includes(k)), 'the line holds the count only').toEqual([]);
    const strings = planted.dynamo.flatMap((c) => JSON.stringify(c.input ?? {}).match(/TENANT#[A-Za-z0-9_]+/g) ?? []);
    expect.soft([...new Set(strings)].filter((s) => !s.startsWith(`TENANT#${A}`)), 'no read names another company\'s key').toEqual([]);
    // Company B's HR on company A's request.
    const theirs = readOne(waiting([...own.rows]), {}, 'hrB');
    expect.soft([theirs.status, theirs.body], 'company B\'s HR reading company A\'s request: 404 Not found').toEqual([404, NOT_FOUND]);
    expect.soft([indexQueries(theirs).length, theirs.writes.length], 'with no index Query and no write').toEqual([0, 0]);
    const theirDecide = run({ route: 'decide', who: 'hrB', body: { decision: 'approve', version: 4 } }, { rows: waiting([...own.rows]) });
    expect.soft([theirDecide.status, theirDecide.body], 'company B\'s HR deciding it: 404').toEqual([404, NOT_FOUND]);
    expect.soft(theirDecide.writes.length, 'and nothing written').toBe(0);
    // The company comes from the token: a header, query or path that names company B changes nothing.
    const named = run({ route: 'hrOne', headers: { 'x-tenant-id': B, 'x-company': B }, query: { tenant_id: B } }, { rows: waiting([...own.rows]) });
    expect.soft(names(checksOf(named)), 'a header or query naming company B changes nothing').toEqual(['Sipho Dube']);
    expect.soft(named.dynamo.flatMap((c) => JSON.stringify(c.input ?? {}).match(/TENANT#[A-Za-z0-9_]+/g) ?? []).filter((s) => !s.startsWith(`TENANT#${A}`)), 'no read names company B').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A6
  const decideAs = (rows: Row[], body: Record<string, unknown> = { decision: 'approve', version: 4 }, w: Parameters<typeof run>[1] = {}) => run({ route: 'decide', who: 'hrA', body }, { rows, ...w });
  const GUARD_KEYS = ['checked_at', 'recent', 'same_account', 'status', 'v', 'year']; // NH-558 adds `year`

  test('AC-A6 Deciding a bank change: the checks are looked at again and kept (guard_results) in the same update; approve sets the person\'s bank_hash to the request\'s (or removes it); decline leaves it; nothing else changes; the decided request keeps its checks', async ({}, testInfo) => {
    once(testInfo);
    const same = someone(10, { first: 'Sipho', last: 'Dube', hash: H });
    // Approve.
    const ap = decideAs(waiting([...same.rows], { own: OLD }));
    expect(ap.status, `approve answers 200 (${shown(ap)})`).toBe(200);
    const g = reqAfter(ap)?.['guard_results'];
    expect.soft(keys(g), 'guard_results: v, checked_at, the three checks and NH-558\'s year').toEqual(GUARD_KEYS);
    expect.soft(g?.v, 'version 1').toBe(1);
    expect.soft(g?.same_account?.result, 'looked at again at the decision: the same account is found').toBe('found');
    expect.soft((g?.same_account?.people ?? []).map((p: any) => p.person_id), 'and names the person').toEqual([same.person.id]);
    expect.soft(g?.status?.result, 'status looked at').toBe('none');
    expect.soft(typeof g?.checked_at === 'string' && !Number.isNaN(Date.parse(g.checked_at)), 'checked_at is a time').toBe(true);
    expect.soft(reqAfter(ap)?.['request_status'], 'the request is approved').toBe('APPROVED');
    expect.soft(secureAfter(ap)?.['bank_hash'], 'the person\'s bank_hash is the request\'s hash').toBe(H);
    expect.soft(secureAfter(ap)?.['bank_account']?.last4, 'the bank account is the new one').toBe(plain(waiting()[1]!)?.new_value?.last4 ?? secureAfter(ap)?.['bank_account']?.last4);
    expect.soft(ap.writes.filter((c) => c.op === 'TransactWriteItems').length, 'one transaction holds the decision, the guard results and the hash').toBe(1);
    const toRequest = txItems(ap).filter((t) => t.op === 'Update' && /guard_results/.test(resolved(t.input?.UpdateExpression, t.input?.ExpressionAttributeNames)));
    expect.soft(toRequest.length, 'guard_results is written by the update of the request itself').toBe(1);
    expect.soft(ap.raw, 'the answer holds no hash and no number').not.toMatch(HASHY);
    expect.soft(ap.raw, 'and no account number').not.toContain(DIGITS);
    const ack = checksOf(ap);
    expect.soft(ack?.kept_at, 'the answer shows the kept checks with kept_at').toBe(g?.checked_at);
    expect.soft(ack?.same_account?.result, 'the answer shows what was kept').toBe('found');
    // A request with no hash: the person's old hash goes.
    const none = decideAs(waiting([], { hash: null, own: OLD }));
    expect.soft(none.status, `approve of a request with no hash answers 200 (${shown(none)})`).toBe(200);
    expect.soft(Object.keys(secureAfter(none) ?? {}).includes('bank_hash'), 'no hash on the request: the person\'s old hash is removed').toBe(false);
    expect.soft(reqAfter(none)?.['guard_results']?.same_account?.result, 'and the check says not_checked').toBe('not_checked');
    // Decline.
    const dec = decideAs(waiting([...same.rows], { own: OLD }), { decision: 'decline', reason: 'The letter is not clear.' });
    expect.soft(dec.status, `decline answers 200 (${shown(dec)})`).toBe(200);
    expect.soft(keys(reqAfter(dec)?.['guard_results']), 'a decline keeps the checks too').toEqual(GUARD_KEYS);
    expect.soft(secureAfter(dec)?.['bank_hash'], 'a decline leaves the person\'s hash alone').toBe(OLD);
    expect.soft(reqAfter(dec)?.['request_status'], 'declined').toBe('DECLINED');
    // Other types: no checks, no hash.
    const idReq = request(ME, { n: 2, type: 'id_number' });
    const idRun = run({ route: 'decide', who: 'hrA', path: { id: ME.id, request_id: reqId(2) }, body: { decision: 'approve', version: 4 } }, { rows: [profile({ ...ME, markers: { id_number: reqId(2) } }), secureWith(ME, { hash: OLD }), idReq] });
    expect.soft(idRun.status, `an ID change is decided as before (${shown(idRun)})`).toBe(200);
    expect.soft(Object.keys(reqAfter(idRun, 2) ?? {}).includes('guard_results'), 'an ID request gets no guard_results').toBe(false);
    expect.soft(secureAfter(idRun)?.['bank_hash'], 'and the bank hash is untouched').toBe(OLD);
    expect.soft((idRun.body as any)?.request?.checks, 'and its answer says checks: null').toBeNull();
    // The decided request: its kept checks, not today's.
    const later = someone(20, { first: 'Later', last: 'Holder', hash: H });
    const kept = { v: 1, checked_at: '2026-12-11T09:00:00.000Z', same_account: { result: 'none', people: [], more: 0 }, status: { result: 'none', status: 'ACTIVE' }, recent: { result: 'none', requests: [] } };
    const decided = run({ route: 'hrOne', who: 'hrA' }, { rows: me([bankReq(ME, 1, { hash: H, status: 'APPROVED', decidedAt: '2026-12-11T09:00:00.000Z', extra: { guard_results: kept } }), ...later.rows]) });
    expect.soft(decided.status, `HR reads the decided request (${shown(decided)})`).toBe(200);
    expect.soft(checksOf(decided)?.same_account?.result, 'the kept checks come back, not a new look: later holders do not show').toBe('none');
    expect.soft(checksOf(decided)?.kept_at, 'with kept_at').toBe('2026-12-11T09:00:00.000Z');
    expect.soft(indexQueries(decided).length, 'no Query of the bank_account index for a decided request').toBe(0);
    expect.soft(decided.raw, 'no hash in the answer').not.toMatch(HASHY);
    const oldDecided = run({ route: 'hrOne', who: 'hrA' }, { rows: me([bankReq(ME, 1, { hash: H, status: 'APPROVED', decidedAt: '2026-12-11T09:00:00.000Z' })]) });
    expect.soft(oldDecided.status, 'a request decided before this card has no kept checks and still reads').toBe(200);
    expect.soft((oldDecided.body as any)?.request?.checks ?? null, 'its checks are null').toBeNull();
    // Whoever is not HR, and the person themselves, decide nothing.
    const mine = run({ route: 'decide', who: 'me', body: { decision: 'approve', version: 4 } }, { rows: waiting() });
    expect.soft([mine.status, mine.writes.length], 'the employee cannot decide: 403 and no write').toEqual([403, 0]);
  });

  test('AC-A6b The decision command: bank_hash is a text "v1:"+64 hex, or null to remove, and must be said for a bank change; guard_results is only for a decided bank request, holds the known keys and no hash', async ({}, testInfo) => {
    once(testInfo);
    const mod = await import(pathToFileURL(ITEMS).href);
    const base = { request_id: reqId(1), created_at: CREATED, request_type: 'bank_account', decision: 'APPROVED', decided_by: SUB.hr, decided_by_name: 'Naledi Sithole', effective_from: '2026-12-19', expected_version: 4 };
    const input = { tenant_id: A, person_id: ME.id, origin: 'hr', changed_by: SUB.hr, changed_at: '2026-12-19T08:00:00.000Z' };
    const secure = (hash: unknown) => ({ field: 'bank_account', value: { ct: 'T0xEQ1Q=', last4: '9035' }, ...(hash === undefined ? {} : { bank_hash: hash }) });
    const guard = { v: 1, checked_at: '2026-12-19T08:00:00.000Z', same_account: { result: 'none', people: [], more: 0 }, status: { result: 'none', status: 'ACTIVE' }, recent: { result: 'none', requests: [] } };
    const make = (o: Record<string, unknown>) => () => mod.decideRequestCommand(TABLE, input, { ...base, ...o });
    expect(make({ secure: secure(H), guard_results: guard }), 'a hash and the checks are accepted').not.toThrow();
    expect(make({ secure: secure(null), guard_results: guard }), 'null (remove) is accepted').not.toThrow();
    expect(make({ secure: secure(undefined) }), 'a bank change that does not say its hash is refused').toThrow();
    for (const bad of ['', 'v1:abc', `v2:${'0'.repeat(64)}`, `v1:${'G'.repeat(64)}`, `V1:${'0'.repeat(64)}`, 42, {}]) expect(make({ secure: secure(bad) }), `bank_hash ${JSON.stringify(bad)} is refused`).toThrow();
    expect(make({ request_type: 'id_number', secure: { field: 'id_number', value: { ct: 'T0xEQ1Q=', last4: '2088' }, bank_hash: H } }), 'bank_hash on an ID change is refused').toThrow();
    expect(make({ request_type: 'id_number', guard_results: guard }), 'guard_results on an ID change is refused').toThrow();
    expect(make({ decision: 'CANCELLED', effective_from: undefined, expected_version: undefined, guard_results: guard }), 'guard_results on a cancel is refused').toThrow();
    for (const [why, bad] of [['a hash-looking key', { ...guard, new_bank_hash: H }], ['an unknown key', { ...guard, extra: 1 }], ['a long text', { ...guard, status: { result: 'none', status: 'x'.repeat(300) } }]] as const) {
      expect(make({ secure: secure(H), guard_results: bad }), `guard_results with ${why} is refused`).toThrow();
    }
    const cmd = mod.decideRequestCommand(TABLE, input, { ...base, secure: secure(H), guard_results: guard });
    const removing = JSON.stringify(mod.decideRequestCommand(TABLE, input, { ...base, secure: secure(null), guard_results: guard }));
    expect.soft(removing, 'null removes the person\'s old hash in the same update (REMOVE bank_hash)').toContain('REMOVE bank_hash');
    expect.soft(removing, 'and sets no hash').not.toMatch(/bank_hash = :/);
    expect.soft(JSON.stringify(mod.decideRequestCommand(TABLE, input, { ...base, secure: secure(H), guard_results: guard })), 'a hash is set and no hash is removed').not.toContain('REMOVE bank_hash');
    const text = JSON.stringify(cmd);
    expect.soft(text.match(/bank_hash/g)?.length ?? 0, 'the hash is written once, to the SECURE item').toBeGreaterThan(0);
    expect.soft((cmd.TransactItems ?? []).length, 'the same items as before: request, profile, secure, history none').toBe(3);
  });

  // ------------------------------------------------------------------------------------------------ AC-A7
  test('AC-A7 The onboarding fill: a passed bank letter sets bank_hash in the same update that fills bank_account; a missing key fills without a hash and logs one reason; a field already filled is kept with its hash; an ID letter reads no secret; HR\'s answer never changes', async ({}, testInfo) => {
    once(testInfo);
    const bankVer = { accountNumber: '1520449035', bankName: S366.bank, branchCode: S366.branch, accountType: S366.acctType };
    const ok = review(reviewWorld({ ver: bankVer }));
    expect(ok.status, `PASSED answers 200 (${shown(ok)})`).toBe(200);
    expect.soft(johnSecure(ok)?.['bank_hash'], 'the hash is set').toBe(hashOf(A, '1520449035'));
    expect.soft(typeof johnSecure(ok)?.['bank_account']?.ct, 'with the bank value').toBe('string');
    const txs = ok.writes.filter((c) => c.op === 'TransactWriteItems' && JSON.stringify(c.input ?? {}).includes('SECURE'));
    expect.soft(txs.length, 'one transaction fills the field').toBe(1);
    const secureWrites = txs.flatMap((t) => (t.input?.TransactItems ?? []).map((i: any) => i.Update ?? i.Put).filter((u: any) => u && (u.Key?.sk?.S === 'SECURE' || u.Item?.sk?.S === 'SECURE')));
    expect.soft(secureWrites.length, 'the SECURE item is written once').toBe(1);
    expect.soft(JSON.stringify(secureWrites[0]), 'and that one write holds the hash with the bank value').toMatch(/bank_hash/);
    expect.soft(ok.secretCalls.length, 'the key is read once').toBe(1);
    expect.soft(ok.secretCalls[0]?.secretId ?? JSON.stringify(ok.secretCalls[0]), 'by the secret\'s name').toContain(SECRET_ID);
    expect.soft(ok.all, 'no key, hash or number in any log').not.toMatch(/v1:[0-9a-f]{64}|1520449035|1520 449 035/);
    expect.soft(missingLines(ok).length, 'no missing-key line when the key is good').toBe(0);
    // A key that is not there: the fill goes on without a hash, one line with the reason.
    for (const [name, o, reason] of [['no secret', { secrets: {} }, 'NOT_FOUND'], ['denied', { secretFail: 'denied' as const }, 'DENIED'], ['the setting missing', { env: { BANK_HASH_SECRET_ID: undefined } }, 'NO_SETTING']] as const) {
      const r = review(reviewWorld({ ver: bankVer }), o as any);
      expect.soft(r.status, `${name}: HR's answer is still 200`).toBe(200);
      expect.soft(typeof johnSecure(r)?.['bank_account']?.ct, `${name}: the bank value is still filled`).toBe('string');
      expect.soft(Object.keys(johnSecure(r) ?? {}).includes('bank_hash'), `${name}: with no hash`).toBe(false);
      const lines = missingLines(r);
      expect.soft(lines.map((l) => l.reason), `${name}: one line with the reason`).toEqual([reason]);
      expect.soft(r.all, `${name}: no number in the logs`).not.toMatch(/1520449035/);
    }
    // HR's answer is the same with or without the key.
    const noKey = review(reviewWorld({ ver: bankVer }), { secrets: {} });
    const answer = (r: Out) => { const { hr_decided_at: _t, ...rest } = (r.body ?? {}) as Record<string, unknown>; return rest; };
    expect.soft(answer(noKey), 'HR\'s answer is the same with or without the key').toEqual(answer(ok));
    // Already filled: kept, hash and all.
    const filledAlready = review(reviewWorld({ ver: bankVer, secure: { bank_account: { ct: 'T0xEQ1Q=', last4: '1111' }, bank_hash: OLD } }));
    expect.soft(johnSecure(filledAlready)?.['bank_account'], 'a field already filled stays').toEqual({ ct: 'T0xEQ1Q=', last4: '1111' });
    expect.soft(johnSecure(filledAlready)?.['bank_hash'], 'and its hash is not replaced').toBe(OLD);
    // A passed ID letter: no key read, no hash.
    const idLetter = review(reviewWorld({ type: 'NATIONAL_ID' }));
    expect.soft(idLetter.status, 'an ID letter is passed as before').toBe(200);
    expect.soft(idLetter.secretCalls.length, 'and reads no secret').toBe(0);
    expect.soft(Object.keys(johnSecure(idLetter) ?? {}).includes('bank_hash'), 'and sets no hash').toBe(false);
    // An ID letter that also carries an account number (odd data) still reads no secret and sets no hash: only a bank letter is hashed.
    const idWithNumber = review(reviewWorld({ type: 'NATIONAL_ID', ver: { idNumber_encrypted: S366.docIdCt, idNumber_last4: S366.docIdLast4, accountNumber: '1520449035' } }));
    expect.soft([idWithNumber.status, idWithNumber.secretCalls.length, Object.keys(johnSecure(idWithNumber) ?? {}).includes('bank_hash')], 'an ID letter with an account number in it: 200, no secret read, no hash').toEqual([200, 0, false]);
    // Failed, or not passed: nothing is written, no key is read.
    const failed = review(reviewWorld({ ver: bankVer }), { decision: 'FAILED' });
    expect.soft([failed.secretCalls.length, johnSecure(failed)], 'a failed letter reads no key and fills nothing').toEqual([0, undefined]);
    // Unusable numbers: no hash.
    for (const typed of ['12345', '12345678901234567']) {
      const r = review(reviewWorld({ ver: { ...bankVer, accountNumber: typed } }));
      expect.soft(Object.keys(johnSecure(r) ?? {}).includes('bank_hash'), `${typed.length} digits: no hash`).toBe(false);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-A8
  const PROD = '937137806477';
  const DEV_ACCOUNT = { Account: '424556617428', Arn: 'arn:aws:sts::424556617428:assumed-role/x/y' };
  const stored = (rows: Row[], extra: Record<string, unknown> = {}) => ({ tables: { [DEV_TABLE]: rows, 'naleko-people-prod-core-people': rows }, ...extra } as Parameters<typeof runHash>[1]);
  const secureOfRows = (r: { tables: Record<string, any[]> }, p: { id: string; tenant?: string }) => plain((r.tables[DEV_TABLE] ?? []).find((i: any) => i['pk']?.S === `TENANT#${p.tenant ?? A}#PERSON#${p.id}` && i['sk']?.S === 'SECURE'));

  test('AC-A8 The back-fill script: a dry run counts and writes nothing; --apply gives each bank account its company\'s hash with origin migration, on the same ciphertext only; safe to run again; a missing key, the wrong account or a company that differs writes nothing; the output holds counts only', async ({}, testInfo) => {
    once(testInfo);
    const one = someone(1, { digits: '1520099035', hash: null });
    const two = someone(2, { digits: '1520099035', hash: null });            // the same number in the same company
    const inB = someone(3, { tenant: B, digits: '1520099035', hash: null });  // the same number in another company
    const done = someone(4, { digits: '2000000001', hash: OLD });
    const short = someone(5, { digits: '12345', hash: null });
    const rows = [...one.rows, ...two.rows, ...inB.rows, ...done.rows, ...short.rows];
    const counts = (o: { stdout: string }) => Object.fromEntries(o.stdout.trim().split('\n').filter(Boolean).map((l) => { const [k, v] = l.split(': '); return [k, Number(v)]; }));
    // Dry run.
    const dry = runHash(['--env', 'dev'], stored(rows));
    expect.soft(dry.code, `a dry run ends well (${dry.stderr.slice(0, 200)})`).toBe(0);
    expect.soft(dry.writes.length, 'a dry run writes nothing').toBe(0);
    expect.soft(counts(dry)['to hash'], 'and counts what it would hash').toBe(3);
    expect.soft(counts(dry)['already hashed'], 'and what is hashed already').toBe(1);
    // Apply.
    const ap = runHash(['--env', 'dev', '--apply'], stored(rows));
    expect.soft(ap.code, `--apply ends well (${ap.stderr.slice(0, 200)})`).toBe(0);
    expect.soft(counts(ap)['hashed'], 'three are hashed').toBe(3);
    expect.soft(secureOfRows(ap, one.person)?.['bank_hash'], 'company A\'s hash').toBe(hashOf(A, '1520099035'));
    expect.soft(secureOfRows(ap, two.person)?.['bank_hash'], 'the same number in the same company gives the same hash').toBe(hashOf(A, '1520099035'));
    expect.soft(secureOfRows(ap, inB.person)?.['bank_hash'], 'the same number in company B gives company B\'s hash').toBe(hashOf(B, '1520099035'));
    expect.soft(hashOf(A, '1520099035') === hashOf(B, '1520099035'), 'and the two differ').toBe(false);
    expect.soft(secureOfRows(ap, done.person)?.['bank_hash'], 'one already hashed is not touched').toBe(OLD);
    expect.soft(Object.keys(secureOfRows(ap, short.person) ?? {}).includes('bank_hash'), 'a number under six digits gets no hash').toBe(false);
    const before1 = secureOfRows({ tables: { [DEV_TABLE]: rows } }, one.person) ?? {};
    const after1 = secureOfRows(ap, one.person) ?? {};
    expect.soft(after1['origin'], 'origin is migration').toBe('migration');
    expect.soft(after1['changed_by'], 'changed_by names the script').toBe('migration:hash-bank-accounts');
    expect.soft(Object.keys(after1).sort(), 'the same attributes plus bank_hash').toEqual([...Object.keys(before1), 'bank_hash'].sort());
    expect.soft(after1['bank_account'], 'the bank value itself is the same').toEqual(before1['bank_account']);
    expect.soft(ap.writes.length, 'one write each for the three').toBe(3);
    const cond = ap.writes.map((w) => `${w.input?.ConditionExpression ?? ''}`).join(' | ');
    expect.soft(cond, 'every write holds a condition: the same ciphertext and no hash yet').toMatch(/bank_account/);
    expect.soft(cond, 'and no hash yet').toMatch(/attribute_not_exists\(\s*(#\w+|bank_hash)\s*\)/);
    expect.soft(ap.stdout + ap.stderr + ap.all, 'output holds counts only: no number, hash or key').not.toMatch(/1520099035|2000000001|v1:[0-9a-f]{16}|bank_hash|AAAA|[A-Za-z0-9+/]{40,}={0,2}/);
    // Again: nothing to do.
    const again = runHash(['--env', 'dev', '--apply'], stored(Object.values(ap.tables[DEV_TABLE] ?? []) as Row[]));
    expect.soft([again.code, again.writes.length], 'run again: nothing is written').toEqual([0, 0]);
    expect.soft(counts(again)['already hashed'], 'all four are hashed already').toBe(4);
    // One company only.
    const onlyB = runHash(['--env', 'dev', '--apply', '--tenant', B], stored(rows));
    expect.soft(secureOfRows(onlyB, inB.person)?.['bank_hash'], '--tenant: that company is hashed').toBe(hashOf(B, '1520099035'));
    expect.soft(Object.keys(secureOfRows(onlyB, one.person) ?? {}).includes('bank_hash'), 'and the others are not').toBe(false);
    // The company on the item differs from the company in its key: skipped, and the run says so.
    const odd = someone(6, { digits: '1520099035', hash: null });
    const oddRows = odd.rows.map((r) => (r['sk']?.S === 'SECURE' ? { ...r, tenant_id: { S: B } } : r));
    const mismatch = runHash(['--env', 'dev', '--apply'], stored(oddRows));
    expect.soft([mismatch.writes.length, mismatch.code === 0], 'a company that differs from the key: no write, and the run does not end well').toEqual([0, false]);
    expect.soft(counts(mismatch)['skipped, company differs'], 'it is counted').toBe(1);
    // The key is missing, short or denied: nothing is read from the table or written.
    for (const [name, world] of [['no secret', { secrets: {} }], ['a short key', { secrets: { [SECRET_ID]: { AWSCURRENT: Buffer.from('short').toString('base64') } } }], ['denied', { secretFail: 'denied' as const }]] as const) {
      const r = runHash(['--env', 'dev', '--apply'], { ...stored(rows), ...world } as any);
      expect.soft([name, r.code !== 0, r.writes.length], `${name}: it stops with no write`).toEqual([name, true, 0]);
      expect.soft(r.stdout, `${name}: nothing counted`).toBe('');
    }
    // The account.
    const wrongProd = runHash(['--env', 'prod', '--apply'], stored(rows, { sts: { Account: PROD, Arn: 'arn:aws:sts::937137806477:assumed-role/x/y' } }));
    expect.soft([wrongProd.code, wrongProd.writes.length], 'prod --apply without the prod account number: refused, no write').toEqual([2, 0]);
    const devAsProd = runHash(['--env', 'prod', '--apply', '--prod-account', PROD], stored(rows, { sts: DEV_ACCOUNT }));
    expect.soft([devAsProd.code !== 0, devAsProd.writes.length], 'prod asked, but the sign-in is the dev account: no write').toEqual([true, 0]);
    const prodAsDev = runHash(['--env', 'dev', '--apply'], stored(rows, { sts: { Account: PROD, Arn: 'arn:aws:sts::937137806477:assumed-role/x/y' } }));
    expect.soft([prodAsDev.code !== 0, prodAsDev.writes.length], 'dev asked, but the sign-in is the prod account: no write').toEqual([true, 0]);
    const noSts = runHash(['--env', 'dev', '--apply'], stored(rows, { stsFails: true }));
    expect.soft([noSts.code !== 0, noSts.writes.length], 'the account cannot be asked: no read, no write').toEqual([true, 0]);
    const noEnv = runHash(['--apply'], stored(rows));
    expect.soft([noEnv.code, noEnv.writes.length], 'no --env: refused').toEqual([2, 0]);
    // Unreadable ciphertext.
    const bad = someone(7, { hash: null, digits: '1520099035' });
    const badRows = bad.rows.map((r) => (r['sk']?.S === 'SECURE' ? { ...r, bank_account: { M: { ct: { S: 'not-a-ciphertext' }, last4: { S: '9035' } } } } : r));
    const unreadable = runHash(['--env', 'dev', '--apply'], stored(badRows));
    expect.soft([unreadable.writes.length, unreadable.code !== 0, counts(unreadable)['unreadable']], 'a ciphertext that cannot be opened: no write, counted, the run does not end well').toEqual([0, true, 1]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A9
  test('AC-A9 Nothing leaks: no account number, key or hash in any answer, log or event; an employee, the people list and the person\'s record never get checks, guard_results or a hash; no AI is called', async ({}, testInfo) => {
    once(testInfo);
    const HEX = /v1:[0-9a-f]{64}/;
    const other = someone(10, { first: 'Sipho', last: 'Dube', hash: H, digits: DIGITS });
    const rows = waiting([...other.rows], { own: H, hash: H });
    const decided = me([bankReq(ME, 1, { hash: H, status: 'APPROVED', decidedAt: '2026-12-11T09:00:00.000Z', extra: { guard_results: { v: 1, checked_at: '2026-12-11T09:00:00.000Z', same_account: { result: 'found', people: [{ person_id: other.person.id, name: 'Sipho Dube' }], more: 0 }, status: { result: 'none', status: 'ACTIVE' }, recent: { result: 'none', requests: [] } } } }), ...other.rows], { hash: H });
    const runs: [string, Out][] = [
      ['send', send(DIGITS.replace(/(\d{4})(\d{3})(\d{3})/, '$1 $2 $3'))],
      ['send with no key', send(DIGITS, {}, { BANK_HASH_SECRET_ID: undefined })],
      ['send with a denied key', send(DIGITS, { secretFail: 'denied' })],
      ['the employee\'s list', run({ route: 'myList' }, { rows: decided })],
      ['the employee cancels', run({ route: 'myCancel' }, { rows })],
      ['HR reads one', run({ route: 'hrOne', who: 'hrA' }, { rows })],
      ['HR reads a decided one', run({ route: 'hrOne', who: 'hrA' }, { rows: decided })],
      ['HR lists', run({ route: 'hrList', who: 'hrA' }, { rows: decided })],
      ['HR approves', decideAs(rows)],
      ['HR declines', decideAs(rows, { decision: 'decline', reason: 'Not clear.' })],
      ['the person\'s record', getRecord({ rows: decided })],
      ['the index stops answering', run({ route: 'hrOne', who: 'hrA' }, { rows, failIndex: 'bank_account' })],
    ];
    for (const [name, r] of runs) {
      expect.soft(r.status, `${name}: answers (${shown(r)})`).toBeLessThan(500);
      expect.soft(r.raw, `${name}: no account number in the answer`).not.toContain(DIGITS);
      expect.soft(r.raw, `${name}: no hash in the answer`).not.toMatch(HEX);
      expect.soft(r.all, `${name}: no account number, hash or key in any log or error`).not.toMatch(new RegExp(`${DIGITS}|v1:[0-9a-f]{64}|${KEY_B64.replace(/[+/=]/g, '.')}|${KEY_RAW_HEX}`));
      expect.soft(JSON.stringify(r.logs), `${name}: no person's name in any log line (another person's name is the answer's, never a log's)`).not.toMatch(/Sipho|Dube|Naledi|Sithole|Thandiwe|Dlamini/);
      expect.soft(JSON.stringify(r.events), `${name}: no number, hash or key in any event`).not.toMatch(new RegExp(`${DIGITS}|v1:[0-9a-f]{64}|${KEY_RAW_HEX}`));
      expect.soft(r.calls.filter((c) => /bedrock|textract|comprehend|sagemaker/i.test(String(c.service))).length, `${name}: no AI call`).toBe(0);
    }
    // The employee's side and the list: nothing of the guard.
    for (const [name, r] of runs.filter(([n]) => /employee|send|cancel|lists|record/.test(n))) {
      expect.soft(r.raw, `${name}: no checks, no guard_results, no hash field`).not.toMatch(/"checks"|guard_results|new_bank_hash|bank_hash|same_account/);
    }
    // Stored: a hash is a stored attribute of the SECURE item and of the request, nowhere else.
    const sent = send(DIGITS);
    for (const [table, items] of Object.entries(sent.tables)) {
      for (const item of items as Row[]) {
        const text = JSON.stringify(item);
        if (!/v1:[0-9a-f]{64}/.test(text)) continue;
        expect.soft([item['kind']?.S, Object.keys(item).filter((k) => /v1:[0-9a-f]{64}/.test(JSON.stringify(item[k]))).sort()], `${table}: a hash sits only in new_bank_hash of the request`).toEqual(['REQ', ['new_bank_hash']]);
      }
    }
    expect.soft(JSON.stringify(sent.tables), 'the key is stored nowhere').not.toContain(KEY_RAW_HEX);
    const approved = decideAs(rows);
    for (const item of (approved.tables[TABLE] ?? []) as Row[]) {
      const where = Object.keys(item).filter((k) => /v1:[0-9a-f]{64}/.test(JSON.stringify(item[k]))).sort();
      expect.soft([item['sk']?.S?.startsWith('REQ#') ? 'REQ' : item['sk']?.S, where.filter((k) => k !== 'new_bank_hash' && k !== 'bank_hash')], 'after a decision a hash sits only in bank_hash of SECURE and new_bank_hash of the request').toEqual([item['sk']?.S?.startsWith('REQ#') ? 'REQ' : item['sk']?.S, []]);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-A10
  test('AC-A10 Terraform and the declaration: the key\'s secret (never destroyed, no value in code), read by myRequests and reviewDocumentVerification only; the hash index read by the two HR request roles only; settings, log filters and alarm; the module needs no package; on the landing pull request nothing else moved and the pins and permission checks pass', () => {
    once(test.info());
    test.setTimeout(10 * 60_000);
    const all = blocks(tfFiles(), 'resource');
    const iam = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })) as { owners: Record<string, { lines?: string[] }> };
    // The secret: made by Terraform, never destroyed, never given a value.
    const secret = all.filter((b) => b.labels[0] === 'aws_secretsmanager_secret' && /name\s*=\s*"naleko\/people\/bank-hash-key"/.test(b.body));
    expect(secret.length, 'one secret named naleko/people/bank-hash-key').toBe(1);
    const label = secret[0]!.labels[1]!;
    expect.soft(/prevent_destroy\s*=\s*true/.test(stripComments(secret[0]!.body)), 'the secret cannot be destroyed (prevent_destroy)').toBe(true);
    expect.soft(/recovery_window_in_days\s*=\s*0\b/.test(secret[0]!.body), 'and is not set to go at once').toBe(false);
    expect.soft(all.filter((b) => /^aws_secretsmanager_secret_(version|policy|rotation)$/.test(b.labels[0]!) && b.body.includes(`aws_secretsmanager_secret.${label}`)).map((b) => b.labels[0]), 'no secret value, policy or rotation in Terraform').toEqual([]);
    expect.soft(all.filter((b) => /^aws_dynamodb_table_item$/.test(b.labels[0]!)).length, 'Terraform manages no table data').toBe(0);
    // Who reads the secret, and who queries the index.
    const holders = (re: RegExp) => Object.entries(iam.owners).filter(([k, v]) => /aws_iam_role_policy\./.test(k) && (v.lines ?? []).some((l) => re.test(l))).map(([k]) => k.replace(/^.*aws_iam_role_policy\./, '')).sort();
    const secretLines = Object.entries(iam.owners).flatMap(([k, v]) => (v.lines ?? []).filter((l) => l.includes(`aws_secretsmanager_secret.${label}.`) || l.includes('bank-hash-key')).map((l) => `${k.replace(/^.*\./, '')}: ${l}`)).sort();
    // NH-374.3: the dev apply role (bootstrap, PR 839) may make and tag the secret, nothing else: this one line, by exact text. Reading or writing the value, or any other resource, is a different line and fails here.
    const APPLY_ROLE_LINE = 'bank_hash_key_secret_statement: bank_hash_key_secret_statement = {Sid="CreateBankHashKeySecret"Effect="Allow"Action=["secretsmanager:CreateSecret","secretsmanager:TagResource","secretsmanager:UntagResource"]Resource="arn:aws:secretsmanager:${var.region}:${var.account_id}:secret:naleko/people/bank-hash-key-*"}';
    const applyLines = secretLines.filter((l) => l.startsWith('bank_hash_key_secret_statement:'));
    expect.soft(secretLines.filter((l) => !l.startsWith('bank_hash_key_secret_statement:')), 'the key is readable by exactly these two roles, GetSecretValue only').toEqual([
      `my_requests: Allow secretsmanager:GetSecretValue aws_secretsmanager_secret.${label}.arn null`,
      `review_document_verification: Allow secretsmanager:GetSecretValue aws_secretsmanager_secret.${label}.arn null`,
    ]);
    expect.soft(applyLines, 'the dev apply role line: make and tag the secret only, no value read or write, no other resource').toEqual([APPLY_ROLE_LINE]);
    expect.soft(holders(/index\/bank_account/), 'the hash index is queried by exactly the two HR request roles').toEqual(['person_request_decide', 'person_requests_read']);
    for (const r of ['person_requests_read', 'person_request_decide']) {
      const ls = (iam.owners[`infra/aws_iam_role_policy.${r}`]?.lines ?? []).filter((l) => /index\/bank_account/.test(l));
      expect.soft(ls, `${r}: Query on the hash index, and nothing more on it`).toEqual(['Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/bank_account null']);
    }
    // Settings: the name of the secret on the two Lambdas that read it, on no other.
    const fnSettings = (name: string) => {
      const fn = all.find((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`function_name\\s*=\\s*"${name}"`).test(b.body));
      expect(fn, `a function named ${name}`).toBeTruthy();
      return Object.fromEntries([...stripComments(fn!.body).matchAll(/^\s*([A-Z_]+)\s*=\s*(\S+)\s*$/gm)].map((m) => [m[1], m[2]]));
    };
    for (const n of ['myRequests', 'reviewDocumentVerification']) expect.soft(fnSettings(n)['BANK_HASH_SECRET_ID'], `${n}: BANK_HASH_SECRET_ID names the secret`).toBe(`aws_secretsmanager_secret.${label}.name`);
    for (const n of ['personRequestsRead', 'personRequestDecide', 'personGet', 'myRequestProofLink']) expect.soft(fnSettings(n)['BANK_HASH_SECRET_ID'], `${n}: no setting for the key`).toBeUndefined();
    // The alarm: a saved bank request or letter with no hash is heard.
    const filters = all.filter((b) => b.labels[0] === 'aws_cloudwatch_log_metric_filter' && /BANK_HASH_KEY_MISSING/.test(b.body));
    expect.soft(filters.map((b) => /log_group_name\s*=\s*"([^"]+)"/.exec(b.body)?.[1]).sort(), 'one filter on each log group that can hash').toEqual(['/aws/lambda/myRequests', '/aws/lambda/reviewDocumentVerification']);
    const metric = /metric_transformation\s*\{[^}]*name\s*=\s*"([^"]+)"/.exec(filters[0]?.body ?? '')?.[1];
    expect.soft(filters.every((b) => new RegExp(`name\\s*=\\s*"${metric}"`).test(b.body)), 'both filters count the same metric').toBe(true);
    const alarm = all.find((b) => b.labels[0] === 'aws_cloudwatch_metric_alarm' && new RegExp(`metric_name\\s*=\\s*"${metric}"`).test(b.body));
    expect.soft(alarm !== undefined && /threshold\s*=\s*1\b/.test(alarm.body) && /comparison_operator\s*=\s*"GreaterThanOrEqualToThreshold"/.test(alarm.body) && /alarm_actions/.test(alarm.body), 'one alarm on that metric: one is enough, and someone is told').toBe(true);
    // The module needs no package: Lambdas without a package-lock cannot load one.
    const mod = readFileSync(BANK_HASH_FILE, 'utf8');
    const imports = [...stripComments(mod).matchAll(/(?:^|\n)\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect.soft(imports.filter((i) => i !== 'node:crypto'), 'lambda/shared/bank-hash.mjs imports only node:crypto').toEqual([]);
    // The declaration is the card's.
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-374.json'), 'utf8')) as { card: string; iam: { role: string; line: string }[] };
    expect(declared.card, 'allow/nh-374.json is the card\'s').toBe('nh-374');
    const declaredFor = (role: string) => declared.iam.filter((x) => x.role.endsWith(`aws_iam_role_policy.${role}`)).map((x) => x.line).sort();
    for (const r of ['my_requests', 'review_document_verification']) expect.soft(declaredFor(r), `the declaration holds ${r}'s key line`).toEqual([`Allow secretsmanager:GetSecretValue aws_secretsmanager_secret.${label}.arn null`]);
    for (const r of ['person_requests_read', 'person_request_decide']) expect.soft(declaredFor(r), `the declaration holds ${r}'s index line`).toEqual(['Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/bank_account null']);
    // On the pull request that brings the card in: nothing else moved, and the guarded checks pass.
    const base = baseCommit();
    if (!landing(base)) return;
    const was = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO, '--at', base], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })) as { owners: Record<string, { lines?: string[] }> };
    const moved = [...new Set([...Object.keys(was.owners), ...Object.keys(iam.owners)])].filter((k) => JSON.stringify(was.owners[k] ?? null) !== JSON.stringify(iam.owners[k] ?? null)).map((k) => k.replace(/^.*\./, '')).sort();
    expect.soft(moved.filter((k) => !['my_requests', 'review_document_verification', 'person_requests_read', 'person_request_decide', label].includes(k)), 'no other role or policy changed').toEqual([]);
    for (const k of ['my_requests', 'review_document_verification', 'person_requests_read', 'person_request_decide']) {
      const key = Object.keys(iam.owners).find((o) => o.endsWith(`aws_iam_role_policy.${k}`)) ?? '';
      const added = (iam.owners[key]?.lines ?? []).filter((l) => !(was.owners[key]?.lines ?? []).includes(l));
      const removed = (was.owners[key]?.lines ?? []).filter((l) => !(iam.owners[key]?.lines ?? []).includes(l));
      expect.soft([k, removed, added.length], `${k}: a line added, none taken away`).toEqual([k, [], 1]);
    }
    const check = runPinsCheck(REPO);
    expect(check.timedOut, `the pins check ran to the end (${check.ms} ms)`).toBe(false);
    expect([check.status, check.output.match(/ok: every guarded change is declared exactly/)?.[0]], `every guarded change is declared exactly:\n${check.output.slice(-1200)}`).toEqual([0, 'ok: every guarded change is declared exactly']);
    let perm = { status: 0, out: '' };
    try { perm.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      perm = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(perm.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${perm.out.slice(-1200)}`).toBe(0);
  });
});

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitHas(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
/** The pull request that brings the card in: the base has no lambda/shared/bank-hash.mjs, this tree has it. */
const landing = (base: string): boolean => !gitHas(base, 'lambda/shared/bank-hash.mjs') && existsSync(BANK_HASH_FILE);
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}

// ---------------------------------------------------------------- AC-A11 On pepla-dev (judged after merge)

test('AC-A11 @pepla-dev Company A\'s HR reads the seeded waiting bank request on the real API: it carries the three checks (nobody else holds that fake hash; the person is not leaving), the answer holds no hash or number, and company B\'s HR gets 404 for it; nothing is decided', async ({ page, signIn: signInPage, hr, employee }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-A1 to AC-A10 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop (the seed runs once).');
  test.setTimeout(6 * 60_000);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const bLogin = { email: process.env['E2E_B_HR_EMAIL'] ?? '', password: process.env['E2E_B_HR_PASSWORD'] ?? '' };
  expect(bLogin.email && bLogin.password, 'company B\'s HR login (E2E_B_HR_EMAIL, E2E_B_HR_PASSWORD) is set').toBeTruthy();
  const tokenOf = async (login: { email: string; password: string }): Promise<string> => {
    let token = '';
    const listen = async (r: import('@playwright/test').Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    await forgetSignIn(page);
    await signInPage.open();
    await signInPage.signInAs(login);
    await expect.poll(() => token, { message: `Cognito hands ${login.email.split('@')[0]} an ID token`, timeout: 30_000 }).not.toBe('');
    page.off('response', listen);
    return token;
  };
  const get = async (path: string, t: string) => {
    const r = await page.request.fetch(`${api}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${t}` } });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const e = await tokenOf(employee);
  const mine = await get('/v1/me/requests', e);
  expect(mine.status, `the employee reads their requests (${mine.text.slice(0, 200)})`).toBe(200);
  const seeded = ((mine.body?.requests ?? []) as any[]).find((x) => x.request_type === 'bank_account' && x.status === 'waiting');
  expect(seeded, 'the seed left a waiting bank request').toBeTruthy();
  expect.soft(mine.text, 'the employee\'s list holds no checks and no hash').not.toMatch(/"checks"|guard_results|bank_hash|v1:[0-9a-f]{64}/);
  const a = await tokenOf(hr);
  const listed = await get('/v1/people/requests', a);
  expect(listed.status, `HR lists the waiting requests (${listed.text.slice(0, 200)})`).toBe(200);
  const line = ((listed.body?.requests ?? []) as any[]).find((x) => x.request_id === seeded.request_id);
  expect(line, 'HR\'s list holds the seeded bank request').toBeTruthy();
  expect.soft(listed.text, 'the list holds no checks and no hash').not.toMatch(/"checks"|guard_results|bank_hash|v1:[0-9a-f]{64}/);
  const one = await get(`/v1/people/${line.person_id}/requests/${seeded.request_id}`, a);
  expect(one.status, `HR reads it (${one.text.slice(0, 200)})`).toBe(200);
  const c = one.body?.request?.checks;
  expect.soft(Object.keys(c ?? {}).sort(), 'the request carries the checks: the four keys and NH-558\'s year').toEqual(['kept_at', 'recent', 'same_account', 'status', 'year']);
  expect.soft(c?.same_account?.result, 'nobody else holds the seeded request\'s fake hash').toBe('none');
  expect.soft(c?.status?.result, 'the seeded person is not leaving').toBe('none');
  expect.soft(one.text, 'no hash, no hash field and no account number in the answer').not.toMatch(/bank_hash|v1:[0-9a-f]{64}|1234567890/);
  const b = await tokenOf(bLogin);
  const other = await get(`/v1/people/${line.person_id}/requests/${seeded.request_id}`, b);
  expect.soft([other.status, other.body], 'company B\'s HR gets 404 for the same request').toEqual([404, { error: 'Not found' }]);
});
