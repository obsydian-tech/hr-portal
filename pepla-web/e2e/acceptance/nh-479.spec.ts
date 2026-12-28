import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import * as r02 from './support/rec-02/decide';
import { C as C02 } from './support/rec-02/callers';
import * as w02 from './support/rec-02/world';
import * as r04 from './support/rec-04/roles';
import { C as C04 } from './support/rec-04/callers';
import * as w04 from './support/rec-04/world';
import * as r05 from './support/rec-05/world';
import * as r10 from './support/rec-10/harness';
import { DEP } from './support/rec-14/world';

/**
 * NH-479, lock nh-479 (with child lock rec-16.13 in the same commit): the saved answer of an offer action, of Not hired and of opening a role
 * answers only the person who asked, for the thing they asked about.
 * Spec: onboarding-cards/specs/NH-479.md (AC-1 to AC-9, D-479.1 to D-479.5; spec check round 1 PASS, its notes N-1 to N-3 are followed here).
 * What the tests pin beyond the spec's words: cards/nh-479.md (T-479.x).
 *
 * Each call runs a real handler once in a fresh Node process against a stand-in for AWS that older cards already use, not changed here: REC-05's
 * for offers, REC-02's for Not hired, REC-04's for roles and REC-10's for an approved proposal. They run once, at 1280, before merge. There is no
 * pepla-dev test: no permission, table or header changes. Every person, salary and address is invented test data.
 *
 * "As without a key" is the measure used most: the same request is also run without a key, on the same rows at the same time, and the two must
 * give the same answer, the same stored offer and the same events. So nothing here pins how the key is spelled.
 */
const CARD = 'nh-479';
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers and reads files.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const KEY = 'nh479-request-key-0001';
const withKey = (key = KEY) => ({ 'Idempotency-Key': key });

type Caller = r05.Caller;
type Run = r05.Run;
type Tables = r05.Tables;
const { A, B, C, K, R, SUB, TABLE, bodyOf, describe, offerRow, statusOf } = r05;

/** Another person's id in every header, query parameter and body field a build might wrongly read the person from. */
const PERSON_FIELDS = ['person_id', 'personId', 'user_id', 'userId', 'user', 'sub', 'actor', 'requested_by'];
const PERSON_HEADERS = ['x-person-id', 'x-user-id', 'x-user', 'x-user-sub', 'x-sub', 'x-actor', 'x-amzn-oidc-identity', 'person-id', 'user-id'];
const forged = (id: string) => ({
  headers: Object.fromEntries([...PERSON_HEADERS, ...PERSON_FIELDS].map((h) => [h, id])),
  fields: Object.fromEntries(PERSON_FIELDS.map((f) => [f, id])),
});

// ------------------------------------------------------------------------------------------------ offers on REC-05's stand-in

/** The same person with a new sign-in: the lasting person id (`user_id`) is kept, as TEN-06 does when it moves someone. */
const newSignIn = <T extends { name: string; sub?: string; claims?: Record<string, unknown> }>(c: T): T => ({ ...c, name: `${c.name}, with a new sign-in`, sub: `${c.sub}-moved`, claims: { ...c.claims, user_id: c.sub } });

/** Every request has its own second, so an answer made again would show another time. */
let second = 100;
const tick = () => r05.at(second++);

type Stage = 'DRAFT' | 'WAITING_APPROVAL' | 'APPROVED' | 'SENT';
type Action = {
  /** The route's own action word (spec check N-1: the edit is `patch`). */
  name: string; route: string; from: Stage; to: string;
  /** Who does it, and a colleague who may do it too. */
  who: Caller; colleague: Caller;
  body: (version: number, n: number) => Record<string, unknown>;
};
const ACTIONS: Action[] = [
  { name: 'patch', route: R.patch, from: 'DRAFT', to: 'DRAFT', who: C.recA, colleague: C.rec2A, body: (version, n) => ({ version, salary: 400_000 + n }) },
  { name: 'submit', route: R.submit, from: 'DRAFT', to: 'WAITING_APPROVAL', who: C.recA, colleague: C.rec2A, body: () => ({}) },
  { name: 'approve', route: R.approve, from: 'WAITING_APPROVAL', to: 'APPROVED', who: C.apprA, colleague: C.bothA, body: (version) => ({ version }) },
  { name: 'send-back', route: R.sendBack, from: 'WAITING_APPROVAL', to: 'DRAFT', who: C.apprA, colleague: C.bothA, body: (version, n) => ({ version, note: `Please check line ${n}` }) },
  { name: 'send', route: R.send, from: 'APPROVED', to: 'SENT', who: C.recA, colleague: C.rec2A, body: () => ({}) },
  { name: 'answer', route: R.answer, from: 'SENT', to: 'DECLINED', who: C.recA, colleague: C.rec2A, body: () => ({ answer: 'DECLINED' }) },
  { name: 'withdraw', route: R.withdraw, from: 'DRAFT', to: 'WITHDRAWN', who: C.recA, colleague: C.rec2A, body: (_v, n) => ({ note: `Withdrawn ${n}` }) },
  { name: 'signed-upload', route: R.upload, from: 'SENT', to: 'SENT', who: C.recA, colleague: C.rec2A, body: () => ({ file_name: 'Signed offer.pdf', content_type: 'application/pdf', file_size: 245_760 }) },
];
const draftBody = (candidate: string, extra: Record<string, unknown> = {}) => ({ candidate_id: candidate, salary: 380_000, start_date: '2027-01-04', expiry_date: '2026-12-10', ...extra });

type Offers = { one: string; two: string; both: string; closed: string; at: Record<Stage, Tables> };
let offers: Offers | undefined;
/**
 * Four offers: `one` and `two` drafted by recA, `both` drafted by the person who is also an approver, and `closed`, already withdrawn (every action
 * on it is refused). `at` holds the rows with the first three in each state. Made once, with no key.
 */
function ladder(): Offers {
  if (offers) return offers;
  const did = (what: string, r: Run) => { expect(r05.ok(r), `${what} (${describe(r)})`).toBe(true); return r; };
  let t = r05.world();
  const make = (who: Caller, candidate: string) => { const r = did('a draft offer', r05.create(who, draftBody(candidate), t, { now: tick() })); t = r.tables; return String(bodyOf(r).offer_id); };
  const one = make(C.recA, K.a[0]!), two = make(C.recA, K.a[1]!), both = make(C.bothA, K.a[2]!), closed = make(C.recA, K.a[3]!);
  t = did('withdraw', r05.act(R.withdraw, C.recA, closed, {}, t, { now: tick() })).tables;
  const all = (route: string, who: Caller) => {
    for (const id of [one, two, both]) t = did(route, r05.act(route, who, id, { version: offerRow(t, id)!['version'] }, t, { now: tick() })).tables;
    return t;
  };
  const DRAFT = t;
  const at = { DRAFT, WAITING_APPROVAL: all(R.submit, C.recA), APPROVED: all(R.approve, C.apprA), SENT: all(R.send, C.recA) };
  offers = { one, two, both, closed, at };
  return offers;
}

type Ask = { key?: string | null; now?: string; headers?: Record<string, string>; query?: Record<string, string>; fields?: Record<string, unknown> };
/** One action on one offer, with the key unless `key` is null. */
function go(a: Action, who: Caller, id: string, t: Tables, o: Ask = {}): Run {
  const n = id === ladder().one ? 1 : 2;
  const body = { ...a.body(Number(offerRow(t, id)?.['version'] ?? 1), n), ...(o.fields ?? {}) };
  return r05.act(a.route, who, id, body, t, { now: o.now ?? tick(), headers: { ...(o.key === null ? {} : withKey(o.key)), ...(o.headers ?? {}) }, ...(o.query ? { query: o.query } : {}) });
}
const create = (who: Caller, body: unknown, t: Tables, o: Ask = {}) =>
  r05.create(who, body, t, { now: o.now ?? tick(), headers: { ...(o.key === null ? {} : withKey(o.key)), ...(o.headers ?? {}) }, ...(o.query ? { query: o.query } : {}) });

const answerOf = (r: Run) => [statusOf(r), bodyOf(r)];
/** An answer as text, with the parts that are new on every run (an upload's own id, a new offer's id) replaced. */
function masked(r: Run, tables: Tables): string {
  const b = bodyOf(r);
  let text = JSON.stringify([statusOf(r), b, r05.eventsOf(r).map((c: any) => [c.detailType, c.detail])]);
  const fresh = typeof b?.signed_key === 'string' ? b.signed_key.split('/').at(-1) : typeof b?.offer_id === 'string' && !offerRow(tables, b.offer_id) ? b.offer_id : undefined;
  if (fresh) text = text.split(fresh).join('<new>');
  return text;
}
/** The rows, without the saved answers themselves. */
const rows = (t: Tables) => ({ ...t, [TABLE.idempotency]: [] });
/** Runs a request with the key and once more without it, on the same rows at the same time: both must answer, store and announce the same. */
function asWithoutKey(what: string, ask: (o: Ask) => Run, tables: Tables, id?: string): Run {
  const now = tick();
  const r = ask({ now });
  const bare = ask({ now, key: null });
  expect.soft(masked(r, tables), `${what}: as without a key`).toBe(masked(bare, tables));
  if (id) expect.soft(offerRow(r.tables, id), `${what}: the stored offer is as without a key`).toEqual(offerRow(bare.tables, id));
  expect.soft(r05.changed(rows(tables), rows(r.tables)).length, `${what}: as many rows change as without a key`).toBe(r05.changed(rows(tables), rows(bare.tables)).length);
  return r;
}
/** A second request with the same key did nothing and got the first answer. */
function isRepeat(what: string, first: Run, again: Run) {
  expect.soft(answerOf(again), `${what}: the first answer (${describe(again)})`).toEqual(answerOf(first));
  expect.soft(r05.changed(first.tables, again.tables), `${what}: no row changes`).toEqual([]);
  expect.soft(r05.eventsOf(again), `${what}: no event`).toEqual([]);
}
/** The action really happened to this offer: the answer is about it, and the stored offer moved on. */
function isDone(what: string, a: Action, r: Run, id: string, before: Tables) {
  const was = offerRow(before, id)!, now = offerRow(r.tables, id)!, b = bodyOf(r);
  expect.soft(statusOf(r), `${what}: 200 (${describe(r)})`).toBe(200);
  if (a.name === 'signed-upload') {
    expect.soft([String(b?.signed_key).includes(`/${id}/`), decodeURIComponent(String(b?.upload_url)).includes(`/${id}/`)], `${what}: the file address belongs to this offer (${b?.signed_key})`).toEqual([true, true]);
    return;
  }
  expect.soft([b?.offer_id, b?.state, b?.version], `${what}: the answer is about this offer`).toEqual([id, a.to, was['version'] + 1]);
  expect.soft([now['state'], now['version']], `${what}: the stored offer`).toEqual([a.to, was['version'] + 1]);
  if (a.name === 'patch') expect.soft(now['salary'], `${what}: the stored salary changed`).not.toBe(was['salary']);
}
const offersOf = (t: Tables, candidate: string) => r05.rowsOf(t).filter((r) => r['candidate_id'] === candidate && r['offer_id'] && r['state'] === 'DRAFT');
/** Files the one saved answer under another stored key, as an older build would have. */
function movedTo(t: Tables, table: string, key: string): Tables {
  const out = structuredClone(t);
  expect(out[table], 'one saved answer to move').toHaveLength(1);
  out[table]![0]!['idempotencyKey'] = { S: key };
  return out;
}

// ================================================================================================ AC-1 to AC-5 offers

test.describe('NH-479 · Offers', () => {
  for (const a of ACTIONS) {
    test(`AC-1 Another offer is another request: ${a.name} on offer 1, then on offer 2 with the same key by the same person, does and stores offer 2's own work, and the answer is about offer 2`, () => {
      once(); minutes(2);
      const { one, two, at } = ladder();
      const first = go(a, a.who, one, at[a.from]);
      isDone('offer 1', a, first, one, at[a.from]);
      const next = asWithoutKey('offer 2', (o) => go(a, a.who, two, first.tables, o), first.tables, two);
      isDone('offer 2', a, next, two, first.tables);
      expect.soft(JSON.stringify(bodyOf(next)), 'offer 2: nothing of offer 1 in the answer').not.toContain(one);
      expect.soft(offerRow(next.tables, one), 'offer 1 stays as it was').toEqual(offerRow(first.tables, one));
      // Both answers are kept: each offer's own repeat gets its own.
      isRepeat('offer 1 again', { ...first, tables: next.tables }, go(a, a.who, one, next.tables));
      isRepeat('offer 2 again', next, go(a, a.who, two, next.tables));
    });
  }

  test('AC-2 Another candidate is another offer: create with the same key for two candidates makes two drafts, each answer naming its own; a body that is null, a list, or has no candidate or one that is not text gets 400', () => {
    once(); minutes(3);
    const w = r05.world();
    const first = create(C.recA, draftBody(K.a[4]!), w);
    expect([statusOf(first), bodyOf(first)?.candidate_id], `candidate 1 (${describe(first)})`).toEqual([201, K.a[4]]);
    const next = asWithoutKey('candidate 2', (o) => create(C.recA, draftBody(K.a[5]!), first.tables, o), first.tables);
    expect.soft([statusOf(next), bodyOf(next)?.candidate_id], `candidate 2: its own offer (${describe(next)})`).toEqual([201, K.a[5]]);
    expect.soft(bodyOf(next)?.offer_id, 'candidate 2: not the first offer').not.toBe(bodyOf(first)?.offer_id);
    expect.soft([K.a[4]!, K.a[5]!].map((c) => offersOf(next.tables, c).map((r) => r['offer_id'])), 'one stored draft each').toEqual([[bodyOf(first)?.offer_id], [bodyOf(next)?.offer_id]]);
    const bad: [string, unknown][] = [
      ['null', null], ['a list', []], ['no candidate', { ...draftBody('x'), candidate_id: undefined }], ['candidate null', draftBody(null as never)],
      ['candidate a number', draftBody(7 as never)], ['candidate an object', draftBody({} as never)], ['candidate empty', draftBody('')],
    ];
    for (const [what, body] of bad) {
      const r = asWithoutKey(`body: ${what}`, (o) => create(C.recA, body, first.tables, o), first.tables);
      expect.soft(statusOf(r), `body: ${what}: 400 (${describe(r)})`).toBe(400);
    }
  });

  for (const a of ACTIONS) {
    test(`AC-3 A colleague never gets someone else's saved answer: ${a.name}, on the same offer as without a key, on another offer their own work, also when they name the first person in the request`, () => {
      once(); minutes(3);
      const { one, two, at } = ladder();
      expect(a.colleague.sub, 'two people').not.toBe(a.who.sub);
      const mine = go(a, a.who, one, at[a.from]);
      isDone('mine', a, mine, one, at[a.from]);
      const same = asWithoutKey('the colleague, same offer', (o) => go(a, a.colleague, one, mine.tables, o), mine.tables, one);
      expect.soft(JSON.stringify(answerOf(same)), 'the colleague, same offer: not my answer').not.toBe(JSON.stringify(answerOf(mine)));
      const f = forged(String(a.who.sub));
      const pretending = asWithoutKey('the colleague naming me, same offer', (o) => go(a, a.colleague, one, mine.tables, { ...o, headers: f.headers, query: f.fields, fields: f.fields }), mine.tables, one);
      expect.soft(JSON.stringify(answerOf(pretending)), 'the colleague naming me, same offer: not my answer').not.toBe(JSON.stringify(answerOf(mine)));
      const other = asWithoutKey('the colleague, another offer', (o) => go(a, a.colleague, two, mine.tables, o), mine.tables, two);
      isDone('the colleague, another offer', a, other, two, mine.tables);
    });
  }

  test('AC-3 The person who drafted an offer gets 403 when they send the approver\'s key, to approve it or to send it back', () => {
    once(); minutes(2);
    const { both, at } = ladder();
    for (const a of ACTIONS.filter((x) => x.name === 'approve' || x.name === 'send-back')) {
      const approver = go(a, C.apprA, both, at[a.from]);
      isDone(`${a.name} by the approver`, a, approver, both, at[a.from]);
      const f = forged(SUB.apprA);
      for (const [what, extra] of [['the drafter', {}], ['the drafter naming the approver', { headers: f.headers, query: f.fields, fields: f.fields }]] as const) {
        const r = asWithoutKey(`${a.name}, ${what}`, (o) => go(a, C.bothA, both, approver.tables, { ...o, ...extra }), approver.tables, both);
        expect.soft(statusOf(r), `${a.name}, ${what}: 403 (${describe(r)})`).toBe(403);
      }
    }
  });

  test('AC-3 Create: a colleague with the same key gets, for the same candidate, what they get without a key, and for another candidate their own offer', () => {
    once(); minutes(2);
    const mine = create(C.recA, draftBody(K.a[4]!), r05.world());
    expect(statusOf(mine), `mine (${describe(mine)})`).toBe(201);
    const f = forged(SUB.recA);
    for (const [what, extra, more] of [['the colleague', {}, {}], ['the colleague naming me', { headers: f.headers, query: f.fields }, f.fields]] as const) {
      const same = asWithoutKey(`${what}, same candidate`, (o) => create(C.rec2A, draftBody(K.a[4]!, more), mine.tables, { ...o, ...extra }), mine.tables);
      expect.soft([statusOf(same), bodyOf(same)?.code], `${what}, same candidate`).toEqual([409, 'OFFER_EXISTS']);
    }
    const other = asWithoutKey('another candidate', (o) => create(C.rec2A, draftBody(K.a[5]!), mine.tables, o), mine.tables);
    expect.soft([statusOf(other), bodyOf(other)?.candidate_id], `another candidate (${describe(other)})`).toEqual([201, K.a[5]]);
    expect.soft(offersOf(other.tables, K.a[5]!).map((r) => r['drafted_by']), 'drafted by the colleague').toEqual([SUB.rec2A]);
  });

  test('AC-3 An answer saved before this card, under the old key that names no person and no offer, answers nobody (D-479.4)', () => {
    once(); minutes(3);
    const { one, two, at } = ladder();
    for (const a of ACTIONS) {
      const mine = go(a, a.who, one, at[a.from]);
      const old = movedTo(mine.tables, TABLE.idempotency, `TENANT#${A}#OFFER#${a.name}#${KEY}`);
      const next = asWithoutKey(`${a.name}, me on offer 2`, (o) => go(a, a.who, two, old, o), old, two);
      isDone(`${a.name}, me on offer 2`, a, next, two, old);
      const same = asWithoutKey(`${a.name}, a colleague on offer 1`, (o) => go(a, a.colleague, one, old, o), old, one);
      expect.soft(JSON.stringify(answerOf(same)), `${a.name}, a colleague on offer 1: not my answer`).not.toBe(JSON.stringify(answerOf(mine)));
    }
    const mine = create(C.recA, draftBody(K.a[4]!), r05.world());
    const old = movedTo(mine.tables, TABLE.idempotency, `TENANT#${A}#OFFER_CREATE#${KEY}`);
    const next = asWithoutKey('create for candidate 2', (o) => create(C.recA, draftBody(K.a[5]!), old, o), old);
    expect.soft([statusOf(next), bodyOf(next)?.candidate_id], `create for candidate 2 (${describe(next)})`).toEqual([201, K.a[5]]);
  });

  test('AC-4 A refusal on one offer does not block another: after offer 1 is refused with the key, the same key works on offer 2, for every action and for create', () => {
    once(); minutes(3);
    const { two, closed, at } = ladder();
    for (const a of ACTIONS) {
      const no = go(a, a.who, closed, at[a.from]);
      expect.soft(statusOf(no), `${a.name} on a withdrawn offer: 409 (${describe(no)})`).toBe(409);
      const next = asWithoutKey(`${a.name} on offer 2`, (o) => go(a, a.who, two, no.tables, o), no.tables, two);
      isDone(`${a.name} on offer 2`, a, next, two, no.tables);
    }
    const no = create(C.recA, draftBody(K.applied), r05.world());
    expect.soft([statusOf(no), bodyOf(no)?.code], 'create for a candidate not in Offer').toEqual([409, 'NOT_IN_OFFER']);
    const next = asWithoutKey('create for another candidate', (o) => create(C.recA, draftBody(K.a[5]!), no.tables, o), no.tables);
    expect.soft([statusOf(next), bodyOf(next)?.candidate_id], `create for another candidate (${describe(next)})`).toEqual([201, K.a[5]]);
  });

  test('AC-5 A true repeat does the work once: same person, same offer, same key, for every action and for create, gives the first answer, changes no row and sends no event', () => {
    once(); minutes(4);
    const { one, at } = ladder();
    const f = forged(SUB.hm2A);
    for (const a of ACTIONS) {
      const first = go(a, a.who, one, at[a.from]);
      isDone(a.name, a, first, one, at[a.from]);
      // Exactly the same request, some seconds later.
      const body = a.body(Number(offerRow(at[a.from], one)!['version']), 1);
      const again = (who: Caller, o: r05.Opts = {}) => r05.act(a.route, who, one, body, first.tables, { now: tick(), ...o, headers: { ...withKey(), ...(o.headers ?? {}) } });
      isRepeat(`${a.name} again`, first, again(a.who));
      isRepeat(`${a.name} again, with another person named in the headers and the address`, first, again(a.who, { headers: f.headers, query: f.fields }));
      isRepeat(`${a.name} again, by the same person with a new sign-in`, first, again(newSignIn(a.who)));
    }
    const first = create(C.recA, draftBody(K.a[4]!), r05.world());
    expect(statusOf(first), `create (${describe(first)})`).toBe(201);
    isRepeat('create again', first, create(C.recA, draftBody(K.a[4]!), first.tables));
    isRepeat('create again, with another person named', first, create(C.recA, draftBody(K.a[4]!), first.tables, { headers: f.headers, query: f.fields }));
    isRepeat('create again, by the same person with a new sign-in', first, create(newSignIn(C.recA), draftBody(K.a[4]!), first.tables));
  });
});

// ================================================================================================ AC-6 Not hired

const REASON = { reason: 'ROLE_CLOSED' };
const notHired = (who: w02.Caller, id: string, t: w02.Tables, o: { key?: string | null; headers?: Record<string, string>; query?: Record<string, string>; body?: Record<string, unknown> } = {}) =>
  r02.call(r02.ROUTE.notHired, who, { id, body: { ...REASON, ...(o.body ?? {}) }, headers: { ...(o.key === null ? {} : withKey(o.key)), ...(o.headers ?? {}) }, ...(o.query ? { query: o.query } : {}) }, t);
function becameNotHired(what: string, r: w02.Run, id: string, by: string) {
  expect.soft([w02.statusOf(r), w02.bodyOf(r)], `${what}: 200, naming this candidate (${w02.describe(r)})`).toEqual([200, { candidateId: id, stage: 'NOT_HIRED' }]);
  const row = r02.sagaOf(r.tables, id);
  expect.soft([row?.['currentStage'], row?.['decided_by']], `${what}: stored, decided by this person`).toEqual(['NOT_HIRED', by]);
  expect.soft(r02.eventsOf(r).map((e) => [e.detailType, e.detail['candidate_id']]), `${what}: one event, for this candidate`).toEqual([['CandidateNotHired', id]]);
}

test.describe('NH-479 · Not hired', () => {
  test('AC-6 The same person and key for two candidates: both become Not hired, each answer naming its own; a repeat for one gives the first answer and writes nothing; a colleague never gets my answer', () => {
    once(); minutes(3);
    const { n1, n2 } = r02.R;
    const first = notHired(C02.recruiter, n1, r02.world());
    becameNotHired('candidate 1', first, n1, w02.SUB.recA);
    const next = notHired(C02.recruiter, n2, first.tables);
    becameNotHired('candidate 2', next, n2, w02.SUB.recA);
    const f = forged(String(C02.recruiter2.sub));
    for (const [what, who, id, was, o] of [
      ['candidate 1 again', C02.recruiter, n1, first, {}], ['candidate 2 again', C02.recruiter, n2, next, {}],
      ['candidate 1 again, with a colleague named', C02.recruiter, n1, first, { headers: f.headers, query: f.fields, body: f.fields }], ['candidate 1 again, with a new sign-in', newSignIn(C02.recruiter), n1, first, {}],
    ] as const) {
      const again = notHired(who, id, next.tables, o);
      expect.soft([w02.statusOf(again), w02.bodyOf(again)], `${what}: the first answer`).toEqual([w02.statusOf(was), w02.bodyOf(was)]);
      expect.soft(r02.anyWrite(again), `${what}: nothing written, no event`).toEqual([]);
    }
    // A refusal for one candidate does not answer for another.
    const no = notHired(C02.recruiter, r02.R.person, r02.world());
    expect.soft([w02.statusOf(no), w02.bodyOf(no)?.code], 'a candidate who is Not hired already').toEqual([409, 'NOT_OPEN']);
    becameNotHired('another candidate after that refusal', notHired(C02.recruiter, n1, no.tables), n1, w02.SUB.recA);
    // A colleague with my key.
    const me = forged(w02.SUB.recA);
    for (const [what, o] of [['a colleague', {}], ['a colleague naming me', { headers: me.headers, query: me.fields, body: me.fields }]] as const) {
      const same = notHired(C02.recruiter2, n1, first.tables, o);
      expect.soft([w02.statusOf(same), w02.bodyOf(same)?.code], `${what}, candidate 1: as without a key`).toEqual([409, 'NOT_OPEN']);
      becameNotHired(`${what}, candidate 2`, notHired(C02.recruiter2, n2, first.tables, o), n2, String(C02.recruiter2.sub));
    }
    // An answer saved before this card, under the key without the candidate, answers for no candidate (D-479.4).
    const old = movedTo(first.tables, w02.TABLE.idempotency, `TENANT#${w02.A}#NOT_HIRED#${w02.SUB.recA}#${KEY}`);
    becameNotHired('candidate 2, with an answer saved under the old key', notHired(C02.recruiter, n2, old), n2, w02.SUB.recA);
  });

  test('AC-6 An approved Not hired proposal run twice acts once; a proposal with no candidate id is refused as today, and is not a server fault', () => {
    once(); minutes(2);
    const id = 'act-nh479-not-hired-01';
    const params = { candidate_id: r10.C.decide, reason: 'NOT_RIGHT_SKILLS', note: 'Not enough baking' };
    const approved = (p: Record<string, string>) => r10.proposal({ id, type: 'NOT_HIRED', params: p, candidateId: r10.C.decide, candidateName: r10.NAME.decide, expected: 'SCREENING', status: 'APPROVED', run: 'RUNNING', approvedBy: r10.WHO.r2.email });
    const payload = { action_id: id, tenant_id: r10.A, claims: r10.claimsOf('r2') };
    const ran = r10.runDirect(payload, r10.withRows([approved(params)]));
    expect(ran.response, 'the approved proposal runs').toEqual({ run_status: 'RAN', result_ref: { kind: 'CANDIDATE', id: r10.C.decide } });
    expect(r10.sagaOf(ran.tables, r10.C.decide)?.['not_hired_pending'], 'and is recorded, waiting for the second person').toBeTruthy();
    const again = r10.runDirect(payload, ran.tables);
    expect.soft(again.response, 'run again: the same answer').toEqual(ran.response);
    expect.soft([...r10.writesOf(again), ...r10.publishedOf(again)].map((c) => c.op ?? c['detailType']), 'run again: nothing written, no event').toEqual([]);

    const none = r10.runDirect(payload, r10.withRows([approved({ reason: params.reason })]));
    expect.soft(none.response, 'no candidate id: refused').toEqual({ run_status: 'REFUSED', error_code: 'INVALID_PROPOSAL' });
    expect.soft(r10.writesOf(none), 'no candidate id: nothing written').toEqual([]);
    // The shared action itself, asked for no candidate: the 404 of a candidate that does not exist, never an exception.
    const core = r10.callFn('shared/recruitment-actions/record-not-hired.mjs', 'recordNotHired', [[r10.ctxOf('r2'), { reason: params.reason, idempotencyKey: id }]]);
    expect.soft(core.answers?.map((x) => x?.result?.statusCode ?? x), `the shared action with no candidate id: 404 (${JSON.stringify(core.answers ?? core.error)})`).toEqual([404]);
    expect.soft(r10.writesOf(core), 'the shared action with no candidate id: nothing written').toEqual([]);
  });
});

// ================================================================================================ AC-7 open a role

const roleBody = (title: string, extra: Record<string, unknown> = {}) => ({ job_title: title, department_id: DEP.opsA.id, level: 'MID', hiring_manager_id: w04.SUB.hmA, ...extra });
const openRole = (who: w04.Caller, body: unknown, t: w04.Tables, o: { headers?: Record<string, string>; query?: Record<string, string> } = {}) =>
  r04.call(r04.ROUTE.open, who, { body, headers: { ...withKey(), ...(o.headers ?? {}) }, ...(o.query ? { query: o.query } : {}) }, t);
function opened(what: string, r: w04.Run, before: w04.Tables, title: string, by: string, company = w04.A) {
  expect.soft([w04.statusOf(r), w04.bodyOf(r)?.job_title], `${what}: 201, the role they asked for (${w04.describe(r)})`).toEqual([201, title]);
  const had = new Set(r04.rolesIn(before).map((x) => x['role_id']));
  expect.soft(r04.rolesIn(r.tables).filter((x) => !had.has(x['role_id'])).map((x) => [x['role_id'], x['job_title'], x['opened_by'], x['tenant_id']]), `${what}: one new role, the one named, opened by this person`)
    .toEqual([[w04.bodyOf(r)?.role_id, title, by, company]]);
}

test.describe('NH-479 · Open a role', () => {
  test('AC-7 Two Recruiters with the same key each get their own role; a repeat by one gives the first answer and adds no role', () => {
    once(); minutes(3);
    const w = r04.world();
    const mine = openRole(C04.recruiter, roleBody('Night baker'), w);
    opened('mine', mine, w, 'Night baker', w04.SUB.recA);
    const two = String(C04.recruiter2.sub);
    const theirs = openRole(C04.recruiter2, roleBody('Day baker'), mine.tables);
    opened('the colleague', theirs, mine.tables, 'Day baker', two);
    const f = forged(w04.SUB.recA);
    opened('the colleague naming me', openRole(C04.recruiter2, roleBody('Day baker', f.fields), mine.tables, { headers: f.headers, query: f.fields }), mine.tables, 'Day baker', two);
    const g = forged(two);
    for (const [what, who, title, was, o] of [
      ['mine again', C04.recruiter, 'Night baker', mine, {}], ['theirs again', C04.recruiter2, 'Day baker', theirs, {}],
      ['mine again, with the colleague named', C04.recruiter, 'Night baker', mine, { headers: g.headers, query: g.fields }], ['mine again, with a new sign-in', newSignIn(C04.recruiter), 'Night baker', mine, {}],
    ] as const) {
      const again = openRole(who, roleBody(title), theirs.tables, o);
      expect.soft([w04.statusOf(again), w04.bodyOf(again)], `${what}: the first answer`).toEqual([w04.statusOf(was), w04.bodyOf(was)]);
      expect.soft(r04.anyWrite(again), `${what}: nothing written`).toEqual([]);
    }
    // An answer saved before this card, under the key without the person, answers nobody (D-479.4).
    const old = movedTo(mine.tables, w04.TABLE.idempotency, `TENANT#${w04.A}#OPEN_ROLE#${KEY}`);
    opened('the colleague, with an answer saved under the old key', openRole(C04.recruiter2, roleBody('Day baker'), old), old, 'Day baker', two);
  });
});

// ================================================================================================ AC-8 company B, and another action

test.describe('NH-479 · Company B and other actions', () => {
  test('AC-8 The same key from company B never gets company A\'s answer, on offers, Not hired and open a role, even when the same person is signed in to both companies', () => {
    once(); minutes(4);
    // One person in two companies: only the company tells the two requests apart. Company B's own Recruiter is asked too.
    const inB = <T extends { name: string }>(c: T) => ({ ...c, name: `${c.name}, signed in to B`, company: 'B' as const });
    const { one, at } = ladder();
    for (const a of ACTIONS) {
      const mine = go(a, a.who, one, at[a.from]);
      isDone(a.name, a, mine, one, at[a.from]);
      for (const who of [inB(a.who), a.who === C.apprA ? C.apprB : C.recB]) {
        const r = go(a, who, one, mine.tables);
        expect.soft(statusOf(r), `${a.name} on A's offer by ${who.name}: 404 (${describe(r)})`).toBe(404);
        expect.soft(r05.changed(rows(mine.tables), rows(r.tables)), `${a.name} on A's offer by ${who.name}: no row changes`).toEqual([]);
      }
    }
    const made = create(C.recA, draftBody(K.a[4]!), r05.world());
    expect(statusOf(made), `create (${describe(made)})`).toBe(201);
    for (const who of [inB(C.recA), C.recB]) {
      expect.soft(statusOf(create(who, draftBody(K.a[4]!), made.tables)), `create for A's candidate by ${who.name}: 404`).toBe(404);
      const own = create(who, draftBody(K.b[0]!), made.tables);
      expect.soft([statusOf(own), bodyOf(own)?.candidate_id], `create for B's candidate by ${who.name}: their own (${describe(own)})`).toEqual([201, K.b[0]]);
    }

    const out = notHired(C02.recruiter, r02.R.n1, r02.world());
    becameNotHired('Not hired in A', out, r02.R.n1, w02.SUB.recA);
    for (const who of [inB(C02.recruiter), C02.recruiterB]) {
      const r = notHired(who, r02.R.n1, out.tables);
      expect.soft(w02.statusOf(r), `Not hired on A's candidate by ${who.name}: 404 (${w02.describe(r)})`).toBe(404);
      expect.soft(r02.anyWrite(r), `Not hired on A's candidate by ${who.name}: nothing written`).toEqual([]);
      becameNotHired(`Not hired on B's candidate by ${who.name}`, notHired(who, r02.R.b1, out.tables), r02.R.b1, String(who.sub));
    }

    const w = r04.world();
    const role = openRole(C04.recruiter, roleBody('Night baker'), w);
    opened('a role in A', role, w, 'Night baker', w04.SUB.recA);
    const bBody = roleBody('Driver mate', { department_id: DEP.engB.id, hiring_manager_id: w04.SUB.hmB });
    for (const who of [inB(C04.recruiter), C04.recruiterB]) opened(`a role in B by ${who.name}`, openRole(who, bBody, role.tables), role.tables, 'Driver mate', String(who.sub), w04.B);
  });

  test('AC-8 One key used for every step of one offer: each step does its own work and none gets another step\'s answer', () => {
    once(); minutes(3);
    const start = r05.world();
    const made = create(C.recA, draftBody(K.a[6]!), start);
    expect(statusOf(made), `create (${describe(made)})`).toBe(201);
    const id = String(bodyOf(made).offer_id);
    const step = (name: string) => ACTIONS.find((a) => a.name === name)!;
    let t = made.tables;
    const go1 = (name: string, key = KEY) => { const a = step(name), r = go(a, a.who, id, t, { key }); isDone(name, a, r, id, t); t = r.tables; };
    for (const name of ['patch', 'submit', 'send-back']) go1(name);
    go1('submit', 'nh479-request-key-0002');
    for (const name of ['approve', 'send', 'signed-upload']) go1(name);
    const sent = t;
    go1('answer');
    t = sent;
    go1('withdraw');
  });
});

// ================================================================================================ AC-9 nothing else moves

test.describe('NH-479 · Nothing else moves', () => {
  test('AC-9 This card\'s own pull request changes three server files, and nothing in the Terraform folders, the API description or the app', () => {
    once(); minutes(2);
    const REPO = r10.REPO;
    const PINS_MJS = join(__dirname, 'support', 'pins', 'pins.mjs');
    const THREE = ['lambda/manageOffers/index.mjs', 'lambda/shared/recruitment-actions/record-not-hired.mjs', 'lambda/shared/recruitment-actions/roles.mjs'];
    const own = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', [...THREE, `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let judge: unknown;
    try { judge = JSON.parse(own.stdout).judge; } catch { /* fails just below */ }
    expect(typeof judge, `own-pr-only answers (exit ${own.status}): ${own.stdout}${own.stderr}`).toBe('boolean');
    test.skip(judge === false, 'Judged only on this card\'s own pull request.');
    const at = spawnSync(process.execPath, ['--input-type=module', '-e', `import { findStart } from ${JSON.stringify(`file://${PINS_MJS}`)}; process.stdout.write(findStart(${JSON.stringify(REPO)}));`], { cwd: REPO, encoding: 'utf8' });
    expect(at.status, `the start of this pull request is known: ${at.stderr}`).toBe(0);
    const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', at.stdout.trim(), 'HEAD'], { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(diff.status, diff.stderr).toBe(0);
    const judged = /^(lambda|infra|talent-flow-infra|bootstrap|api)\/|^pepla-web\/(?!e2e\/)/;
    expect(diff.stdout.split('\n').filter((f) => judged.test(f)).sort(), 'the server, Terraform, API and app files this pull request changes').toEqual(THREE);
  });
});
