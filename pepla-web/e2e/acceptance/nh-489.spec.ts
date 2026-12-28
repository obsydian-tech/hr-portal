import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import * as w from './support/nh-487/world';
import { A, B, C, EMPLOYEES, PHONE, at, bodyOf, changed, describe, eventsOf, logsOf, rowsOf, statusOf, type Caller } from './support/rec-06/world';
import { REPO } from './support/rec-06/lambda-harness';

/**
 * NH-489, lock nh-489: a corrected entry on Register an employee never gets the answer to the old one.
 * Spec: onboarding-cards/specs/NH-489.md (AC-1 to AC-10, D-489.1 to D-489.6), spec check round 1 passed on condition, its corrections made.
 * What the tests pin beyond the spec's words: cards/nh-489.md (T-489.x).
 *
 * Each try runs the real createEmployee in a fresh Node process on NH-487's stand-ins (./support/nh-487, not changed). They run once, at 1280, before
 * merge. There is no pepla-dev test: no permission, table or header changes. Every person, address and number is invented test data.
 */
const CARD = 'nh-489';
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs a handler and reads files.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const KEY = 'nh489-request-key-0001';
type State = w.State;
type Tried = w.Tried;
type Body = Record<string, string>;

/** An HR partner is named by the sign-in name when there is no staff number. */
const partner = (c: Caller) => `${c.sub}@example.test`;
/** Every entry the page can send. */
const PERSON: Body = {
  first_name: 'Tumi', middle_name: 'Naledi', last_name: 'Molefe', email: 'tumi.molefe@example.test', phone: PHONE, department: 'Operations', job_title: 'Clerk',
  offer_accept_date: '2026-11-20', planned_start_date: '2027-01-04', id_number: '8001015009087', hr_staff_id: partner(C.recA),
};
const RIGHT = 'tumi.right@example.test';
/** One correction for every entry but the email. */
const CORRECTIONS: [string, Body][] = [
  ['first name', { first_name: 'Boitumelo' }], ['last name', { last_name: 'Molefi' }], ['middle name', { middle_name: 'Lerato' }], ['phone', { phone: '+27 82 555 0199' }],
  ['department', { department: 'Finance' }], ['job title', { job_title: 'Senior clerk' }], ['start date', { planned_start_date: '2027-02-01' }],
  ['offer date', { offer_accept_date: '2026-11-21' }], ['ID number', { id_number: '9202204720083' }], ['HR partner', { hr_staff_id: partner(C.rec2A) }],
];
type Extra = { key?: string | null; body?: Body; without?: string[]; who?: Caller; trouble?: w.Trouble[] };
function askOf(x: Extra): w.Ask {
  const body: Body = { ...PERSON, ...(x.body ?? {}) };
  for (const f of x.without ?? []) delete body[f];
  return { who: x.who ?? C.recA, route: 'POST /v1/employees', body, key: x.key === undefined ? KEY : x.key };
}

/** AC-8, on every try here: no log line holds the request key, the address, the phone number or the ID number, also not without its spaces. */
function quiet(r: Tried, a: w.Ask) {
  const said = logsOf(r).join('\n').toLowerCase();
  const b = a.body as Body;
  for (const secret of [a.key, b['email'], b['phone'], b['id_number']]) {
    if (!secret) continue;
    expect.soft(said, `no log line holds ${secret}`).not.toContain(secret.toLowerCase());
    expect.soft(said.replace(/ /g, ''), `no log line holds ${secret}, spaces aside`).not.toContain(secret.toLowerCase().replace(/ /g, ''));
  }
}
/** One try at Register, `sec` seconds after the start. */
function register(s: State, sec: number, x: Extra = {}): Tried {
  const r = w.once('createEmployee', askOf(x), s, { now: at(sec), trouble: x.trouble });
  quiet(r, askOf(x));
  return r;
}
/** Two tries at the same moment (the stand-in's clock stands still, so also in the same millisecond): [the one that got 201, the other]. */
function both(s: State, sec: number, one: Extra, two: Extra, trouble: w.Trouble[] = []): [Tried, Tried] {
  const tries = w.together('createEmployee', [askOf(one), askOf(two)], s, { now: at(sec), trouble });
  quiet(tries[0]!, askOf(one));
  quiet(tries[0]!, askOf(two));
  return [...tries].sort((a, b) => Number(statusOf(a)) - Number(statusOf(b))) as [Tried, Tried];
}

const people = (s: State, tenant: string = A) => rowsOf(s.t, EMPLOYEES).filter((r) => r['tenant_id'] === tenant && /^tumi\./.test(String(r['email'])));
const keysOf = (s: State) => rowsOf(s.t, w.KEYS_TABLE);
const butKeys = (s: State) => ({ ...s.t, [w.KEYS_TABLE]: [] });
const mailsOf = (r: Tried) => r.calls.filter((c) => c.service === 'postmark');
const startsOf = (r: Tried) => r.calls.filter((c) => c.service === 'sfn');
const alarmsOf = (r: Tried) => r.calls.filter((c) => c.service === 'log' && /PEOPLE_MIRROR_FAILED|Invite failed/.test(String(c['message'])));
const sent = (r: Tried) => ({ emails: mailsOf(r).length, events: eventsOf(r).length, workflows: startsOf(r).length });
const ONCE = { emails: 1, events: 1, workflows: 1 };
const NOTHING = { emails: 0, events: 0, workflows: 0 };
/** Company A may invite `limit` people a day, so that every invitation is counted. */
const withLimit = (limit: number): State => w.edited(w.fresh(), w.TENANTS, (rows) => {
  rows.find((r) => r['pk']!['S'] === `TENANT#${A}` && r['sk']!['S'] === 'PROFILE')!['invite_limit'] = { N: String(limit) };
  return rows;
});
const counted = (s: State) => Number(rowsOf(s.t, w.TENANTS).find((r) => r['pk'] === `TENANT#${A}` && String(r['sk']).startsWith('INVITES#'))?.['n'] ?? 0);

/**
 * 201, and the answer, the stored person, the sign-in, the invitation and the record are all this request's, once. Gives the id.
 * `invited` false: the address already has a sign-in in another company, and today such a person is saved but not invited (not this card's).
 */
function registered(what: string, r: Tried, x: Extra = {}, tenant: string = A, invited = true): string {
  const body = askOf(x).body as Body;
  expect(statusOf(r), `${what}: 201 (${describe(r)})`).toBe(201);
  const a = bodyOf(r);
  const id = String(a.employee.employee_id);
  const { id_number, hr_staff_id: _partner, ...entries } = body;
  expect.soft(a.employee, `${what}: the answer holds the entries of this request`).toMatchObject(entries);
  const mine = people(r.state, tenant).filter((p) => p['email'] === body['email']);
  expect.soft(mine, `${what}: one person at this address`).toHaveLength(1);
  expect.soft(mine[0], `${what}: the stored person holds the entries of this request`).toMatchObject({ employee_id: id, ...entries, id_number_last4: id_number!.slice(-4) });
  expect.soft(r.state.users.filter((u) => u.username.toLowerCase() === body['email']).length, `${what}: one sign-in`).toBe(1);
  expect.soft(rowsOf(r.state.t, w.CORE).filter((p) => p['person_id'] === id && p['sk'] === 'PROFILE').length, `${what}: one employee record`).toBe(1);
  if (!invited) return id;
  expect.soft([a.cognito, a.email], `${what}: invited, and the email went`).toEqual([{ userCreated: true }, { sent: true }]);
  expect.soft(rowsOf(r.state.t, w.INVITES).filter((i) => i['employee_id'] === id).length, `${what}: one invitation`).toBe(1);
  expect.soft(alarmsOf(r), `${what}: no alarm line`).toEqual([]);
  return id;
}
/** The first try: 201, everything once. */
function first(x: Extra = {}, s: State = w.fresh()): { r: Tried; id: string } {
  const r = register(s, 0, x);
  const id = registered('the first try', r, x);
  expect(sent(r), 'the first try: one email, one event, one workflow').toEqual(ONCE);
  return { r, id };
}
/** The very same answer again, and nothing at all changes. */
function sameAnswer(what: string, again: Tried, before: State, answer: Tried) {
  expect.soft(again.response, `${what}: that request's own first answer (${describe(again)})`).toEqual(answer.response);
  expect.soft(changed(before.t, again.state.t), `${what}: no row changes, no limit count either`).toEqual([]);
  expect.soft(again.state.users, `${what}: no sign-in changes`).toEqual(before.users);
  expect.soft(sent(again), `${what}: nothing is sent`).toEqual(NOTHING);
}
/** 409 DUPLICATE_EMAIL with the id of the person who is there; no row but the request key's changes, and nothing is sent. */
function already(what: string, r: Tried, before: State, id: string) {
  expect.soft([statusOf(r), bodyOf(r)?.code, bodyOf(r)?.existingEmployeeId], `${what}: 409 DUPLICATE_EMAIL with that person's id (${describe(r)})`).toEqual([409, 'DUPLICATE_EMAIL', id]);
  expect.soft(changed(butKeys(before), butKeys(r.state)), `${what}: no row changes`).toEqual([]);
  expect.soft(r.state.users, `${what}: no sign-in changes`).toEqual(before.users);
  expect.soft(sent(r), `${what}: nothing is sent`).toEqual(NOTHING);
}
/** Two tries at one moment for one address: one 201 with everything once, and the other 409 DUPLICATE_EMAIL naming that person. */
function oneOfTwo(what: string, one: Extra, two: Extra) {
  const start = w.fresh();
  // Neither email look-up sees the other's person: both reach the save, however their steps fall. The stand-in stops if either look-up is not made.
  const behind = [1, 2].map((nth): w.Trouble => ({ what: 'finds nothing', op: ['Query'], table: EMPLOYEES, nth }));
  const [ran, other] = both(start, 0, one, two, behind);
  expect(statusOf(ran), `${what}: one gets 201 (${describe(ran)})`).toBe(201);
  const id = String(bodyOf(ran).employee.employee_id);
  expect.soft([statusOf(other), bodyOf(other)?.code, bodyOf(other)?.existingEmployeeId], `${what}: the other gets 409 DUPLICATE_EMAIL with that person's id (${describe(other)})`).toEqual([409, 'DUPLICATE_EMAIL', id]);
  expect.soft(people(ran.state).map((p) => p['employee_id']), `${what}: one person`).toEqual([id]);
  expect.soft(rowsOf(ran.state.t, w.INVITES).length, `${what}: one invitation`).toBe(1);
  expect.soft(rowsOf(ran.state.t, w.CORE).filter((p) => p['sk'] === 'PROFILE').length, `${what}: one employee record`).toBe(1);
  expect.soft(ran.state.users.length - start.users.length, `${what}: one sign-in`).toBe(1);
  // The two share one process, so its calls are those of both.
  expect.soft(sent(ran), `${what}: one email, one event, one workflow over both`).toEqual(ONCE);
  expect.soft(alarmsOf(ran), `${what}: no alarm line`).toEqual([]);
  // The answer says what was stored: never the entries of the one that lost.
  const { employee_id: _id, ...said } = bodyOf(ran).employee;
  const row = people(ran.state)[0]!;
  for (const f of Object.keys(PERSON).filter((k) => k !== 'id_number')) expect.soft(said[f], `${what}: the answer's ${f} is the stored one`).toBe(row[f]);
}

test.describe('NH-489 · A corrected entry on Register', () => {
  test('AC-1 The same request again gives the first 201 and changes nothing: no person, record, invitation, event, workflow, email or limit count', () => {
    once(); minutes(2);
    const { r } = first({}, withLimit(9));
    expect(counted(r.state), 'the first try is counted').toBe(1);
    let s = r.state;
    for (const sec of [5, 70, 3600, 72_000]) {
      const again = register(s, sec);
      sameAnswer(`after ${sec} s`, again, s, r);
      s = again.state;
    }
  });

  test('AC-1 The same request twice at the same moment runs once: one 201, and the other is told that it is in progress', () => {
    once(); minutes(1);
    const [ran, other] = both(withLimit(9), 0, {}, {});
    registered('the one that ran', ran);
    expect.soft([statusOf(other), bodyOf(other)?.error, bodyOf(other)?.code], `the other (${describe(other)})`).toEqual([409, 'Request in progress', undefined]);
    expect.soft(sent(ran), 'one email, one event, one workflow over both').toEqual(ONCE);
    expect.soft([people(ran.state).length, counted(ran.state), keysOf(ran.state).length], 'one person, one count, one stored key').toEqual([1, 1, 1]);
  });

  test('AC-2 A corrected email: the answer, the stored person and the invitation carry the new address, and the first person\'s rows do not change', () => {
    once(); minutes(1);
    const { r, id } = first();
    const x = { body: { email: RIGHT } };
    const fixed = register(r.state, 5, x);
    const second = registered('the corrected email', fixed, x);
    expect.soft(second, 'a person of their own').not.toBe(id);
    expect.soft(sent(fixed), 'one email, one event, one workflow').toEqual(ONCE);
    expect.soft(mailsOf(fixed).map((m) => m['message']?.To), 'the invitation goes to the new address').toEqual([RIGHT]);
    expect.soft(JSON.stringify([bodyOf(fixed), mailsOf(fixed), eventsOf(fixed), startsOf(fixed)]), 'the old address is nowhere in the answer or in what is sent').not.toContain(PERSON['email']);
    for (const [table, rows] of Object.entries(r.state.t)) {
      const after = new Set((fixed.state.t[table] ?? []).map((row) => JSON.stringify(row)));
      expect.soft(rows.filter((row) => !after.has(JSON.stringify(row))), `${table}: every row that was there is there still, unchanged`).toEqual([]);
    }
    expect.soft(fixed.state.users.filter((u) => u.username !== RIGHT), 'the first sign-in does not change').toEqual(r.state.users);
  });

  test('AC-3 Any other correction gets DUPLICATE_EMAIL with the first person\'s id; no row of a person changes and nothing is sent: each entry one by one', () => {
    once(); minutes(3);
    const { r, id } = first();
    for (const [what, body] of CORRECTIONS) already(`${what} corrected`, register(r.state, 5, { body }), r.state, id);
    already('middle name taken out', register(r.state, 5, { without: ['middle_name'] }), r.state, id);
    // An entry left open the first time and filled in the second.
    for (const f of ['id_number', 'middle_name', 'job_title', 'offer_accept_date', 'planned_start_date', 'hr_staff_id']) {
      const open = register(w.fresh(), 0, { without: [f] });
      expect(statusOf(open), `the first try without ${f}: 201 (${describe(open)})`).toBe(201);
      already(`${f} filled in`, register(open.state, 5), open.state, String(bodyOf(open).employee.employee_id));
    }
  });

  test('AC-3 The same when the email look-up does not find the first person yet', () => {
    once(); minutes(2);
    const { r, id } = first();
    for (const [what, body] of CORRECTIONS) already(`${what} corrected, look-up behind`, register(r.state, 5, { body, trouble: [{ what: 'finds nothing', op: ['Query'], table: EMPLOYEES }] }), r.state, id);
  });

  test('AC-4 A corrected request then behaves like any other: repeated, it gives its own 201; the first request still gives the first 201, also after a refused correction', () => {
    once(); minutes(2);
    const { r } = first({}, withLimit(9));
    const x = { body: { email: RIGHT } };
    const fixed = register(r.state, 5, x);
    registered('the corrected email', fixed, x);
    expect(counted(fixed.state), 'two invitations counted').toBe(2);
    const again = register(fixed.state, 10, x);
    sameAnswer('the corrected request repeated', again, fixed.state, fixed);
    const back = register(again.state, 15);
    sameAnswer('back to the first request', back, again.state, r);
    sameAnswer('and the corrected one once more', register(back.state, 20, x), back.state, fixed);
    const refused = register(r.state, 5, { body: { phone: '+27 82 555 0199' } });
    expect(statusOf(refused), `a corrected phone: 409 (${describe(refused)})`).toBe(409);
    sameAnswer('back to the first request after a refused correction', register(refused.state, 10), refused.state, r);
  });

  test('AC-5 Two tries at once with one key and email, in the same millisecond: one person, one invitation, one email, one event, no alarm line; the other gets 409: each entry one by one', () => {
    once(); minutes(3);
    for (const [what, body] of CORRECTIONS) {
      oneOfTwo(`other ${what}`, {}, { body });
      if (what === 'phone') oneOfTwo('other phone, the other way round', { body }, {});
    }
  });

  test('AC-6 A second HR person with the same key and entries does not get the first one\'s answer: DUPLICATE_EMAIL, one person; also at the same moment', () => {
    once(); minutes(2);
    const { r, id } = first();
    for (const who of [C.rec2A, C.hrNoTickA]) {
      const other = register(r.state, 5, { who });
      already(who.name, other, r.state, id);
      expect.soft(people(other.state).length, `${who.name}: one person`).toBe(1);
      // The first HR person still gets their own answer.
      sameAnswer(`the first HR person after ${who.name}`, register(other.state, 10), other.state, r);
    }
    oneOfTwo('two HR people at the same moment', {}, { who: C.rec2A });
  });

  test('AC-7 The same key and entries from company B are never answered or blocked by company A\'s row, for B\'s own HR and for one person signed in to both', () => {
    once(); minutes(2);
    const inB: Caller = { ...C.recA, name: 'the same person signed in to B', company: 'B' };
    // No HR partner is named: a partner belongs to one company.
    const x: Extra = { without: ['hr_staff_id'] };
    const done = register(w.fresh(), 0, x);
    expect(statusOf(done), `A: 201 (${describe(done)})`).toBe(201);
    const running = register(w.fresh(), 0, { ...x, trouble: [{ what: 'cut after', table: w.KEYS_TABLE }] });
    expect(running.cut, 'A is cut off while running').toBe(true);
    const rowsOfA = (s: State) => [...keysOf(s).filter((k) => String(k['idempotencyKey']).startsWith(`TENANT#${A}#`)), ...rowsOf(s.t, EMPLOYEES).filter((p) => p['tenant_id'] === A)];
    for (const [what, s] of [['A finished', done.state], ['A is running', running.state]] as const) {
      for (const who of [C.recB, inB]) {
        const r = register(s, 5, { ...x, who });
        const id = registered(`${what}, ${who.name}`, r, x, B, s === running.state);
        expect.soft(people(s).map((p) => p['employee_id']), `${what}, ${who.name}: not A's person`).not.toContain(id);
        expect.soft(rowsOfA(r.state), `${what}, ${who.name}: A's rows stay as they were`).toEqual(rowsOfA(s));
        sameAnswer(`${what}, ${who.name}, repeated`, register(r.state, 10, { ...x, who }), r.state, r);
      }
    }
  });

  test('AC-8 What is stored: the stored key starts with the company and holds neither the request key nor any entry, whether the try finished, was refused, failed or was cut off', () => {
    once(); minutes(2);
    const made: [string, (key: string) => Tried, Body][] = [
      ['finished', (key) => register(w.fresh(), 0, { key }), PERSON],
      ['cut off', (key) => register(w.fresh(), 0, { key, trouble: [{ what: 'cut after', table: w.KEYS_TABLE }] }), PERSON],
      ['refused', (key) => register(w.fresh(), 0, { key, body: { first_name: '' } }), { ...PERSON, first_name: '' }],
      ['failed', (key) => register(w.fresh(), 0, { key, trouble: [{ what: 'fails', op: ['Query'], table: EMPLOYEES }] }), PERSON],
    ];
    /** The parts of a stored row that could be a digest: long runs of letters and digits, the company's id and the kept answer aside. */
    const runs = (row: Record<string, unknown>) => Object.entries(row).filter(([k]) => k !== 'response')
      .flatMap(([, v]) => String(v).split(A).join(' ').split(/[^A-Za-z0-9]+/)).filter((x) => x.length >= 12);
    for (const [what, go, body] of made) {
      const r = go(KEY);
      const rows = keysOf(r.state);
      expect(rows.length, `${what}: one key is stored`).toBe(1);
      const stored = String(rows[0]!['idempotencyKey']);
      expect.soft(stored.startsWith(`TENANT#${A}#`), `${what}: ${stored} starts with the company`).toBe(true);
      const { response: _kept, ...row } = rows[0]!;
      const tail = stored.split('#').pop()!;
      const readings = [JSON.stringify(row), Buffer.from(tail, 'base64').toString('utf8'), Buffer.from(tail, 'hex').toString('utf8'), decodeURIComponent(stored.replace(/%(?![0-9a-f]{2})/gi, '%25'))].map((x) => x.toLowerCase());
      for (const secret of [KEY, ...Object.values(body).filter(Boolean), PHONE.replace(/ /g, '')]) {
        expect.soft(readings.filter((x) => x.includes(secret.toLowerCase())), `${what}: the stored row, its answer aside, does not hold ${secret}`).toEqual([]);
      }
      expect.soft(JSON.stringify(r.state.t).includes(KEY), `${what}: the request key is in no table`).toBe(false);
      // D-489.4: a digest of the entries without the key could be guessed. The same entries with another key leave nothing in common.
      const other = go('nh489-request-key-0002');
      const shared = runs(keysOf(other.state)[0]!).filter((x) => runs(row).includes(x));
      expect.soft(shared, `${what}: nothing stored depends on the entries alone`).toEqual([]);
    }
  });

  test('AC-8 No log line holds the key, the address, the phone or the ID number, also when the request key cannot be marked, freed or kept', () => {
    once(); minutes(1);
    // register() reads the log lines of every try; here the three moments at which the shared file writes a warning.
    const x: [string, Extra, number][] = [
      ['cannot be marked', { trouble: [{ what: 'fails', table: w.KEYS_TABLE }] }, 201],
      ['the answer cannot be kept', { trouble: [{ what: 'fails', table: w.KEYS_TABLE, nth: 2 }] }, 201],
      ['cannot be freed', { body: { first_name: '' }, trouble: [{ what: 'fails', table: w.KEYS_TABLE, nth: 2 }] }, 400],
    ];
    for (const [what, extra, status] of x) {
      const r = register(w.fresh(), 0, extra);
      expect.soft(statusOf(r), `${what}: ${status} (${describe(r)})`).toBe(status);
      expect.soft(logsOf(r).filter((l) => l.includes('[idempotency]')).length, `${what}: one warning`).toBe(1);
    }
  });

  test('AC-9 No key, as today: no answer is saved, and the same entries again get DUPLICATE_EMAIL', () => {
    once(); minutes(1);
    for (const key of [null, '']) {
      const { r, id } = first({ key });
      expect.soft(keysOf(r.state), `key ${JSON.stringify(key)}: no key is stored`).toEqual([]);
      const again = register(r.state, 5, { key });
      already(`key ${JSON.stringify(key)}, again`, again, r.state, id);
      expect.soft(keysOf(again.state), `key ${JSON.stringify(key)}, again: no key is stored`).toEqual([]);
    }
  });

  test('AC-10 This card\'s own pull request changes one server file, and nothing in the Terraform folders, the API description or the app', () => {
    once(); minutes(2);
    const PINS_MJS = join(__dirname, 'support', 'pins', 'pins.mjs');
    const ONE = ['lambda/createEmployee/index.mjs'];
    const own = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', [...ONE, `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let judge: unknown;
    try { judge = JSON.parse(own.stdout).judge; } catch { /* fails just below */ }
    expect(typeof judge, `own-pr-only answers (exit ${own.status}): ${own.stdout}${own.stderr}`).toBe('boolean');
    test.skip(judge === false, 'Judged only on this card\'s own pull request.');
    const start = spawnSync(process.execPath, ['--input-type=module', '-e', `import { findStart } from ${JSON.stringify(`file://${PINS_MJS}`)}; process.stdout.write(findStart(${JSON.stringify(REPO)}));`], { cwd: REPO, encoding: 'utf8' });
    expect(start.status, `the start of this pull request is known: ${start.stderr}`).toBe(0);
    const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', start.stdout.trim(), 'HEAD'], { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(diff.status, diff.stderr).toBe(0);
    const judged = /^(lambda|infra|talent-flow-infra|bootstrap|api)\/|^pepla-web\/(?!e2e\/)/;
    expect(diff.stdout.split('\n').filter((f) => judged.test(f)).sort(), 'the server, Terraform, API and app files this pull request changes').toEqual(ONE);
  });
});
