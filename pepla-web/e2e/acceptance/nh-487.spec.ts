import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import * as w from './support/nh-487/world';
import { A, B, C, EMAIL, EMPLOYEES, EMP, K, PHONE, R, TABLE, UPLOAD_BUCKET, UUID_SHAPE, at, bodyOf, changed, describe, eventsOf, logsOf, offerRow, rowsOf, statusOf, type Caller, type Row, type Tables } from './support/rec-06/world';
import { REPO } from './support/rec-06/lambda-harness';

/**
 * NH-487, lock nh-487: "Try again" on Register an employee works after a server fault, and offers use the same guard.
 * Spec: onboarding-cards/specs/NH-487.md (AC-1 to AC-11, D-487.1 to D-487.6), with the two corrections of its spec check.
 * What the tests pin beyond the spec's words: cards/nh-487.md (T-487.x).
 *
 * Each try runs the real handler in a fresh Node process on REC-06's stand-ins for AWS, with ./support/nh-487 around the database: a call can fail,
 * lose its answer or be sent twice, a try can be cut off part way, and two tries can run at the same time. They run once, at 1280, before merge.
 * There is no pepla-dev test: no permission, table or header changes. Every person, address and salary is invented test data.
 *
 * On purpose no test says what a CHANGED request gets after a finished first try whose answer was lost: that is NH-489's.
 */
const CARD = 'nh-487';
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers and reads files.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const KEY = 'nh487-request-key-0001';
type State = w.State;
type Tried = w.Tried;
type Trouble = w.Trouble;

// ------------------------------------------------------------------------------------------------ Register

const PERSON = { first_name: 'Tumi', last_name: 'Molefe', email: 'tumi.molefe@example.test', phone: PHONE, department: 'Operations', job_title: 'Clerk', offer_accept_date: '2026-11-20', planned_start_date: '2027-01-04' };
type Extra = { key?: string | null; body?: Record<string, unknown>; who?: Caller; trouble?: Trouble[] };
const askOf = (x: Extra): w.Ask => ({ who: x.who ?? C.recA, route: 'POST /v1/employees', body: { ...PERSON, ...(x.body ?? {}) }, key: x.key === undefined ? KEY : x.key });

/** One try at Register, `sec` seconds after the start. No log line of any try here may hold the request key or the person's address or number. */
function register(s: State, sec: number, x: Extra = {}): Tried {
  const r = w.once('createEmployee', askOf(x), s, { now: at(sec), trouble: x.trouble });
  quiet(r, askOf(x));
  allowed(r, w.KEYS_TABLE);
  return r;
}
/** D-487.5: the programs may read and overwrite a request key, never delete one (the stand-in does not check permissions). */
const allowed = (r: Tried, table: string) =>
  expect.soft(r.calls.filter((c) => c['table'] === table && !['GetItem', 'PutItem'].includes(String(c.op))).map((c) => c.op), 'a request key is only read and written').toEqual([]);
function quiet(r: Tried, a: w.Ask) {
  const b = a.body as typeof PERSON;
  const said = logsOf(r).join('\n').toLowerCase();
  for (const secret of [a.key, b.email, b.phone]) if (secret) expect.soft(said, `no log line holds ${secret}`).not.toContain(String(secret).trim().toLowerCase());
}

const peopleOf = (s: State, email = PERSON.email) => rowsOf(s.t, EMPLOYEES).filter((r) => r['email'] === email);
const loginsOf = (s: State, email = PERSON.email) => s.users.filter((u) => u.username.toLowerCase() === email);
const invitesOf = (s: State, id: string) => rowsOf(s.t, w.INVITES).filter((r) => r['employee_id'] === id);
const mailsOf = (r: Tried) => r.calls.filter((c) => c.service === 'postmark');
const startsOf = (r: Tried) => r.calls.filter((c) => c.service === 'sfn');
/** The rows without the request keys. */
const rowsBut = (s: State, table: string): Tables => ({ ...s.t, [table]: [] });

/** 201, and one person: one row, one sign-in, one invitation. The email went once over all the tries given. */
function registered(what: string, r: Tried, earlier: Tried[] = [], email = PERSON.email): string {
  expect(statusOf(r), `${what}: 201 (${describe(r)})`).toBe(201);
  const id = String(bodyOf(r).employee.employee_id);
  expect.soft([bodyOf(r).employee.email, bodyOf(r).cognito, bodyOf(r).email], `${what}: the answer`).toEqual([email, { userCreated: true }, { sent: true }]);
  expect.soft(peopleOf(r.state, email).map((p) => p['employee_id']), `${what}: one row`).toEqual([id]);
  expect.soft(loginsOf(r.state, email), `${what}: one sign-in`).toHaveLength(1);
  expect.soft(invitesOf(r.state, id), `${what}: one invitation`).toHaveLength(1);
  expect.soft(rowsOf(r.state.t, w.CORE).filter((x) => x['person_id'] === id && x['sk'] === 'PROFILE'), `${what}: one employee record`).toHaveLength(1);
  const all = [...earlier, r];
  expect.soft([all.flatMap(mailsOf).length, all.flatMap((x) => eventsOf(x)).length, all.flatMap(startsOf).length], `${what}: one email, one event, one workflow over all tries`).toEqual([1, 1, 1]);
  return id;
}
/** 409 "in progress": nothing ran. */
function held(what: string, r: Tried, before: State, table = w.KEYS_TABLE) {
  expect.soft([statusOf(r), bodyOf(r)?.error, bodyOf(r)?.code], `${what}: 409, the first could still be running (${describe(r)})`).toEqual([409, 'Request in progress', undefined]);
  expect.soft(changed(rowsBut(before, table), rowsBut(r.state, table)), `${what}: no row changes`).toEqual([]);
  expect.soft([r.state.users.length - before.users.length, mailsOf(r).length, eventsOf(r).length], `${what}: no sign-in, email or event`).toEqual([0, 0, 0]);
}
/** 409 DUPLICATE_EMAIL naming the person who is there; nothing is written or sent. */
function already(what: string, r: Tried, before: State, id: string) {
  expect.soft([statusOf(r), bodyOf(r)?.code, bodyOf(r)?.existingEmployeeId], `${what}: 409 DUPLICATE_EMAIL with that person's id (${describe(r)})`).toEqual([409, 'DUPLICATE_EMAIL', id]);
  expect.soft(changed(rowsBut(before, w.KEYS_TABLE), rowsBut(r.state, w.KEYS_TABLE)), `${what}: no row changes`).toEqual([]);
  expect.soft([r.state.users.length - before.users.length, mailsOf(r).length, eventsOf(r).length, startsOf(r).length], `${what}: no sign-in, email, event or workflow`).toEqual([0, 0, 0, 0]);
}
const cutOff = (what: string, r: Tried) => { expect(r.cut, `${what}: the try was cut off`).toBe(true); return r; };

const FAILS = {
  'the invite-limit read': { what: 'fails', op: ['GetItem'], table: w.TENANTS },
  'the email check': { what: 'fails', op: ['Query'], table: EMPLOYEES },
  'the employee write': { what: 'fails', op: ['PutItem'], table: EMPLOYEES },
} satisfies Record<string, Trouble>;
/**
 * Child lock nh-487.2 (NH-490): the employee row is written as the first item of the transaction that writes the record, and alone when that fails.
 * So "the employee write fails" means both ways fail, and a fault or a repeat aimed at "the first write of the employee row" is aimed at whichever write
 * that is (no `op`). The promises of AC-1, AC-6 and AC-7 are unchanged, but for one: a lost answer of that write now ends in 201 (NH-490 AC-7).
 */
const EMPLOYEE_WRITE_FAILS: Trouble[] = [{ what: 'fails', op: ['TransactWriteItems'], table: EMPLOYEES, maybe: true }, { what: 'fails', op: ['PutItem'], table: EMPLOYEES }];
const troublesOf = (name: string): Trouble[] => (name === 'the employee write' ? EMPLOYEE_WRITE_FAILS : [FAILS[name as keyof typeof FAILS]]);
const FIRST_WRITE_TWICE: Trouble = { what: 'sent twice', table: EMPLOYEES };
/** Cut off after the key is marked and before anything else. */
const CUT_EMPTY: Trouble = { what: 'cut after', table: w.KEYS_TABLE };
/** Cut off just after the employee row is written. */
const CUT_SAVED: Trouble = { what: 'cut after', table: EMPLOYEES };
/** Cut off when all the work is done, just before the answer is kept. */
const CUT_DONE: Trouble = { what: 'cut before', table: w.KEYS_TABLE, nth: 2 };

/** Company A may invite `limit` people a day. */
const withLimit = (s: State, limit: number): State => w.edited(s, w.TENANTS, (rows) => {
  const card = rows.find((r) => r['pk']!['S'] === `TENANT#${A}` && r['sk']!['S'] === 'PROFILE')!;
  card['invite_limit'] = { N: String(limit) };
  return rows;
});
const used = (s: State) => Number(rowsOf(s.t, w.TENANTS).find((r) => r['pk'] === `TENANT#${A}` && String(r['sk']).startsWith('INVITES#'))?.['n'] ?? 0);

test.describe('NH-487 · Register', () => {
  for (const name of Object.keys(FAILS)) {
    test(`AC-1 Try again works after a server fault: ${name} fails, the page gets 500, and the same request 5 seconds later registers one person; also after two faults in a row`, () => {
      once(); minutes(1);
      const first = register(w.fresh(), 0, { trouble: troublesOf(name) });
      expect(statusOf(first), `first try: 500 (${describe(first)})`).toBe(500);
      registered('5 seconds later', register(first.state, 5), [first]);
      const second = register(first.state, 5, { trouble: troublesOf(name) });
      expect.soft(statusOf(second), `second try: 500 (${describe(second)})`).toBe(500);
      registered('after two faults', register(second.state, 10), [first, second]);
    });
  }

  test('AC-2 A refusal does not hold the key: after a 400, an invite-limit 429 and a DUPLICATE_EMAIL, the same key with a request that is now good answers 201', () => {
    once(); minutes(2);
    const bad = register(w.fresh(), 0, { body: { phone: '' } });
    expect(statusOf(bad), `an entry is missing: 400 (${describe(bad)})`).toBe(400);
    registered('the entry is filled in', register(bad.state, 5), [bad]);

    const one = register(withLimit(w.fresh(), 1), 0, { key: 'nh487-somebody-else', body: { email: 'first.today@example.test' } });
    expect(statusOf(one), `the one invitation of today (${describe(one)})`).toBe(201);
    const full = register(one.state, 1);
    expect([statusOf(full), bodyOf(full)?.error], `the limit is reached (${describe(full)})`).toEqual([429, 'INVITE_LIMIT']);
    registered('the limit is raised', register(withLimit(full.state, 2), 5), [full]);

    const taken = register(w.fresh(), 0, { body: { email: EMAIL.oldHand } });
    expect([statusOf(taken), bodyOf(taken)?.code, bodyOf(taken)?.existingEmployeeId], `an address in use (${describe(taken)})`).toEqual([409, 'DUPLICATE_EMAIL', EMP.oldHandA]);
    registered('the address is corrected', register(taken.state, 5), [taken]);
  });

  test('AC-3 A finished answer is still given back: the same request gets the same 201 and changes nothing, no person, invitation, event or limit count, also when it first failed and then worked, an hour later', () => {
    once(); minutes(2);
    const start = withLimit(w.fresh(), 5);
    const failed = register(start, 0, { trouble: [FAILS['the email check']] });
    expect(statusOf(failed), 'the failed try').toBe(500);
    for (const [what, first] of [['worked at once', register(start, 0)], ['failed, then worked', register(failed.state, 5)]] as const) {
      expect(statusOf(first), `${what}: 201 (${describe(first)})`).toBe(201);
      const count = used(first.state);
      for (const sec of [6, 70, 3600]) {
        const again = register(first.state, sec);
        expect.soft([statusOf(again), bodyOf(again)], `${what}, again after ${sec} s: the first answer`).toEqual([201, bodyOf(first)]);
        expect.soft(changed(first.state.t, again.state.t), `${what}, again after ${sec} s: no row changes`).toEqual([]);
        expect.soft([again.state.users.length - first.state.users.length, mailsOf(again).length, eventsOf(again).length, startsOf(again).length, used(again.state) - count], `${what}, again after ${sec} s: nothing sent or counted`).toEqual([0, 0, 0, 0, 0]);
      }
    }
  });

  test('AC-4 A running try is protected: while it is under 60 seconds old the same key gets 409 and nothing runs, however often it is asked; a try that took over a freed or an old key is protected in the same way', () => {
    once(); minutes(2);
    const running = cutOff('the first try', register(w.fresh(), 0, { trouble: [CUT_EMPTY] }));
    let s = running.state;
    for (const sec of [1, 2, 31, 59]) {
      const r = register(s, sec);
      held(`${sec} s`, r, s);
      s = r.state;
    }
    const failed = register(w.fresh(), 0, { trouble: [FAILS['the email check']] });
    const overFreed = cutOff('a try on a freed key', register(failed.state, 5, { trouble: [CUT_EMPTY] }));
    held('a freed key taken over, 10 s later', register(overFreed.state, 15), overFreed.state);
    const overOld = cutOff('a try on an old key', register(running.state, 61, { trouble: [CUT_EMPTY] }));
    held('an old key taken over, 59 s later', register(overOld.state, 120), overOld.state);
    registered('an old key taken over, 61 s later', register(overOld.state, 122));
  });

  test('AC-4 Two tries at the same moment on a new key, on a freed key and on an old unfinished key: only one runs, the other gets 409', () => {
    once(); minutes(2);
    const start = withLimit(w.fresh(), 9);
    const failed = register(start, 0, { trouble: [FAILS['the invite-limit read']] });
    const old = cutOff('the first try', register(start, 0, { trouble: [CUT_EMPTY] }));
    for (const [what, s, sec] of [['a new key', start, 0], ['a freed key', failed.state, 5], ['an old unfinished key', old.state, 61]] as const) {
      const two = w.together('createEmployee', [askOf({}), askOf({})], s, { now: at(sec) });
      const [ran, refused] = [...two].sort((a, b) => Number(statusOf(a)) - Number(statusOf(b))) as [Tried, Tried];
      expect.soft([statusOf(refused), bodyOf(refused)?.error, bodyOf(refused)?.code], `${what}: the other one (${describe(refused)})`).toEqual([409, 'Request in progress', undefined]);
      registered(`${what}: the one that ran`, ran);
      expect.soft(used(ran.state), `${what}: one invitation counted`).toBe(1);
      expect.soft(ran.calls.filter((c) => c.op === 'Query' && c['table'] === EMPLOYEES), `${what}: the email was checked by one try only`).toHaveLength(1);
      // The finished answer is kept, whichever of the two ran.
      const again = register(ran.state, sec + 2);
      expect.soft([statusOf(again), bodyOf(again)], `${what}: the same request later gets the answer of the one that ran`).toEqual([201, bodyOf(ran)]);
    }
  });

  test('AC-5 A try that never finished lets go after 60 seconds: 201 and one person; also when the key could not be freed after a fault or a refusal, and for rows that today\'s code left behind', () => {
    once(); minutes(2);
    const empty = cutOff('the first try', register(w.fresh(), 0, { trouble: [CUT_EMPTY] }));
    registered('cut off with nothing saved, 61 s', register(empty.state, 61));
    registered('cut off with nothing saved, 3 days', register(empty.state, 3 * 86_400));

    // The write that frees the key fails too: the answer is the same, one warning is logged, and the key lets go by itself.
    const stuck: Trouble = { what: 'fails', table: w.KEYS_TABLE, nth: 2 };
    for (const [what, x, status] of [['a fault', { trouble: [FAILS['the email check']] }, 500], ['a refusal', { body: { phone: '' } }, 400]] as [string, Extra, number][]) {
      const plainly = register(w.fresh(), 0, x);
      const r = register(w.fresh(), 0, { ...x, trouble: [...(x.trouble ?? []), stuck] });
      expect.soft([statusOf(r), bodyOf(r)], `${what}, key not freed: the same answer (${describe(r)})`).toEqual([status, bodyOf(plainly)]);
      const warnings = (y: Tried) => y.calls.filter((c) => c.service === 'log' && /warn/.test(c['level'])).length;
      expect.soft(warnings(r) - warnings(plainly), `${what}, key not freed: one warning is logged`).toBe(1);
      // Child lock nh-487.1 (NH-489): the key holds the same request only, so it is the unchanged one that is held; a corrected one has nothing to wait for.
      held(`${what}, key not freed, 5 s`, register(r.state, 5, { body: x.body }), r.state);
      if (x.body) {
        registered(`${what}, key not freed, corrected after 5 s`, register(r.state, 5), [r]);
        expect.soft(statusOf(register(r.state, 61, { body: x.body })), `${what}, key not freed, unchanged after 61 s: looked at again`).toBe(status);
      }
      registered(`${what}, key not freed, 61 s`, register(r.state, 61), [r]);
    }

    // Rows as the code before this card wrote them (history, so spelled out): the stored key itself is taken from a run.
    const name = empty.state.t[w.KEYS_TABLE]![0]!['idempotencyKey']!;
    const left = (row: Row): State => w.edited(w.fresh(), w.KEYS_TABLE, () => [{ idempotencyKey: name, expiresAt: { N: String(Math.floor(Date.parse(at(86_400)) / 1000)) }, ...row }]);
    const busy = left({ status: { S: 'IN_FLIGHT' }, requestId: { S: '0c0f7f0e-0000-4000-8000-000000000487' }, createdAt: { S: at(0) } });
    held('an unfinished row of today\'s code, 10 s', register(busy, 10), busy);
    registered('an unfinished row of today\'s code, 61 s', register(busy, 61));
    registered('a FAILED row of today\'s code', register(left({ status: { S: 'FAILED' } }), 5));
  });

  test('AC-6 Never the same person twice: the person was saved but the try did not finish; the same request gets DUPLICATE_EMAIL with that person\'s id, also when the email look-up does not find them yet; nothing is changed or sent (child lock nh-487.2: a lost answer of the save now registers once)', () => {
    once(); minutes(3);
    // Child lock nh-487.2 (NH-490): saved, but the database lost its answer: the try finds its own row and finishes, so it is one person and one 201.
    const lost = register(w.fresh(), 0, { trouble: [{ ...CUT_SAVED, what: 'answer lost' }] });
    const lostId = registered('saved, but the database lost its answer', lost);
    const lostAgain = register(lost.state, 5);
    expect.soft([statusOf(lostAgain), bodyOf(lostAgain)?.employee?.employee_id], 'saved, but the database lost its answer: the same request gets that answer').toEqual([201, lostId]);
    expect.soft(changed(lost.state.t, lostAgain.state.t), 'saved, but the database lost its answer: the same request changes nothing').toEqual([]);
    for (const [what, trouble, wait] of [
      ['cut off just after the save', CUT_SAVED, 61], ['cut off when all the work was done', CUT_DONE, 61],
    ] as [string, Trouble, number][]) {
      const first = register(w.fresh(), 0, { trouble: [trouble] });
      cutOff(what, first);
      const [row] = peopleOf(first.state);
      expect(row, `${what}: the person is stored`).toBeTruthy();
      const id = String(row!['employee_id']);
      // The email look-up does not find them yet, in two ways: the stored row holds another address, or (`lagging`) the row is untouched and the look-up
      // answers nothing. The second is what happens in real life: the address alone may not make the row this try's own.
      const hidden = w.edited(first.state, EMPLOYEES, (rows) => rows.map((r) => (r['employee_id']!['S'] === id ? { ...r, email: { S: 'not.in.the.list.yet@example.test' } } : r)));
      const lagging: Trouble = { what: 'finds nothing', op: ['Query'], table: EMPLOYEES };
      for (const [how, s, x] of [['', first.state, {}], [', and the look-up misses them', hidden, {}], [', and the look-up is behind while the row is as it was saved', first.state, { trouble: [lagging] }]] as [string, State, Extra][]) {
        const again = register(s, wait, x);
        already(`${what}${how}`, again, s, id);
        expect.soft(rowsOf(again.state.t, EMPLOYEES).length, `${what}${how}: no person added`).toBe(rowsOf(s.t, EMPLOYEES).length);
        // That refusal does not hold the key either: asked once more, the same answer.
        already(`${what}${how}, once more`, register(again.state, wait + 5, x), again.state, id);
      }
    }
  });

  test('AC-7 One write sent twice by the AWS client is not a duplicate: the try finds its own row, carries on and answers 201 with one person', () => {
    once(); minutes(1);
    const r = register(w.fresh(), 0, { trouble: [FIRST_WRITE_TWICE] });
    const id = registered('sent twice', r);
    const again = register(r.state, 5);
    expect.soft([statusOf(again), bodyOf(again)?.employee?.employee_id], 'the same request again gets that answer').toEqual([201, id]);
  });

  test('AC-7 One write sent twice on the second try, after a fault: still 201 with one person', () => {
    once(); minutes(1);
    const failed = register(w.fresh(), 0, { trouble: EMPLOYEE_WRITE_FAILS });
    registered('sent twice, on the second try', register(failed.state, 5, { trouble: [FIRST_WRITE_TWICE] }), [failed]);
  });

  test('AC-8 Ids: the same company, key and email give the same id; another company, key or email gives another; without a key two requests give two; every id has the usual shape', () => {
    once(); minutes(2);
    const idOf = (x: Extra = {}, sec = 0) => {
      const r = register(w.fresh(), sec, x);
      expect(statusOf(r), `201 (${describe(r)})`).toBe(201);
      const id = String(bodyOf(r).employee.employee_id);
      expect.soft(id, 'the usual id shape').toMatch(UUID_SHAPE);
      return id;
    };
    const mine = idOf();
    expect.soft(idOf({}, 500), 'the same request at another time').toBe(mine);
    expect.soft(idOf({ body: { email: '  Tumi.Molefe@Example.TEST ' } }), 'the same address typed with capitals and spaces').toBe(mine);
    expect.soft(idOf({ body: { first_name: 'Boitumelo', phone: '+27 82 555 0199' } }), 'the same key and address, other entries').toBe(mine);
    const others = [
      mine, idOf({ who: C.recB }), idOf({ who: { ...C.recA, name: 'the same person signed in to B', company: 'B' }, key: 'nh487-request-key-0003' }), idOf({ key: 'nh487-request-key-0002' }),
      idOf({ body: { email: 'tumi.molefe2@example.test' } }), idOf({ key: null }), idOf({ key: null }),
      // The key and the address may not run into each other.
      idOf({ key: 'nh487-key-a', body: { email: 'bc.molefe@example.test' } }), idOf({ key: 'nh487-key-ab', body: { email: 'c.molefe@example.test' } }),
    ];
    expect.soft(new Set(others).size, `all different: ${others.join(' ')}`).toBe(others.length);
    expect.soft(idOf({ who: { ...C.recA, name: 'the same person signed in to B', company: 'B' } }), 'the same person, key and address, signed in to B').not.toBe(mine);
  });

  /** What company A left behind with the same key, and when company B asks. */
  const LEFT: [string, () => State, number][] = [
    ['A finished', () => register(w.fresh(), 0).state, 5], ['A is running', () => cutOff('A', register(w.fresh(), 0, { trouble: [CUT_EMPTY] })).state, 5],
    ['A failed', () => register(w.fresh(), 0, { trouble: [FAILS['the email check']] }).state, 5], ['A was cut off long ago', () => cutOff('A', register(w.fresh(), 0, { trouble: [CUT_EMPTY] })).state, 61],
    ['A saved the person and was cut off', () => cutOff('A', register(w.fresh(), 0, { trouble: [CUT_SAVED] })).state, 61],
  ];
  const inB: Caller = { ...C.recA, name: 'the same person signed in to B', company: 'B' };
  const rowsOfA = (x: State) => [...x.t[w.KEYS_TABLE]!.filter((r) => r['idempotencyKey']!['S']!.includes(A)), ...x.t[EMPLOYEES]!.filter((r) => r['tenant_id']!['S'] === A)].map((r) => JSON.stringify(r));
  /** B's own 201 from this state, with nothing of A in it and nothing of A's touched. */
  function ownInB(what: string, s: State, sec: number, who: Caller): Tried {
    const r = register(s, sec, { who });
    expect.soft(statusOf(r), `${what}: 201 (${describe(r)})`).toBe(201);
    expect.soft(peopleOf(r.state).filter((p) => p['tenant_id'] === B).map((p) => p['employee_id']), `${what}: B's own person`).toEqual([bodyOf(r)?.employee?.employee_id]);
    expect.soft(JSON.stringify(bodyOf(r)), `${what}: nothing of A in the answer`).not.toContain(String(peopleOf(s)[0]?.['employee_id'] ?? A));
    expect.soft(rowsOfA(r.state), `${what}: A's rows stay as they were`).toEqual(rowsOfA(s));
    return r;
  }

  test('AC-10 The same key from company B is never blocked, freed or answered by company A\'s row, for B\'s own Recruiter and for one person signed in to both companies', () => {
    once(); minutes(2);
    for (const [what, make, sec] of LEFT) {
      const s = make();
      expect(rowsOfA(s).length, `${what}: A's key is stored under A`).toBeGreaterThan(s.t[EMPLOYEES]!.filter((r) => r['tenant_id']!['S'] === A).length);
      for (const who of [C.recB, inB]) {
        const r = ownInB(`${what}, ${who.name}`, s, sec, who);
        if (what === 'A is running') held(`${what}, ${who.name}, then A again`, register(r.state, sec + 2), r.state);
      }
    }
  });

  test('AC-10 A refusal in company B frees B\'s key only: B\'s next try works, and company A\'s running try stays protected', () => {
    once(); minutes(2);
    for (const [what, make, sec] of LEFT) {
      const s = make();
      for (const who of [C.recB, inB]) {
        const refused = register(s, sec, { who, body: { phone: '' } });
        expect.soft(statusOf(refused), `${what}, ${who.name}, a refusal: 400, as if A had not asked (${describe(refused)})`).toBe(400);
        expect.soft(rowsOfA(refused.state), `${what}, ${who.name}, a refusal: A's rows stay as they were`).toEqual(rowsOfA(s));
        const r = ownInB(`${what}, ${who.name}, after B's refusal`, refused.state, sec + 1, who);
        if (what === 'A is running') held(`${what}, ${who.name}, then A again`, register(r.state, sec + 2), r.state);
      }
    }
  });
});

// ------------------------------------------------------------------------------------------------ offers

const OFFER_KEYS = TABLE.idempotency;
const draftBody = (candidate: string) => ({ candidate_id: candidate, salary: 380_000, start_date: '2027-01-04', expiry_date: '2026-12-10' });
type OfferTry = { who: Caller; route: string; id?: string; body: unknown };
const offer = (s: State, sec: number, a: OfferTry, x: { key?: string | null; trouble?: Trouble[]; s3?: unknown } = {}): Tried => {
  const r = w.once('manageOffers', { ...a, key: x.key === undefined ? KEY : x.key }, s, { now: at(sec), trouble: x.trouble, s3: x.s3 });
  allowed(r, OFFER_KEYS);
  return r;
};
/** A step of the preparation: no key, and it must work. */
const did = (s: State, sec: number, a: OfferTry): Tried => {
  const r = offer(s, sec, a, { key: null });
  expect([200, 201], `${a.route} (${describe(r)})`).toContain(statusOf(r));
  return r;
};
const CAND = K.a[0]!;
const by = {
  submit: (id: string): OfferTry => ({ who: C.recA, route: R.submit, id, body: {} }),
  approve: (id: string, version = 2): OfferTry => ({ who: C.apprA, route: R.approve, id, body: { version } }),
  sendBack: (id: string, version = 2): OfferTry => ({ who: C.apprA, route: R.sendBack, id, body: { version, note: 'Please check the start date' } }),
  send: (id: string): OfferTry => ({ who: C.recA, route: R.send, id, body: {} }),
};
type Ladder = { id: string; draft: State; waiting: State; approved: State; sent: State };
let made: Ladder | undefined;
/** One offer in each state (DRAFT version 1, WAITING_APPROVAL 2, APPROVED 3, SENT 4), made once with no key. */
function ladder(): Ladder {
  if (made) return made;
  const draft = did(w.fresh(), 0, { who: C.recA, route: R.create, body: draftBody(CAND) });
  const id = String(bodyOf(draft).offer_id);
  const waiting = did(draft.state, 1, by.submit(id));
  const approved = did(waiting.state, 2, by.approve(id));
  const sent = did(approved.state, 3, by.send(id));
  made = { id, draft: draft.state, waiting: waiting.state, approved: approved.state, sent: sent.state };
  return made;
}
type Case = {
  name: string; to: string; events: number;
  /** The request, the state in which it is refused, and that state put right. */
  ask: OfferTry; refusedIn: State; asked?: OfferTry; status: number; right: (s: State) => State;
};
/** Every offer action: a request that is refused, and what was missing. */
function cases(): Case[] {
  const l = ladder();
  const stage = (s: State, to: string): State => w.edited(s, TABLE.state, (rows) => rows.map((r) => (r['PK']!['S'] === `CANDIDATE#${CAND}` && r['SK']!['S'] === 'SAGA' ? { ...r, currentStage: { S: to } } : r)));
  const withdraw: OfferTry = { who: C.recA, route: R.withdraw, id: l.id, body: { note: 'The role is closed' } };
  return [
    { name: 'create', to: 'DRAFT', events: 0, ask: { who: C.recA, route: R.create, body: draftBody(CAND) }, refusedIn: stage(w.fresh(), 'INTERVIEW'), status: 409, right: (s) => stage(s, 'OFFER') },
    { name: 'submit', to: 'WAITING_APPROVAL', events: 0, ask: by.submit(l.id), refusedIn: l.waiting, status: 409, right: (s) => did(s, 110, by.sendBack(l.id)).state },
    { name: 'approve', to: 'APPROVED', events: 0, ask: by.approve(l.id), refusedIn: l.draft, status: 409, right: (s) => did(s, 110, by.submit(l.id)).state },
    { name: 'send-back', to: 'DRAFT', events: 0, ask: by.sendBack(l.id), refusedIn: l.draft, status: 409, right: (s) => did(s, 110, by.submit(l.id)).state },
    { name: 'edit', to: 'DRAFT', events: 0, ask: { who: C.recA, route: R.patch, id: l.id, body: { version: 3, salary: 401_000 } }, refusedIn: l.waiting, status: 409, right: (s) => did(s, 110, by.sendBack(l.id)).state },
    { name: 'send', to: 'SENT', events: 1, ask: by.send(l.id), refusedIn: l.waiting, status: 409, right: (s) => did(s, 110, by.approve(l.id)).state },
    { name: 'answer', to: 'DECLINED', events: 1, ask: { who: C.recA, route: R.answer, id: l.id, body: { answer: 'DECLINED' } }, refusedIn: l.approved, status: 409, right: (s) => did(s, 110, by.send(l.id)).state },
    // An open offer can always be withdrawn, so what is refused is a note that is too long.
    { name: 'withdraw', to: 'WITHDRAWN', events: 1, ask: withdraw, asked: { ...withdraw, body: { note: 'x'.repeat(1001) } }, refusedIn: l.sent, status: 400, right: (s) => s },
  ];
}
const offersOf = (s: State) => rowsOf(s.t).filter((r) => r['candidate_id'] === CAND && r['offer_id'] && r['SK'] === 'OFFER');
/** The action happened to this offer once: the answer, one stored offer one version on, and its event. */
function doneOnce(what: string, c: Case, r: Tried, before: State) {
  expect(statusOf(r), `${what}: done (${describe(r)})`).toBe(c.name === 'create' ? 201 : 200);
  const was = Number(offersOf(before)[0]?.['version'] ?? 0);
  expect.soft([bodyOf(r).state, bodyOf(r).version], `${what}: the answer`).toEqual([c.to, was + 1]);
  expect.soft(offersOf(r.state).map((o) => [o['offer_id'], o['state'], o['version']]), `${what}: one stored offer`).toEqual([[bodyOf(r).offer_id, c.to, was + 1]]);
  expect.soft(eventsOf(r), `${what}: events`).toHaveLength(c.events);
}
const FIRST_SAVE: Trouble = { what: 'cut after', table: TABLE.state };

test.describe('NH-487 · Offers', () => {
  test('AC-9 For every offer action: a refusal, then the thing that was missing, then the same key: the action is done once, and the same request after that gets the first answer', () => {
    once(); minutes(4);
    for (const c of cases()) {
      const no = offer(c.refusedIn, 100, c.asked ?? c.ask);
      expect.soft(statusOf(no), `${c.name}: refused (${describe(no)})`).toBe(c.status);
      expect.soft(bodyOf(no)?.error, `${c.name}: refused for its own reason`).not.toBe('Request in progress');
      const s = c.right(no.state);
      const r = offer(s, 120, c.ask);
      doneOnce(`${c.name}, the same key`, c, r, s);
      const again = offer(r.state, 125, c.ask);
      expect.soft([statusOf(again), bodyOf(again)], `${c.name}, repeated: the first answer`).toEqual([statusOf(r), bodyOf(r)]);
      expect.soft([changed(r.state.t, again.state.t), eventsOf(again)], `${c.name}, repeated: nothing changes, no event`).toEqual([[], []]);
    }
  });

  test('AC-9 For every offer action: a server fault while saving gives 500, and the same key 5 seconds later does the action once', () => {
    once(); minutes(4);
    for (const c of cases()) {
      const s = c.right(c.refusedIn);
      const down = offer(s, 200, c.ask, { trouble: [{ what: 'fails', table: TABLE.state }] });
      expect.soft(statusOf(down), `${c.name}: 500 (${describe(down)})`).toBe(500);
      doneOnce(`${c.name}, 5 seconds later`, c, offer(down.state, 205, c.ask), s);
    }
  });

  test('AC-9 For every offer action: saved, then cut off: under 60 seconds the key is held; after that the same key gets the offer\'s own refusal, changes nothing and sends no event', () => {
    once(); minutes(4);
    const own: Record<string, string> = { create: 'OFFER_EXISTS', submit: 'NOT_DRAFT', approve: 'NOT_WAITING', 'send-back': 'NOT_WAITING', edit: 'STALE', send: 'NOT_APPROVED', answer: 'NOT_SENT', withdraw: 'NOT_OPEN' };
    for (const c of cases()) {
      const s = c.right(c.refusedIn);
      const cut = cutOff(c.name, offer(s, 200, c.ask, { trouble: [FIRST_SAVE] }));
      expect.soft(offersOf(cut.state).map((o) => o['state']), `${c.name}: it was saved`).toEqual([c.to]);
      held(`${c.name}, 59 s`, offer(cut.state, 259, c.ask), cut.state, OFFER_KEYS);
      const again = offer(cut.state, 261, c.ask);
      expect.soft([statusOf(again), bodyOf(again)?.code], `${c.name}, 61 s: the offer's own reason (${describe(again)})`).toEqual([409, own[c.name]]);
      expect.soft([changed(rowsBut(cut.state, OFFER_KEYS), rowsBut(again.state, OFFER_KEYS)), eventsOf(again)], `${c.name}, 61 s: nothing changes, no event`).toEqual([[], []]);
    }
  });

  test('AC-9 An accepted offer that was saved and then cut off: after 60 seconds the same key answers as the same request without a key does (REC-06 rule 5), with one employee', () => {
    once(); minutes(2);
    // A candidate with an address and a phone number, so the offer can become an employee.
    const cand = rowsOf(w.fresh().t).find((r) => r['email'] === EMAIL.main)!;
    let r = did(w.fresh(), 0, { who: C.recA, route: R.create, body: draftBody(String(cand['PK']).replace('CANDIDATE#', '')) });
    const id = String(bodyOf(r).offer_id);
    r = did(did(did(r.state, 1, by.submit(id)).state, 2, by.approve(id)).state, 3, by.send(id));
    r = did(r.state, 4, { who: C.recA, route: R.upload, id, body: { file_name: 'Signed offer.pdf', content_type: 'application/pdf', file_size: 245_760 } });
    const signed = String(bodyOf(r).signed_key);
    const s3 = { bucket: UPLOAD_BUCKET, objects: { [signed]: { size: 245_760, contentType: 'application/pdf' } } };
    const accept: OfferTry = { who: C.recA, route: R.answer, id, body: { answer: 'ACCEPTED', signed_key: signed, confirmed_start_date: '2027-01-11' } };
    const cut = cutOff('accept', offer(r.state, 10, accept, { s3, trouble: [FIRST_SAVE] }));
    expect(offerRow(cut.state.t, id)?.['state'], 'the accept was saved').toBe('ACCEPTED');
    held('accept, 59 s', offer(cut.state, 69, accept, { s3 }), cut.state, OFFER_KEYS);
    const again = offer(cut.state, 71, accept, { s3 }), bare = offer(cut.state, 71, accept, { s3, key: null });
    expect.soft([statusOf(again), bodyOf(again)], `as without a key (${describe(again)})`).toEqual([200, bodyOf(bare)]);
    expect.soft(eventsOf(again).map((e) => [e['detailType'], e['detail']]), 'the events the first try could not send, as without a key').toEqual(eventsOf(bare).map((e) => [e['detailType'], e['detail']]));
    expect.soft(rowsOf(again.state.t, EMPLOYEES), 'one employee, unchanged').toEqual(rowsOf(cut.state.t, EMPLOYEES));
    expect.soft(rowsOf(again.state.t, EMPLOYEES).filter((e) => e['email'] === EMAIL.main), 'one employee').toHaveLength(1);
    const last = offer(again.state, 75, accept, { s3 });
    expect.soft([statusOf(last), bodyOf(last), eventsOf(last)], 'and once more: the same answer, no event').toEqual([200, bodyOf(again), []]);
  });
});

// ------------------------------------------------------------------------------------------------ AC-11

test.describe('NH-487 · Nothing else moves', () => {
  test('AC-11 This card\'s own pull request changes two server files, and nothing in the Terraform folders, the API description or the app', () => {
    once(); minutes(2);
    const PINS_MJS = join(__dirname, 'support', 'pins', 'pins.mjs');
    const TWO = ['lambda/createEmployee/index.mjs', 'lambda/shared/idempotency.mjs'];
    const own = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', [...TWO, `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let judge: unknown;
    try { judge = JSON.parse(own.stdout).judge; } catch { /* fails just below */ }
    expect(typeof judge, `own-pr-only answers (exit ${own.status}): ${own.stdout}${own.stderr}`).toBe('boolean');
    test.skip(judge === false, 'Judged only on this card\'s own pull request.');
    const start = spawnSync(process.execPath, ['--input-type=module', '-e', `import { findStart } from ${JSON.stringify(`file://${PINS_MJS}`)}; process.stdout.write(findStart(${JSON.stringify(REPO)}));`], { cwd: REPO, encoding: 'utf8' });
    expect(start.status, `the start of this pull request is known: ${start.stderr}`).toBe(0);
    const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', start.stdout.trim(), 'HEAD'], { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(diff.status, diff.stderr).toBe(0);
    const judged = /^(lambda|infra|talent-flow-infra|bootstrap|api)\/|^pepla-web\/(?!e2e\/)/;
    expect(diff.stdout.split('\n').filter((f) => judged.test(f)).sort(), 'the server, Terraform, API and app files this pull request changes').toEqual(TWO);
  });
});
