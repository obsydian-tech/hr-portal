import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import * as w from './support/nh-487/world';
import { A, B, C, EMPLOYEES, PHONE, at, bodyOf, changed, describe, eventsOf, logsOf, rowsOf, statusOf, type Caller } from './support/rec-06/world';
import { REPO } from './support/rec-06/lambda-harness';

/**
 * NH-490, lock nh-490: a person saved just before a cut-off gets their record and their workflow.
 * Spec: onboarding-cards/specs/NH-490.md (AC-1 to AC-13, D-490.1 to D-490.5), spec check round 1 passed on condition, its corrections made.
 * What the tests pin beyond the spec's words: cards/nh-490.md (T-490.x).
 *
 * Each try runs the real createEmployee or resendInvite in a fresh Node process on NH-487's stand-ins (./support/nh-487; child lock nh-487.2 adds what
 * this card needs: the row that is there on a refused transaction item, a recorded Step Functions start, and a fault that may not happen). They run
 * once, at 1280, before merge. There is no pepla-dev test (the spec's reason: both programs already hold the permissions); the final check reads the
 * createEmployee log on dev instead. Every person, address and number is invented test data.
 */
const CARD = 'nh-490';
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers and reads files.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const KEY = 'nh490-request-key-0001';
const MACHINE = 'arn:aws:states:af-south-1:000000000000:stateMachine:nh490-fake';
type State = w.State;
type Tried = w.Tried;
type Trouble = w.Trouble;
type Body = Record<string, string>;

const ID_NUMBER = '8001015009087';
const PERSON: Body = {
  first_name: 'Tumi', last_name: 'Molefe', email: 'tumi.molefe@example.test', phone: PHONE, department: 'Operations', job_title: 'Clerk',
  offer_accept_date: '2026-11-20', planned_start_date: '2027-01-04', id_number: ID_NUMBER,
};
type Extra = { key?: string | null; body?: Body; without?: string[]; who?: Caller; trouble?: Trouble[]; env?: Record<string, string> };
function askOf(x: Extra): w.Ask {
  const body: Body = { ...PERSON, ...(x.body ?? {}) };
  for (const f of x.without ?? []) delete body[f];
  return { who: x.who ?? C.recA, route: 'POST /v1/employees', body, key: x.key === undefined ? KEY : x.key };
}

/** What no log line of any try here may hold: the request key, the names, the address, the phone and the ID number (also without spaces), its last four. */
function quiet(r: Tried, body: Body, key?: string | null) {
  const said = logsOf(r).join('\n').toLowerCase();
  for (const secret of [key, body['email'], body['phone'], body['id_number'], body['first_name'], body['last_name'], body['id_number']?.slice(-4)]) {
    if (!secret) continue;
    expect.soft(said, `no log line holds ${secret}`).not.toContain(secret.toLowerCase());
    expect.soft(said.replace(/ /g, ''), `no log line holds ${secret}, spaces aside`).not.toContain(secret.toLowerCase().replace(/ /g, ''));
  }
}
/** One try at Register, `sec` seconds after the start. */
function register(s: State, sec: number, x: Extra = {}): Tried {
  const a = askOf(x);
  const r = w.once('createEmployee', a, s, { now: at(sec), trouble: x.trouble, env: x.env });
  quiet(r, a.body as Body, a.key);
  return r;
}
const RESEND_ENV = { INVITES_TABLE: w.INVITES, APP_URL: 'https://nh490.example', SFN_STATE_MACHINE_ARN: MACHINE };
/** HR presses Resend link for `id`, `sec` seconds after the start. */
function resend(s: State, sec: number, id: string, x: { who?: Caller; sfn?: w.How['sfn'] } = {}): Tried {
  const r = w.once('resendInvite', { who: x.who ?? C.recA, route: 'POST /v1/employees/{id}/invite', id, body: {} }, s, { now: at(sec), env: RESEND_ENV, sfn: x.sfn });
  quiet(r, PERSON);
  return r;
}

const peopleOf = (s: State, tenant: string = A) => rowsOf(s.t, EMPLOYEES).filter((r) => r['tenant_id'] === tenant && /^tumi\./.test(String(r['email'])));
const idOf = (s: State) => String(peopleOf(s)[0]?.['employee_id'] ?? '');
/** The kinds of item in the person's record (EMP, JOB, PROFILE, SECURE), sorted. */
const recordOf = (s: State, id: string, tenant: string = A) =>
  rowsOf(s.t, w.CORE).filter((r) => r['pk'] === `TENANT#${tenant}#PERSON#${id}`).map((r) => String(r['sk']).split('#')[0]).sort();
const FULL = ['EMP', 'JOB', 'PROFILE', 'SECURE'];
const invitesOf = (s: State, id: string) => rowsOf(s.t, w.INVITES).filter((r) => r['employee_id'] === id);
const mailsOf = (r: Tried) => r.calls.filter((c) => c.service === 'postmark');
const startsOf = (r: Tried) => r.calls.filter((c) => c.service === 'sfn' && c.op === 'StartExecution');
const alarmsOf = (r: Tried) => r.calls.filter((c) => c.service === 'log' && /PEOPLE_MIRROR_FAILED/.test(String(c['message'])));
const sent = (r: Tried) => ({ emails: mailsOf(r).length, events: eventsOf(r).length, workflows: startsOf(r).length });
const ONCE = { emails: 1, events: 1, workflows: 1 };
const NOTHING = { emails: 0, events: 0, workflows: 0 };
const butKeys = (s: State) => ({ ...s.t, [w.KEYS_TABLE]: [] });
const cutOff = (what: string, r: Tried) => { expect(r.cut, `${what}: the try was cut off`).toBe(true); return r; };

/** A start of the onboarding workflow for `id`, exactly as Resend link makes it for a recruitment hire. */
function startFor(what: string, r: Tried, id: string) {
  expect.soft(startsOf(r).map((c) => c['input']), `${what}: one workflow, named for that person`).toEqual([{ stateMachineArn: MACHINE, name: `onboarding-${id}`, input: JSON.stringify({ employeeId: id }) }]);
}
/** One alarm line, with no name, address, phone or ID number in it (quiet() reads every line too). */
function oneAlarm(what: string, r: Tried, id: string) {
  const lines = alarmsOf(r);
  expect.soft(lines, `${what}: one PEOPLE_MIRROR_FAILED line`).toHaveLength(1);
  const text = JSON.stringify(lines);
  expect.soft(text, `${what}: the alarm names the person by id`).toContain(id);
  for (const v of [PERSON['first_name'], PERSON['last_name'], PERSON['email'], PERSON['phone'], ID_NUMBER, ID_NUMBER.slice(-4)]) expect.soft(text, `${what}: no "${v}" in the alarm`).not.toContain(v!);
}

/** 201, one person, their record as `record`, and one invitation; the email, event and workflow went once over all the tries given. */
function registered(what: string, r: Tried, earlier: Tried[] = [], record = FULL): string {
  expect(statusOf(r), `${what}: 201 (${describe(r)})`).toBe(201);
  const id = String(bodyOf(r).employee.employee_id);
  expect.soft(peopleOf(r.state).map((p) => p['employee_id']), `${what}: one person`).toEqual([id]);
  expect.soft(recordOf(r.state, id), `${what}: the record`).toEqual(record);
  expect.soft(invitesOf(r.state, id), `${what}: one invitation`).toHaveLength(1);
  const all = [...earlier, r];
  expect.soft(all.map(sent).reduce((a, b) => ({ emails: a.emails + b.emails, events: a.events + b.events, workflows: a.workflows + b.workflows })), `${what}: one email, event and workflow over all tries`).toEqual(ONCE);
  return id;
}
/** 409 DUPLICATE_EMAIL naming the person who is there; no row of the person or of their record changes, and nothing is sent. */
function already(what: string, r: Tried, before: State, id: string) {
  expect.soft([statusOf(r), bodyOf(r)?.code, bodyOf(r)?.existingEmployeeId], `${what}: 409 DUPLICATE_EMAIL with that person's id (${describe(r)})`).toEqual([409, 'DUPLICATE_EMAIL', id]);
  expect.soft(changed(butKeys(before), butKeys(r.state)), `${what}: no row changes`).toEqual([]);
  expect.soft([r.state.users.length - before.users.length, sent(r), alarmsOf(r).length], `${what}: no sign-in, email, event, workflow or alarm`).toEqual([0, NOTHING, 0]);
}

/** Cut off just after the first write that holds the employee row (today: the row alone; after this card: the row with its record). */
const CUT_SAVED: Trouble = { what: 'cut after', table: EMPLOYEES };
/** The record cannot be written: the write that holds the record fails (today the record's own write; after this card the joint write). */
const RECORD_DOWN: Trouble = { what: 'fails', op: ['TransactWriteItems'], table: w.CORE };
/** The email look-up does not find the person yet (the index has not caught up). */
const LAGGING: Trouble = { what: 'finds nothing', op: ['Query'], table: EMPLOYEES };
/** A person whose workflow started: the workflow writes its ARN on the row in its first step. */
const started = (s: State, id: string): State => w.edited(s, EMPLOYEES, (rows) => rows.map((r) => (r['employee_id']!['S'] === id
  ? { ...r, sfn_execution_arn: { S: `arn:aws:states:af-south-1:000000000000:execution:nh490-fake:onboarding-${id}` } } : r)));
/** The person cut off just after the save, as a state, with their id. */
function cutAfterSave(): { s: State; id: string; first: Tried } {
  const first = cutOff('the first try', register(w.fresh(), 0, { trouble: [CUT_SAVED] }));
  return { s: first.state, id: idOf(first.state), first };
}

test.describe('NH-490 · A person saved just before a cut-off gets their record and their workflow', () => {
  test('AC-1 Cut off right after the save: the person and their full record are both there (with the protected ID item when an ID number was given); cut off before the save, neither is', () => {
    once(); minutes(1);
    for (const [what, x, record] of [['with an ID number', {}, FULL], ['without an ID number', { without: ['id_number'] }, ['EMP', 'JOB', 'PROFILE']]] as [string, Extra, string[]][]) {
      const r = cutOff(what, register(w.fresh(), 0, { ...x, trouble: [CUT_SAVED] }));
      const id = idOf(r.state);
      expect(peopleOf(r.state).map((p) => p['employee_id']), `${what}: the person is saved`).toEqual([id]);
      expect.soft(recordOf(r.state, id), `${what}: their record is there too`).toEqual(record);
      expect.soft(rowsOf(r.state.t, w.CORE).filter((x2) => String(x2['pk']).includes(id) && x2['sk'] === 'PROFILE').map((p) => [p['person_id'], p['first_name'], p['tenant_id']]), `${what}: the record is this person's, in company A`).toEqual([[id, PERSON['first_name'], A]]);
      const before = cutOff(`${what}, before the save`, register(w.fresh(), 0, { ...x, trouble: [{ what: 'cut before', table: EMPLOYEES }] }));
      expect.soft([peopleOf(before.state).length, rowsOf(before.state.t, w.CORE).length], `${what}, cut off before the save: no person and no record`).toEqual([0, 0]);
      // The record is never there without the person: cut off just after the first write that touches the record table.
      const atRecord = cutOff(`${what}, at the record`, register(w.fresh(), 0, { ...x, trouble: [{ what: 'cut after', table: w.CORE }] }));
      const rid = idOf(atRecord.state);
      expect.soft([peopleOf(atRecord.state).length, rid ? recordOf(atRecord.state, rid) : rowsOf(atRecord.state.t, w.CORE).length], `${what}, cut off just after the first record write: the person and the record`).toEqual([1, record]);
    }
  });

  test('AC-2 "Try again" after that: 409 DUPLICATE_EMAIL with that person\'s id; nothing changes and nothing is sent', () => {
    once(); minutes(1);
    const { s, id } = cutAfterSave();
    const again = register(s, 61);
    already('try again after 61 s', again, s, id);
    already('try again once more', register(again.state, 70), again.state, id);
  });

  test('AC-3 Resend link after that: 200, one link, one email, and one workflow named for that person', () => {
    once(); minutes(1);
    const { s, id } = cutAfterSave();
    const again = register(s, 61);
    const r = resend(again.state, 120, id);
    expect(statusOf(r), `200 (${describe(r)})`).toBe(200);
    expect.soft([bodyOf(r)?.status, bodyOf(r)?.sentTo, bodyOf(r)?.email], 'the answer').toEqual(['ok', PERSON['email'], { sent: true }]);
    expect.soft(invitesOf(r.state, id), 'one link').toHaveLength(1);
    expect.soft(mailsOf(r).map((m) => m['message']?.To ?? m['To']), 'one email, to the person').toEqual([PERSON['email']]);
    startFor('Resend link', r, id);
    const rowBut = (st: State) => rowsOf(st.t, EMPLOYEES).filter((p) => p['employee_id'] === id).map(({ user_sub: _owner, ...rest }) => rest);
    expect.soft(rowBut(r.state), 'the person\'s row is not changed (its owner, NH-289, aside)').toEqual(rowBut(again.state));
    expect.soft(recordOf(r.state, id), 'the record stays').toEqual(FULL);
  });

  test('AC-4 A normal registration is the same as today: the same answer, one person, and one record, event, workflow, invitation and email', () => {
    once(); minutes(1);
    const r = register(w.fresh(), 0);
    const id = registered('a normal registration', r);
    const body = bodyOf(r);
    expect.soft([body.message, body.employee.email, body.employee.stage, body.cognito, body.email], 'today\'s answer').toEqual(['Employee created successfully', PERSON['email'], 'INVITED', { userCreated: true }, { sent: true }]);
    expect.soft(Object.keys(body.employee).filter((k) => /id_number_encrypted|sfn/.test(k)), 'the answer holds no protected ID number or workflow field').toEqual([]);
    expect.soft(startsOf(r).map((c) => (c['input'] as { name?: string })?.name), 'the workflow is named for the person').toEqual([`onboarding-${id}`]);
    expect.soft(alarmsOf(r), 'no alarm').toEqual([]);
    const row = rowsOf(r.state.t, EMPLOYEES).find((p) => p['employee_id'] === id)!;
    expect.soft([row['first_name'], row['email'], row['phone'], row['stage'], row['tenant_id'], typeof row['id_number_encrypted'], row['id_number_last4']], 'the person\'s row').toEqual([PERSON['first_name'], PERSON['email'], PERSON['phone'], 'INVITED', A, 'string', ID_NUMBER.slice(-4)]);
    expect.soft(JSON.stringify(r.state.t[w.CORE]), 'no plain ID number in the record').not.toContain(ID_NUMBER);
    const again = register(r.state, 5);
    expect.soft([statusOf(again), bodyOf(again)], 'the same request again gets the same answer').toEqual([201, body]);
    expect.soft([changed(r.state.t, again.state.t), sent(again)], 'and changes and sends nothing').toEqual([[], NOTHING]);
  });

  test('AC-5 Resend link for someone whose workflow started: no workflow call; with the field not there yet and the name taken at AWS: 200 and one log line', () => {
    once(); minutes(1);
    const first = register(w.fresh(), 0);
    const id = idOf(first.state);
    const r = resend(started(first.state, id), 60, id);
    expect(statusOf(r), `started: 200 (${describe(r)})`).toBe(200);
    expect.soft(r.calls.filter((c) => c.service === 'sfn'), 'started: no Step Functions call').toEqual([]);
    const plain = resend(first.state, 60, id);
    const taken = resend(first.state, 60, id, { sfn: { mode: 'taken' } });
    expect.soft([statusOf(taken), bodyOf(taken)], `the field not there yet, the name taken: today's 200 (${describe(taken)})`).toEqual([200, bodyOf(plain)]);
    expect.soft(startsOf(taken).map((c) => (c['input'] as { name?: string })?.name), 'one start was asked, under the person\'s name').toEqual([`onboarding-${id}`]);
    const extra = logsOf(taken).filter((l) => !logsOf(plain).includes(l));
    expect.soft(extra, 'one log line more than a start that worked').toHaveLength(1);
    expect.soft(extra.join(' '), 'it names the person by id').toContain(id);
    const kept = (st: State) => ({ [EMPLOYEES]: st.t[EMPLOYEES] ?? [], [w.CORE]: st.t[w.CORE] ?? [] });
    expect.soft(changed(kept(plain.state), kept(taken.state)), 'the person and the record are written as when the start works').toEqual([]);
  });

  test('AC-6 The record cannot be written (the database down, the record refused): 201, the person is saved, one alarm line with no personal value', () => {
    once(); minutes(2);
    // "Refused": a record for this very person is there already (the id is the same for the same company, key and email).
    const done = register(w.fresh(), 0);
    const doneId = idOf(done.state);
    const recordThere: State = w.edited(w.fresh(), w.CORE, () => structuredClone(done.state.t[w.CORE]!));
    for (const [what, s, trouble, record] of [
      ['the database is down', w.fresh(), [RECORD_DOWN], []],
      ['the record is refused', recordThere, [], FULL],
    ] as [string, State, Trouble[], string[]][]) {
      const r = register(s, 0, { trouble });
      expect(statusOf(r), `${what}: 201 (${describe(r)})`).toBe(201);
      const id = String(bodyOf(r).employee.employee_id);
      expect.soft(peopleOf(r.state).map((p) => p['employee_id']), `${what}: the person is saved`).toEqual([id]);
      expect.soft(recordOf(r.state, id), `${what}: the record as it was`).toEqual(record);
      if (what === 'the record is refused') {
        expect.soft(id, `${what}: the same person as the record that is there`).toBe(doneId);
        expect.soft(JSON.stringify(r.state.t[w.CORE]), `${what}: the record that was there is not changed`).toBe(JSON.stringify(recordThere.t[w.CORE]));
      }
      expect.soft([sent(r), invitesOf(r.state, id).length], `${what}: the invitation goes as today`).toEqual([ONCE, 1]);
      oneAlarm(what, r, id);
    }
  });

  test('AC-6 The joint write fails and the single save is sent twice: 201 with the person and the record and no alarm; if the record is still refused, one alarm line', () => {
    once(); minutes(1);
    const twice: Trouble = { what: 'sent twice', op: ['PutItem'], table: EMPLOYEES, maybe: true };
    const healed = register(w.fresh(), 0, { trouble: [RECORD_DOWN, twice] });
    const id = registered('the joint write fails once, the save is sent twice', healed);
    expect.soft(alarmsOf(healed), 'the joint write fails once, the save is sent twice: no alarm').toEqual([]);
    const stillDown = register(w.fresh(), 0, { trouble: [RECORD_DOWN, { ...RECORD_DOWN, nth: 2, maybe: true }, twice] });
    expect(statusOf(stillDown), `the record still refused: 201 (${describe(stillDown)})`).toBe(201);
    expect.soft([peopleOf(stillDown.state).map((p) => p['employee_id']), recordOf(stillDown.state, id)], 'the record still refused: the person, no record').toEqual([[id], []]);
    oneAlarm('the record still refused', stillDown, id);
  });

  test('AC-7 The first write worked but its answer was lost: 201, one person, one record, no alarm line', () => {
    once(); minutes(1);
    const r = register(w.fresh(), 0, { trouble: [{ what: 'answer lost', table: EMPLOYEES }] });
    registered('the answer of the first write was lost', r);
    expect.soft(alarmsOf(r), 'no alarm line').toEqual([]);
    const again = register(r.state, 5);
    expect.soft([statusOf(again), bodyOf(again)], 'the same request again gets that answer').toEqual([201, bodyOf(r)]);
  });

  test('AC-8 The employee row cannot be written either way: 500, no person, no record, nothing sent; the same key then works', () => {
    once(); minutes(1);
    const bothWays: Trouble[] = [{ what: 'fails', op: ['TransactWriteItems'], table: EMPLOYEES, maybe: true }, { what: 'fails', op: ['PutItem'], table: EMPLOYEES }];
    const r = register(w.fresh(), 0, { trouble: bothWays });
    expect(statusOf(r), `500 (${describe(r)})`).toBe(500);
    expect.soft([peopleOf(r.state).length, rowsOf(r.state.t, w.CORE).length, rowsOf(r.state.t, w.INVITES).length, r.state.users.length - w.fresh().users.length, sent(r)], 'no person, record, invitation or sign-in, nothing sent').toEqual([0, 0, 0, 0, NOTHING]);
    registered('the same key 5 seconds later', register(r.state, 5), [r]);
  });

  test('AC-9 Never twice: a person already there, also when the email look-up misses them and also when the joint write fails, gets 409 and neither their row nor their record changes; the same for a row from before this card with no record', () => {
    once(); minutes(2);
    const { s, id } = cutAfterSave();
    const noRecord: State = w.edited(s, w.CORE, () => []);
    for (const [what, start] of [['the person with their record', s], ['the person without a record (left by today\'s code)', noRecord]] as [string, State][]) {
      for (const [how, trouble] of [['', []], [', the look-up misses them', [LAGGING]], [', the look-up misses them and the joint write fails', [LAGGING, { ...RECORD_DOWN, maybe: true }]]] as [string, Trouble[]][]) {
        const r = register(start, 61, { trouble });
        already(`${what}${how}`, r, start, id);
        expect.soft(recordOf(r.state, id), `${what}${how}: the record as it was`).toEqual(recordOf(start, id));
      }
    }
  });

  test('AC-9 This very try\'s row found there (its write sent twice): 201 with one person, one record and no alarm', () => {
    once(); minutes(1);
    const r = register(w.fresh(), 0, { trouble: [{ what: 'sent twice', table: EMPLOYEES }] });
    registered('the first write sent twice', r);
    expect.soft(alarmsOf(r), 'no alarm').toEqual([]);
  });

  test('AC-9 A row with the same created_at but another stored value is not this try\'s: 409, nothing changes, for each stored entry', () => {
    once(); minutes(2);
    const { s, id } = cutAfterSave();
    const stamp = at(61);
    for (const [field, value] of [['phone', '+27 82 555 0199'], ['first_name', 'Boitumelo'], ['department', 'Finance'], ['planned_start_date', '2027-02-01']] as [string, string][]) {
      // The stored row as a try at 61 s would write it, but for one entry.
      const look = w.edited(s, EMPLOYEES, (rows) => rows.map((r) => (r['employee_id']!['S'] === id ? { ...r, created_at: { S: stamp }, [field]: { S: value } } : r)));
      const r = register(look, 61, { trouble: [LAGGING] });
      already(`same created_at, other ${field}`, r, look, id);
    }
  });

  test('AC-10 Hired through Recruitment: Resend link does what it does today, one start with or without the workflow field', () => {
    once(); minutes(1);
    const first = register(w.fresh(), 0);
    const id = idOf(first.state);
    const hire = w.edited(first.state, EMPLOYEES, (rows) => rows.map((r) => (r['employee_id']!['S'] === id
      ? { ...r, from_recruitment: { M: { candidate_id: { S: 'CAND-NH490-0001' }, role_id: { S: 'role-nh490-0001' }, offer_id: { S: 'offer-nh490-0001' } } } } : r)));
    for (const [what, s] of [['a recruitment hire', hire], ['a recruitment hire whose workflow field is there', started(hire, id)]] as [string, State][]) {
      const r = resend(s, 60, id);
      expect(statusOf(r), `${what}: 200 (${describe(r)})`).toBe(200);
      startFor(what, r, id);
      const taken = resend(s, 60, id, { sfn: { mode: 'taken' } });
      expect.soft([statusOf(taken), bodyOf(taken)], `${what}, the name taken: the same answer`).toEqual([200, bodyOf(r)]);
    }
  });

  test('AC-11 Company B: B\'s HR cannot start a workflow for A\'s person (404, no call); B\'s registration writes only under B', () => {
    once(); minutes(1);
    const { s, id } = cutAfterSave();
    const r = resend(s, 61, id, { who: C.recB });
    expect.soft(statusOf(r), `B's HR, A's person: 404 (${describe(r)})`).toBe(404);
    expect.soft([r.calls.filter((c) => c.service === 'sfn'), mailsOf(r), changed(butKeys(s), butKeys(r.state))], 'no Step Functions call, no email, no row changes').toEqual([[], [], []]);
    const inB = register(w.fresh(), 0, { who: C.recB, key: 'nh490-request-key-b-01', trouble: [CUT_SAVED] });
    cutOff('B\'s try', inB);
    const bid = String(peopleOf(inB.state, B)[0]?.['employee_id'] ?? '');
    expect.soft([peopleOf(inB.state, A).length, recordOf(inB.state, bid, B)], 'B\'s person and record under B, nothing under A').toEqual([0, FULL]);
    expect.soft(rowsOf(inB.state.t, w.CORE).filter((x) => !String(x['pk']).startsWith(`TENANT#${B}#`)), 'no record item outside B').toEqual([]);
    const bResend = resend(inB.state, 120, bid, { who: C.recB });
    expect(statusOf(bResend), `B's own person: 200 (${describe(bResend)})`).toBe(200);
    startFor('B\'s own person', bResend, bid);
    expect.soft(statusOf(resend(inB.state, 120, bid)), 'A\'s HR, B\'s person: 404').toBe(404);
  });

  test('AC-12 A failed workflow start never changes the Resend answer', () => {
    once(); minutes(1);
    const { s, id } = cutAfterSave();
    const good = resend(s, 120, id);
    expect(statusOf(good), `a start that works: 200 (${describe(good)})`).toBe(200);
    for (const mode of ['denied', 'busy', 'taken'] as const) {
      const r = resend(s, 120, id, { sfn: { mode } });
      expect.soft([statusOf(r), bodyOf(r)], `${mode}: the same answer`).toEqual([200, bodyOf(good)]);
      expect.soft([invitesOf(r.state, id).length, mailsOf(r).length, startsOf(r).length], `${mode}: the link and the email as when it works, one start asked`).toEqual([1, 1, 1]);
      const extra = logsOf(r).filter((l) => !logsOf(good).includes(l));
      expect.soft(extra.length, `${mode}: one log line more`).toBe(1);
    }
    const unset = w.once('resendInvite', { who: C.recA, route: 'POST /v1/employees/{id}/invite', id, body: {} }, s, { now: at(120), env: { ...RESEND_ENV, SFN_STATE_MACHINE_ARN: '' } });
    expect.soft([statusOf(unset), bodyOf(unset)], 'no state machine setting: the same answer').toEqual([200, bodyOf(good)]);
    expect.soft(unset.calls.filter((c) => c.service === 'sfn'), 'no state machine setting: no call').toEqual([]);
  });

  test('AC-13 This card\'s own pull request changes two server files, and nothing in the Terraform folders, the API description or the app', () => {
    once(); minutes(2);
    const PINS_MJS = join(__dirname, 'support', 'pins', 'pins.mjs');
    const TWO = ['lambda/createEmployee/index.mjs', 'lambda/resendInvite/index.mjs'];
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
    // The one declaration this card may carry (spec, F-3): allow/nh-490.json, for the reworded permission line.
    const allow = spawnSync('git', ['diff', '--name-only', '--no-renames', start.stdout.trim(), 'HEAD', '--', 'pepla-web/e2e/acceptance/allow/'], { cwd: REPO, encoding: 'utf8' });
    expect(allow.stdout.split('\n').filter(Boolean).filter((f) => !f.endsWith(`/${CARD}.json`)), 'no other declaration').toEqual([]);
  });
});
